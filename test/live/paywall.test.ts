/**
 * Opt-in: attempt a real x402 payment with a randomly generated, unfunded wallet.
 *
 * Why this exists: it is the only way to prove the *whole* payment path works —
 * quote → EIP-3009 signature → PAYMENT-SIGNATURE → facilitator verification —
 * without spending anything. The facilitator rejects the authorization for
 * `insufficient_funds`, no transfer is ever submitted, and the client must
 * report `payment_rejected` / not charged instead of pretending it succeeded.
 *
 * Run it explicitly:
 *   RUN_PAYWALL=1 npx vitest run test/live/paywall.test.ts
 *
 * It is off by default so a normal `npm test` does not poke a third-party
 * facilitator on every run.
 */

import { describe, expect, it } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { BiqClient } from '../../src/x402/client';
import { SpendLedger } from '../../src/x402/ledger';
import { PaymentRejectedError } from '../../src/x402/errors';
import type { DeskConfig } from '../../src/config';

const enabled = process.env.RUN_PAYWALL === '1';

describe.skipIf(!enabled)('live: unfunded payment is rejected cleanly', () => {
  it('signs, sends, and reports insufficient_funds without charging', async () => {
    const privateKey = generatePrivateKey();
    const config: DeskConfig = {
      baseUrl: 'https://www.blockchainiq.co',
      network: 'eip155:8453',
      maxUsdPerCall: 0.25,
      sessionBudgetUsd: 0.2,
      timeoutMs: 30_000,
      retries: 0,
      privateKey,
      walletAddress: privateKeyToAccount(privateKey).address,
      model: 'test',
    };
    const ledger = new SpendLedger({ budgetUsd: 0.2, maxPerCallUsd: 0.25 });
    const client = new BiqClient(config, { ledger });

    let caught: unknown;
    try {
      await client.call('/brief');
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(PaymentRejectedError);
    expect((caught as PaymentRejectedError).details.reason).toMatch(/insufficient_funds|invalid|exact/i);
    expect((caught as PaymentRejectedError).charged).toBe(false);
    expect(ledger.spentUsd).toBe(0);
  }, 60_000);
});
