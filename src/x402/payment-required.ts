/**
 * x402 payment-required parsing.
 *
 * Wire format used by Blockchain IQ (x402 v2):
 *   HTTP/1.1 402 Payment Required
 *   payment-required: base64(JSON { x402Version, error, resource, accepts[], extensions })
 *
 * `accepts[]` is a list of rails — Base, Solana and Polygon for every endpoint
 * we use — each with an integer `amount` in atomic token units.
 *
 * This module turns that header into a `PaymentQuote` the rest of the app can
 * reason about (price in USD, rails, expiry) without touching raw base64.
 */

import { z } from 'zod';
import { atomicToUsd } from '../util/money';
import { ProtocolError } from './errors';

export const paymentRequirementsSchema = z.object({
  scheme: z.string().min(1),
  network: z.string().min(1),
  asset: z.string().min(1),
  amount: z.string().regex(/^\d+$/, 'amount must be an integer string in atomic units'),
  payTo: z.string().min(1),
  maxTimeoutSeconds: z.number().int().positive().optional(),
  extra: z.record(z.string(), z.unknown()).optional(),
});

export const paymentRequiredSchema = z.object({
  x402Version: z.number().int().positive(),
  error: z.string().optional(),
  resource: z
    .object({
      url: z.string(),
      description: z.string().optional(),
      mimeType: z.string().optional(),
      serviceName: z.string().optional(),
      tags: z.array(z.string()).optional(),
    })
    .optional(),
  accepts: z.array(paymentRequirementsSchema).min(1, 'no payment rails advertised'),
  extensions: z.record(z.string(), z.unknown()).optional(),
});

export type PaymentRequirementsRaw = z.infer<typeof paymentRequirementsSchema>;
export type PaymentRequiredRaw = z.infer<typeof paymentRequiredSchema>;

export interface PaymentOption {
  scheme: string;
  network: string;
  networkName: string;
  asset: string;
  assetSymbol: string;
  amountAtomic: string;
  amountUsd: number;
  payTo: string;
  maxTimeoutSeconds: number;
  extra: Record<string, unknown>;
}

export interface PaymentQuote {
  /** Endpoint this quote is for (absolute URL). */
  url: string;
  x402Version: number;
  resource: {
    url: string;
    description?: string;
    mimeType?: string;
    serviceName?: string;
    tags?: string[];
  };
  /** Every advertised rail, cheapest first. */
  options: PaymentOption[];
  /** Price of the cheapest rail, in USD. */
  priceUsd: number;
  /** Atomic amount of the cheapest rail. */
  priceAtomic: string;
  /** Longest validity window the server offers, in seconds. */
  validitySeconds: number;
  /** Server's own error string, e.g. "Payment required". */
  serverError?: string;
}

const NETWORK_NAMES: Record<string, string> = {
  'eip155:8453': 'base',
  'eip155:137': 'polygon',
  'eip155:84532': 'base-sepolia',
  'eip155:80002': 'polygon-amoy',
  'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp': 'solana',
  'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1': 'solana-devnet',
};

const ASSET_SYMBOLS: Record<string, string> = {
  // USDC
  '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913': 'USDC',
  '0x3c499c542cef5e3811e1192ce70d8cc03d5c3359': 'USDC',
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: 'USDC',
  // EURC
  '0x60a3e35cc302bfa44cb288bc5a4f316fdb1adb42': 'EURC',
};

export function networkName(network: string): string {
  return NETWORK_NAMES[network] ?? network;
}

export function assetSymbol(asset: string): string {
  return ASSET_SYMBOLS[asset.toLowerCase()] ?? ASSET_SYMBOLS[asset] ?? 'tokens';
}

/** Decode the base64 PAYMENT-REQUIRED header into validated JSON. */
export function decodePaymentRequiredHeader(headerValue: string): PaymentRequiredRaw {
  const trimmed = headerValue.trim();
  if (trimmed === '') {
    throw new ProtocolError('PAYMENT-REQUIRED header is empty.');
  }
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(trimmed, 'base64').toString('utf8'));
  } catch {
    // Some gateways send the JSON directly instead of base64.
    try {
      json = JSON.parse(trimmed);
    } catch {
      throw new ProtocolError('PAYMENT-REQUIRED header is neither base64 nor JSON.');
    }
  }
  const parsed = paymentRequiredSchema.safeParse(json);
  if (!parsed.success) {
    throw new ProtocolError(
      `PAYMENT-REQUIRED header failed validation: ${parsed.error.issues
        .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
        .join('; ')}`,
      { body: json },
    );
  }
  return parsed.data;
}

/** Build a PaymentQuote from a decoded requirement. */
export function buildQuote(url: string, required: PaymentRequiredRaw): PaymentQuote {
  const options: PaymentOption[] = required.accepts
    .map((accept) => ({
      scheme: accept.scheme,
      network: accept.network,
      networkName: networkName(accept.network),
      asset: accept.asset,
      assetSymbol: assetSymbol(accept.asset),
      amountAtomic: accept.amount,
      amountUsd: atomicToUsd(accept.amount),
      payTo: accept.payTo,
      maxTimeoutSeconds: accept.maxTimeoutSeconds ?? 300,
      extra: accept.extra ?? {},
    }))
    .sort((a, b) => (BigInt(a.amountAtomic) < BigInt(b.amountAtomic) ? -1 : BigInt(a.amountAtomic) > BigInt(b.amountAtomic) ? 1 : 0));

  const cheapest = options[0];
  if (!cheapest) {
    throw new ProtocolError('PAYMENT-REQUIRED advertised no usable payment rail.', { url });
  }

  return {
    url,
    x402Version: required.x402Version,
    resource: required.resource ?? { url },
    options,
    priceUsd: cheapest.amountUsd,
    priceAtomic: cheapest.amountAtomic,
    validitySeconds: Math.max(...options.map((option) => option.maxTimeoutSeconds)),
    serverError: required.error,
  };
}

/** Pick the advertised rail for a network, if the server offers it. */
export function pickOption(quote: PaymentQuote, network: string): PaymentOption | undefined {
  return quote.options.find((option) => option.network === network);
}

/**
 * Read a quote out of an HTTP response.
 * Returns null when the response is not a 402 or carries no payment header.
 */
export function quoteFromResponse(response: Response, url: string): PaymentQuote | null {
  if (response.status !== 402) return null;
  const header = response.headers.get('payment-required') ?? response.headers.get('x-payment-required');
  if (!header) return null;
  return buildQuote(url, decodePaymentRequiredHeader(header));
}

/** Human summary used by `biq quote`. */
export function describeQuote(quote: PaymentQuote): string {
  const lines: string[] = [];
  lines.push(`Price: ${quote.options[0] ? `$${quote.priceUsd.toFixed(2)}` : 'n/a'} (cheapest rail)`);
  lines.push(`Resource: ${quote.resource.serviceName ?? '(unnamed)'}`);
  if (quote.resource.description) lines.push(`About: ${quote.resource.description}`);
  lines.push('Rails:');
  for (const option of quote.options) {
    lines.push(
      `  - ${option.networkName} (${option.network}) ${option.amountAtomic} atomic ${option.assetSymbol} → payTo ${option.payTo}`,
    );
  }
  lines.push(`Quote valid for ${quote.validitySeconds}s`);
  return lines.join('\n');
}
