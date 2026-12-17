/**
 * Session spend ledger.
 *
 * Every payment this process signs passes through here first. Two caps apply:
 *   - BIQ_MAX_USD_PER_CALL  (single call)
 *   - BIQ_SESSION_BUDGET_USD (sum of all settled calls in this process)
 *
 * A call that would break either cap is refused *before* a payment payload is
 * signed, so a misconfigured agent cannot drain a wallet by looping tools.
 */

import { SpendLimitError } from './errors';
import { formatUsd, toMicroUsd, fromMicroUsd } from '../util/money';

export interface SpendReceipt {
  id: string;
  url: string;
  endpoint: string;
  network: string;
  asset: string;
  amountAtomic: string;
  amountUsd: number;
  transaction: string;
  payer?: string;
  settledAt: string;
  success: boolean;
  errorReason?: string;
}

export interface LedgerOptions {
  budgetUsd: number;
  maxPerCallUsd: number;
}

export class SpendLedger {
  readonly budgetMicro: number;
  readonly maxPerCallMicro: number;
  private spentMicro = 0;
  private readonly receipts: SpendReceipt[] = [];
  private sequence = 0;

  constructor(options: LedgerOptions) {
    if (!Number.isFinite(options.budgetUsd) || options.budgetUsd < 0) {
      throw new SpendLimitError(`Session budget must be a non-negative number, got ${options.budgetUsd}.`);
    }
    if (!Number.isFinite(options.maxPerCallUsd) || options.maxPerCallUsd <= 0) {
      throw new SpendLimitError(`Per-call cap must be a positive number, got ${options.maxPerCallUsd}.`);
    }
    this.budgetMicro = toMicroUsd(options.budgetUsd);
    this.maxPerCallMicro = toMicroUsd(options.maxPerCallUsd);
  }

  get spentUsd(): number {
    return fromMicroUsd(this.spentMicro);
  }

  get remainingUsd(): number {
    return fromMicroUsd(Math.max(0, this.budgetMicro - this.spentMicro));
  }

  get budgetUsd(): number {
    return fromMicroUsd(this.budgetMicro);
  }

  get maxPerCallUsd(): number {
    return fromMicroUsd(this.maxPerCallMicro);
  }

  get all(): readonly SpendReceipt[] {
    return this.receipts;
  }

  /**
   * Throw unless a call at `priceUsd` fits both caps.
   * Called after the (free) quote and before signing anything.
   */
  assertCanSpend(priceUsd: number, url: string): void {
    const cost = toMicroUsd(priceUsd);
    if (cost > this.maxPerCallMicro) {
      throw new SpendLimitError(
        `Refusing ${url}: ${formatUsd(priceUsd)} per call exceeds BIMAX_USD_PER_CALL ${formatUsd(this.maxPerCallUsd)}.`,
        { url },
      );
    }
    if (cost > this.budgetMicro - this.spentMicro) {
      throw new SpendLimitError(
        `Refusing ${url}: ${formatUsd(priceUsd)} would take this session past its ${formatUsd(
          this.budgetUsd,
        )} budget (${formatUsd(this.remainingUsd)} left).`,
        { url },
      );
    }
  }

  /** Record a settled (or explicitly failed) payment. */
  record(receipt: Omit<SpendReceipt, 'id'>): SpendReceipt {
    this.sequence += 1;
    const full: SpendReceipt = { id: `pay_${this.sequence}`, ...receipt };
    this.receipts.push(full);
    if (full.success) {
      this.spentMicro += toMicroUsd(full.amountUsd);
    }
    return full;
  }

  /** Sum of successful payments only. */
  get settledCount(): number {
    return this.receipts.filter((receipt) => receipt.success).length;
  }

  toJSON(): {
    budgetUsd: number;
    maxPerCallUsd: number;
    spentUsd: number;
    remainingUsd: number;
    receipts: SpendReceipt[];
  } {
    return {
      budgetUsd: this.budgetUsd,
      maxPerCallUsd: this.maxPerCallUsd,
      spentUsd: this.spentUsd,
      remainingUsd: this.remainingUsd,
      receipts: [...this.receipts],
    };
  }
}
