/**
 * The x402 client used by every command.
 *
 * Flow for one paid call:
 *   1. GET the endpoint *without* payment  → 402 + PAYMENT-REQUIRED
 *   2. parse the quote (price, rails, payTo) and check the local spend caps
 *   3. build an x402 payment payload with `@x402/fetch` + `ExactEvmScheme`
 *   4. retry the same URL with PAYMENT-SIGNATURE; read PAYMENT-RESPONSE back
 *   5. parse the JSON body, and record the settlement receipt in the ledger
 *
 * Step 1 is deliberately separate: it costs nothing, it produces the exact
 * price the caps are checked against, and it means a refused call never signs
 * anything.
 */

import { decodePaymentResponseHeader, wrapFetchWithPayment } from '@x402/fetch';
import { privateKeyToAccount } from 'viem/accounts';
import type { SupportedNetwork, DeskConfig } from '../config';
import { requireWallet } from '../config';
import { logger } from '../util/logger';
import { SpendLedger, type SpendReceipt } from './ledger';
import {
  ConfigError,
  DeskError,
  NetworkError,
  PaymentRejectedError,
  ProtocolError,
  TimeoutError,
  errorFromResponse,
} from './errors';
import { buildQuote, decodePaymentRequiredHeader, pickOption, type PaymentQuote } from './payment-required';
import { DEFAULT_RETRY_POLICY, parseRetryAfter, withRetry, type RetryPolicy } from './retry';
import { createX402Client } from './paying';

export interface CallResult {
  /** Absolute URL that was called. */
  url: string;
  status: number;
  /** Parsed JSON body (or raw text when the body is not JSON). */
  data: unknown;
  /** Non-null when the endpoint is paid. */
  quote: PaymentQuote | null;
  /** Settlement receipt for a paid call that completed. */
  receipt?: SpendReceipt;
  headers: Headers;
}

export interface BiqClientOptions {
  fetchImpl?: typeof globalThis.fetch;
  ledger?: SpendLedger;
  retryPolicy?: RetryPolicy;
  timeoutMs?: number;
  /** Print x402 steps (quote/pay/settle) to stderr. */
  verbose?: boolean;
}

