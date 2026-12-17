import { describe, expect, it } from 'vitest';
import { SpendLedger } from '../../src/x402/ledger';
import { SpendLimitError } from '../../src/x402/errors';

const receipt = (amountUsd: number, success = true) => ({
  url: 'https://www.blockchainiq.co/api/x402/v1/brief',
  endpoint: 'brief',
  network: 'eip155:8453',
  asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  amountAtomic: String(Math.round(amountUsd * 1e6)),
  amountUsd,
  transaction: `0x${'a'.repeat(64)}`,
  settledAt: new Date().toISOString(),
  success,
});

describe('SpendLedger', () => {
  it('allows a call under both caps', () => {
    const ledger = new SpendLedger({ budgetUsd: 0.2, maxPerCallUsd: 0.25 });
    expect(() => ledger.assertCanSpend(0.05, 'https://x/brief')).not.toThrow();
  });

  it('refuses a call above the per-call cap', () => {
    const ledger = new SpendLedger({ budgetUsd: 5, maxPerCallUsd: 0.25 });
    expect(() => ledger.assertCanSpend(0.5, 'https://x/pro')).toThrow(SpendLimitError);
  });

  it('refuses a call that would exceed the session budget', () => {
    const ledger = new SpendLedger({ budgetUsd: 0.06, maxPerCallUsd: 0.25 });
    ledger.record(receipt(0.05));
    expect(() => ledger.assertCanSpend(0.05, 'https://x/macro')).toThrow(/past its \$0\.06 budget/);
  });

  it('counts only settled payments against the budget', () => {
    const ledger = new SpendLedger({ budgetUsd: 0.2, maxPerCallUsd: 0.25 });
    ledger.record(receipt(0.05));
    ledger.record(receipt(0.03, false));
    expect(ledger.spentUsd).toBe(0.05);
    expect(ledger.remainingUsd).toBe(0.15);
    expect(ledger.settledCount).toBe(1);
  });

  it('accumulates cents exactly', () => {
    const ledger = new SpendLedger({ budgetUsd: 0.03, maxPerCallUsd: 0.05 });
    ledger.record(receipt(0.01));
    ledger.record(receipt(0.02));
    expect(ledger.spentUsd).toBe(0.03);
    expect(ledger.remainingUsd).toBe(0);
    expect(() => ledger.assertCanSpend(0.01, 'https://x/brief')).toThrow(SpendLimitError);
  });

  it('numbers receipts in order and serialises for the report', () => {
    const ledger = new SpendLedger({ budgetUsd: 0.2, maxPerCallUsd: 0.25 });
    const first = ledger.record(receipt(0.01));
    const second = ledger.record(receipt(0.02));
    expect(first.id).toBe('pay_1');
    expect(second.id).toBe('pay_2');
    const json = ledger.toJSON();
    expect(json.receipts).toHaveLength(2);
    expect(json.budgetUsd).toBe(0.2);
  });

  it('rejects nonsense caps at construction', () => {
    expect(() => new SpendLedger({ budgetUsd: -1, maxPerCallUsd: 0.1 })).toThrow(SpendLimitError);
    expect(() => new SpendLedger({ budgetUsd: 1, maxPerCallUsd: 0 })).toThrow(SpendLimitError);
  });
});
