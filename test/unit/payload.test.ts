import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { createX402Client } from '../../src/x402/paying';
import { buildQuote, decodePaymentRequiredHeader } from '../../src/x402/payment-required';
import type { PaymentRequired } from '@x402/core/types';

/** Decode a fixture into the SDK's PaymentRequired shape (BIQ always sends `resource`). */
const decode = (value: string): PaymentRequired => decodePaymentRequiredHeader(value) as PaymentRequired;

const fixture = (name: string): string =>
  readFileSync(path.join(__dirname, '..', 'fixtures', name), 'utf8').trim();

describe('x402 payment payload (offline)', () => {
  it('signs an EIP-3009 authorization for the quoted amount without any network call', async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    const required = decode(fixture('payment-required-brief.txt'));
    const quote = buildQuote('https://www.blockchainiq.co/api/x402/v1/brief', required);

    const client = createX402Client({ network: 'eip155:8453', account, maxUsdPerCall: 0.25 });
    const payload = await client.createPaymentPayload(required);

    expect(payload.x402Version).toBe(2);
    expect(payload.accepted.network).toBe('eip155:8453');
    expect(payload.accepted.amount).toBe('10000');
    expect(payload.accepted.asset.toLowerCase()).toBe(quote.options[0]!.asset.toLowerCase());

    const authorization = (payload.payload as Record<string, unknown>).authorization as Record<string, unknown>;
    expect(authorization.from).toBe(account.address);
    expect(authorization.to).toBe(quote.options[0]!.payTo);
    expect(authorization.value).toBe('10000');
    expect(String(authorization.validBefore)).toMatch(/^\d+$/);

    const signature = (payload.payload as Record<string, unknown>).signature;
    expect(typeof signature).toBe('string');
    expect((signature as string).startsWith('0x')).toBe(true);
    expect((signature as string).length).toBe(132);
  });

  it('refuses to build a payload above the per-call cap', async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    // Macro costs $0.05; with a $0.02 cap the SDK filters every rail out and
    // there is nothing left to sign.
    const required = decode(
      readFileSync(path.join(__dirname, '..', 'fixtures', 'examples', 'macro.payment-required.json'), 'utf8').trim(),
    );
    expect(required.accepts[0]?.amount).toBe('50000');
    const client = createX402Client({ network: 'eip155:8453', account, maxUsdPerCall: 0.02 });
    await expect(client.createPaymentPayload(required)).rejects.toBeTruthy();
  });

  it('runs the pre-payment guard and can abort the signature', async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    const required = decode(fixture('payment-required-brief.txt'));
    let guardRan = false;
    const client = createX402Client({
      network: 'eip155:8453',
      account,
      maxUsdPerCall: 0.25,
      onBeforePayment: async () => {
        guardRan = true;
        return { abort: true, reason: 'session budget exhausted' };
      },
    });
    await expect(client.createPaymentPayload(required)).rejects.toThrow(/session budget exhausted/);
    expect(guardRan).toBe(true);
  });
});