export class BiqClient {
  readonly config: DeskConfig;
  readonly ledger: SpendLedger;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly retryPolicy: RetryPolicy;
  private readonly timeoutMs: number;
  private readonly verbose: boolean;
  private payingFetch: ((input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) | null = null;

  constructor(config: DeskConfig, options: BiqClientOptions = {}) {
    this.config = config;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.ledger =
      options.ledger ??
      new SpendLedger({ budgetUsd: config.sessionBudgetUsd, maxPerCallUsd: config.maxUsdPerCall });
    this.retryPolicy = options.retryPolicy ?? { ...DEFAULT_RETRY_POLICY, retries: config.retries };
    this.timeoutMs = options.timeoutMs ?? config.timeoutMs;
    this.verbose = options.verbose ?? false;
  }

  /**
   * Accept a full URL, a full API path (/api/x402/v1/brief) or a short one
   * (/brief, brief) and resolve it against the configured base URL.
   */
  resolve(pathOrUrl: string): string {
    if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
    const path = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
    if (path.startsWith('/api/')) return `${this.config.baseUrl}${path}`;
    return `${this.config.baseUrl}/api/x402/v1${path === '/' ? '' : path}`;
  }

  /** GET without any payment. Works for free endpoints, and returns the 402 for paid ones. */
  async fetchUnpaid(pathOrUrl: string): Promise<CallResult> {
    const url = this.resolve(pathOrUrl);
    const response = await this.attemptFree(url, 'GET');
    return response;
  }

  /**
   * Quote a paid endpoint without paying.
   * Returns null when the endpoint answered 200 (i.e. it is free).
   */
  async quote(pathOrUrl: string): Promise<PaymentQuote | null> {
    const result = await this.fetchUnpaid(pathOrUrl);
    if (result.status === 200) return null;
    if (result.status !== 402) {
      throw errorFromResponse({ status: result.status, url: result.url, body: result.data, paid: false });
    }
    const header = result.headers.get('payment-required') ?? result.headers.get('x-payment-required');
    if (!header) {
      throw new ProtocolError('Got HTTP 402 without a PAYMENT-REQUIRED header.', { url: result.url });
    }
    return buildQuote(result.url, decodePaymentRequiredHeader(header));
  }

  /**
   * Call an endpoint. Free endpoints return immediately; paid endpoints cost
   * their quoted price and are only attempted when both spend caps allow it.
   */
  async call(pathOrUrl: string, options: { endpoint?: string; label?: string } = {}): Promise<CallResult> {
    const url = this.resolve(pathOrUrl);
    const preflight = await this.fetchUnpaid(url);

    if (preflight.status === 200) return preflight;
    if (preflight.status !== 402) {
      throw errorFromResponse({ status: preflight.status, url, body: preflight.data, paid: false });
    }

    const header = preflight.headers.get('payment-required') ?? preflight.headers.get('x-payment-required');
    if (!header) {
      throw new ProtocolError('Got HTTP 402 without a PAYMENT-REQUIRED header.', { url });
    }
    const quote = buildQuote(url, decodePaymentRequiredHeader(header));

    const rail = pickOption(quote, this.config.network);
    if (!rail) {
      throw new ConfigError(
        `This endpoint does not accept BIQ_PAY_NETWORK=${this.config.network}. Available rails: ${quote.options
          .map((option) => option.networkName)
          .join(', ')}.`,
        { url },
      );
    }
    if (rail.amountUsd > quote.priceUsd) {
      throw new ConfigError(
        `The ${rail.networkName} rail costs $${rail.amountUsd} but the cheapest rail is $${quote.priceUsd}; ` +
          'change BIQ_PAY_NETWORK or accept the higher price explicitly.',
        { url },
      );
    }

    // Local caps first: nothing is signed until this passes.
    this.ledger.assertCanSpend(rail.amountUsd, url);

    if (this.verbose) {
      logger.spend(`paying $${rail.amountUsd.toFixed(2)} ${rail.assetSymbol} on ${rail.networkName} for ${url}`);
    }

    const response = await this.fetchPaid(url);
    const settle = readSettleHeader(response);
    const body = await readJson(response);

    if (response.status === 200) {
      const receipt = settle
        ? this.ledger.record({
            url,
            endpoint: options.endpoint ?? pathOf(url),
            network: settle.network ?? rail.network,
            asset: rail.asset,
            amountAtomic: settle.amount ?? rail.amountAtomic,
            amountUsd: rail.amountUsd,
            transaction: settle.transaction,
            payer: settle.payer,
            settledAt: new Date().toISOString(),
            success: settle.success,
            errorReason: settle.errorReason,
          })
        : undefined;

      if (this.verbose && receipt) {
        logger.ok(`settled ${receipt.transaction} ($${rail.amountUsd.toFixed(2)})`);
      }

      return {
        url,
        status: response.status,
        data: body,
        quote,
        receipt,
        headers: response.headers,
      };
    }

    // Payment was signed but the resource did not come back.
    if (response.status === 402) {
      const reason = settle?.errorReason ?? settle?.errorMessage ?? undefined;
      const serverError = extractPaymentError(response.headers, body);
      throw new PaymentRejectedError(
        `Payment for ${url} was not accepted${reason ? ` (${reason})` : ''}${serverError ? `: ${serverError}` : ''}.`,
        { url, status: 402, reason: reason ?? serverError, body, transaction: settle?.transaction },
      );
    }

    throw errorFromResponse({
      status: response.status,
      url,
      body,
      paid: settle?.success === true,
      transaction: settle?.transaction,
      retryAfterMs: parseRetryAfter(response.headers.get('retry-after')),
    });
  }

  // -------------------------------------------------------------------------
  // transport
  // -------------------------------------------------------------------------

  private async attemptFree(url: string, method: 'GET' | 'HEAD'): Promise<CallResult> {
    const result = await withRetry(
      async () => {
        const response = await this.httpFetch(url, method, undefined);
        const body = await readJson(response);
        if (response.status === 200) {
          return { url, status: response.status, data: body, quote: null, headers: response.headers };
        }
        if (response.status === 402) {
          // Free to ask: hand the 402 back, the caller decides whether to pay.
          return { url, status: response.status, data: body, quote: null, headers: response.headers };
        }
        throw errorFromResponse({
          status: response.status,
          url,
          body,
          paid: false,
          retryAfterMs: parseRetryAfter(response.headers.get('retry-after')),
        });
      },
      this.retryPolicy,
      undefined,
      {
        onRetry: ({ attempt, delayMs, error }) => {
          if (this.verbose) {
            logger.warn(`retry ${attempt} in ${delayMs}ms after: ${(error as Error).message}`);
          }
        },
      },
    );
    return result;
  }

  private async httpFetch(url: string, method: string, headers: Record<string, string> | undefined): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('timeout')), this.timeoutMs);
    try {
      return await this.fetchImpl(url, {
        method,
        signal: controller.signal,
        headers: {
          accept: 'application/json',
          'user-agent': 'biq-signal-desk/1.0 (+https://www.blockchainiq.co; x402 v2; vercel-ai-sdk)',
          ...headers,
        },
      });
    } catch (error) {
      throw toTransportError(error, url, this.timeoutMs);
    } finally {
      clearTimeout(timer);
    }
  }

  private async fetchPaid(url: string): Promise<Response> {
    const fetchWithPayment = this.getPayingFetch();
    try {
      return await fetchWithPayment(url, { method: 'GET' });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/Failed to create payment payload/i.test(message)) {
        const cause = (error as { cause?: unknown }).cause;
        throw new PaymentRejectedError(
          `Could not build the x402 payment payload: ${cause instanceof Error ? cause.message : message}. ` +
            'Check BIQ_PAY_NETWORK, the per-call cap and the wallet key.',
          { url, reason: message },
        );
      }
      if (/Payment already attempted/i.test(message)) {
        throw new PaymentRejectedError(
          'The request already carried a payment signature; refusing to pay twice for the same call.',
          { url, reason: message },
        );
      }
      throw toTransportError(error, url, this.timeoutMs);
    }
  }

  private getPayingFetch(): (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> {
    if (this.payingFetch) return this.payingFetch;
    const { privateKey } = requireWallet(this.config);
    const account = privateKeyToAccount(privateKey);

    const client = createX402Client({
      network: this.config.network as `${string}:${string}`,
      account,
      maxUsdPerCall: this.config.maxUsdPerCall,
      // Defence in depth: the ledger was already checked, and this closes the gap
      // where several calls are in flight at once.
      onBeforePayment: async (context) => {
        const rail = context.selectedRequirements;
        const price = Number(rail.amount) / 1_000_000;
        try {
          this.ledger.assertCanSpend(price, context.paymentRequired.resource?.url ?? 'unknown resource');
        } catch (error) {
          return { abort: true, reason: (error as Error).message };
        }
        return undefined;
      },
    });

    this.payingFetch = wrapFetchWithPayment(this.fetchImpl, client);
    return this.payingFetch;
  }
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

function toTransportError(error: unknown, url: string, timeoutMs: number): DeskError {
  if (error instanceof DeskError) return error;
  const message = error instanceof Error ? error.message : String(error);
  const name = error instanceof Error ? error.name : '';
  if (name === 'AbortError' || /aborted|timeout/i.test(message)) {
    return new TimeoutError(`No answer from ${url} within ${timeoutMs}ms.`, { url });
  }
  return new NetworkError(`Network error calling ${url}: ${message}`, { url });
}

async function readJson(response: Response): Promise<unknown> {
  const text = await safeText(response);
  if (text.trim() === '') return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function safeText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return '';
  }
}

function readSettleHeader(response: Response) {
  const header = response.headers.get('payment-response') ?? response.headers.get('x-payment-response');
  if (!header) return null;
  try {
    return decodePaymentResponseHeader(header);
  } catch {
    return null;
  }
}

function extractPaymentError(headers: Headers, body: unknown): string | undefined {
  const header = headers.get('payment-required') ?? headers.get('x-payment-required');
  if (header) {
    try {
      const decoded = JSON.parse(Buffer.from(header, 'base64').toString('utf8')) as { error?: string };
      if (typeof decoded.error === 'string' && decoded.error !== 'Payment required') return decoded.error;
    } catch {
      /* ignore */
    }
  }
  if (body && typeof body === 'object' && 'error' in body) {
    const value = (body as { error?: unknown }).error;
    if (typeof value === 'string') return value;
  }
  return undefined;
}
