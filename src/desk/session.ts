/**
 * One research session.
 *
 * A session owns the budget ledger, remembers what it already bought (so an
 * agent that asks twice does not pay twice), and turns every call into the same
 * `ToolOutcome` shape — whether the caller is the CLI, the AI SDK tool loop or
 * the deterministic composer.
 */

import { BiqClient, type CallResult } from '../x402/client';
import type { SpendReceipt } from '../x402/ledger';
import { logger } from '../util/logger';
import { ENDPOINTS, buildPath, type EndpointId } from '../biq/registry';
import { summarize, summarizeFreeDashboard, type BiqSummary } from '../biq/summarize';

export interface Citation {
  endpoint: EndpointId;
  /** Absolute URL that was called. */
  url: string;
  fetchedAt: string;
  /** Timestamp of the data itself, when the payload carries one. */
  asOf: string | null;
}

export interface ToolOutcome {
  endpoint: EndpointId;
  path: string;
  title: string;
  priceUsd: number;
  free: boolean;
  summary: BiqSummary;
  citation: Citation;
  receipt?: Pick<SpendReceipt, 'transaction' | 'network' | 'amountUsd' | 'payer'>;
  /** True when the result came from this session's cache. */
  reused: boolean;
}

export interface DeskSessionOptions {
  /** Compress the macro dashboard to the panels the desk reads. */
  panelFilter?: readonly string[];
  verbose?: boolean;
}

export class DeskSession {
  readonly client: BiqClient;
  private readonly results = new Map<string, ToolOutcome>();
  private readonly order: string[] = [];
  private readonly panelFilter?: readonly string[];
  private readonly verbose: boolean;

  constructor(client: BiqClient, options: DeskSessionOptions = {}) {
    this.client = client;
    this.panelFilter = options.panelFilter;
    this.verbose = options.verbose ?? false;
  }

  get ledger() {
    return this.client.ledger;
  }

  /** Call a free endpoint. Never pays; throws if the server asks for money. */
  async free(id: EndpointId, params: unknown = {}): Promise<ToolOutcome> {
    const spec = ENDPOINTS[id];
    if (!spec.free) throw new Error(`${id} is not a free endpoint; use buy().`);
    const path = buildPath(spec, params);
    const key = `${id}:${path}`;
    const cached = this.results.get(key);
    if (cached) return { ...cached, reused: true };

    const result = await this.client.call(path, { endpoint: id });
    return this.recordOutcome(id, path, result, 0);
  }

  /** Quote a call without paying, so a plan can show its exact price. */
  async price(id: EndpointId, params: unknown = {}): Promise<number> {
    const spec = ENDPOINTS[id];
    const path = buildPath(spec, params);
    if (spec.free) return 0;
    const quote = await this.client.quote(path);
    if (!quote) return 0;
    const rail = quote.options.find((option) => option.network === this.client.config.network);
    return (rail ?? quote.options[0])!.amountUsd;
  }

  /** Buy a paid endpoint (or reuse it if this session already bought it). */
  async buy(id: EndpointId, params: unknown = {}): Promise<ToolOutcome> {
    const spec = ENDPOINTS[id];
    const path = buildPath(spec, params);
    const key = `${id}:${path}`;
    const cached = this.results.get(key);
    if (cached) {
      if (this.verbose) logger.info(`reusing ${key} (already paid in this session)`);
      return { ...cached, reused: true };
    }

    const result = await this.client.call(path, { endpoint: id });
    const price = result.quote
      ? (result.quote.options.find((option) => option.network === this.client.config.network) ?? result.quote.options[0]!)
          .amountUsd
      : 0;
    const outcome = this.recordOutcome(id, path, result, price);
    if (this.verbose && outcome.receipt) {
      logger.spend(`${id} bought for $${price.toFixed(2)} (tx ${outcome.receipt.transaction.slice(0, 12)}…)`);
    }
    return outcome;
  }

  /** Everything this session fetched, in call order. */
  get outcomes(): ToolOutcome[] {
    return this.order.map((key) => this.results.get(key)!).filter(Boolean);
  }

  get spentUsd(): number {
    return this.ledger.spentUsd;
  }

  get remainingUsd(): number {
    return this.ledger.remainingUsd;
  }

  private recordOutcome(id: EndpointId, path: string, result: CallResult, priceUsd: number): ToolOutcome {
    const spec = ENDPOINTS[id];
    const summary =
      id === 'freeDashboard' ? summarizeFreeDashboard(result.data, this.panelFilter) : summarize(id, result.data);
    const citation: Citation = {
      endpoint: id,
      url: result.url,
      fetchedAt: new Date().toISOString(),
      asOf: extractAsOf(summary),
    };
    const outcome: ToolOutcome = {
      endpoint: id,
      path,
      title: spec.title,
      priceUsd,
      free: spec.free,
      summary,
      citation,
      receipt: result.receipt
        ? {
            transaction: result.receipt.transaction,
            network: result.receipt.network,
            amountUsd: result.receipt.amountUsd,
            payer: result.receipt.payer,
          }
        : undefined,
      reused: false,
    };
    const key = `${id}:${path}`;
    this.results.set(key, outcome);
    this.order.push(key);
    return outcome;
  }
}

function extractAsOf(summary: BiqSummary): string | null {
  switch (summary.kind) {
    case 'brief':
    case 'sample':
      return summary.asOf;
    case 'network':
      return summary.refreshedAt;
    case 'eventRisk':
      return summary.from;
    case 'stablecoins':
      return summary.rows[0]?.asOfDay ?? null;
    case 'research':
      return summary.figuresAsOf;
    case 'freeDashboard':
      return summary.panels[0]?.asOf ?? null;
    case 'panel':
      return summary.panel.asOf;
    default:
      return null;
  }
}
