import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { BiqClient } from '../../src/x402/client';
import { SpendLedger } from '../../src/x402/ledger';
import { DeskSession } from '../../src/desk/session';
import { runLocalBriefing } from '../../src/desk/composer';
import { PaymentRejectedError } from '../../src/x402/errors';
import type { DeskConfig } from '../../src/config';
import { makeFakeServer, type FakeServerOptions } from '../helpers/fake-server';

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(path.join(__dirname, '..', 'fixtures', name), 'utf8'));

const PAID = {
  '/api/x402/v1/brief': { amountAtomic: '10000', payload: fixture('examples/brief.payload.json') },
  '/api/x402/v1/stablecoins': { amountAtomic: '20000', payload: fixture('examples/stablecoins.payload.json') },
  '/api/x402/v1/network/btc': { amountAtomic: '30000', payload: fixture('examples/network-bitcoin.payload.json') },
  '/api/x402/v1/macro': { amountAtomic: '50000', payload: fixture('examples/macro.payload.json') },
  '/api/x402/v1/event-risk?days=7&minImportance=2': {
    amountAtomic: '50000',
    payload: fixture('examples/event-risk.payload.json'),
  },
  '/api/x402/v1/research/btc': { amountAtomic: '50000', payload: { data: { slug: 'btc', markdown: '# BTC' } } },
};

const FREE = {
  '/api/x402/v1/sample': fixture('sample.json'),
  '/api/x402/v1/free/dashboards/macro-and-rates': fixture('free-dashboard-macro.json'),
  '/api/x402/v1/free/dashboards': fixture('free-dashboards.json'),
};

function makeClient(options: FakeServerOptions, budget = 0.2) {
  const key = generatePrivateKey();
  const config: DeskConfig = {
    baseUrl: 'https://www.blockchainiq.co',
    network: 'eip155:8453',
    maxUsdPerCall: 0.25,
    sessionBudgetUsd: budget,
    timeoutMs: 5_000,
    retries: 0,
    privateKey: key,
    walletAddress: privateKeyToAccount(key).address,
    model: 'test',
  };
  const server = makeFakeServer(options);
  const ledger = new SpendLedger({ budgetUsd: budget, maxPerCallUsd: config.maxUsdPerCall });
  return { client: new BiqClient(config, { fetchImpl: server.fetch, ledger }), server, ledger };
}

describe('client against a fake x402 server', () => {
  it('does not pay for a free endpoint and sends no payment header', async () => {
    const { client, server, ledger } = makeClient({ free: FREE, paid: PAID });
    const result = await client.call('/sample');
    expect(result.status).toBe(200);
    expect(result.quote).toBeNull();
    expect(result.receipt).toBeUndefined();
    expect(ledger.spentUsd).toBe(0);
    expect(server.calls.every((call) => !call.paid)).toBe(true);
  });

  it('quotes a paid endpoint without paying', async () => {
    const { client, server, ledger } = makeClient({ free: FREE, paid: PAID });
    const quote = await client.quote('/brief');
    expect(quote?.priceUsd).toBe(0.01);
    expect(ledger.spentUsd).toBe(0);
    expect(server.calls.every((call) => !call.paid)).toBe(true);
  });

  it('pays, retries with the signature and records the receipt', async () => {
    const { client, server, ledger } = makeClient({ free: FREE, paid: PAID });
    const result = await client.call('/brief');
    expect(result.status).toBe(200);
    expect(result.receipt?.transaction).toMatch(/^0x0{63}1$/);
    expect(result.receipt?.amountUsd).toBe(0.01);
    expect(ledger.spentUsd).toBe(0.01);
    // Two free probes (our own preflight for the price, then the SDK's own 402
    // handshake) and exactly one request that carries the payment signature.
    expect(server.calls.map((call) => call.paid)).toEqual([false, false, true]);
  });

  it('refuses to sign when the per-call cap is too low, and spends nothing', async () => {
    const key = generatePrivateKey();
    const server = makeFakeServer({ free: FREE, paid: PAID });
    const ledger = new SpendLedger({ budgetUsd: 1, maxPerCallUsd: 0.005 });
    const client = new BiqClient(
      {
        baseUrl: 'https://www.blockchainiq.co',
        network: 'eip155:8453',
        maxUsdPerCall: 0.005,
        sessionBudgetUsd: 1,
        timeoutMs: 5_000,
        retries: 0,
        privateKey: key,
        walletAddress: privateKeyToAccount(key).address,
        model: 'test',
      },
      { fetchImpl: server.fetch, ledger },
    );
    await expect(client.call('/brief')).rejects.toThrow(/per call exceeds/);
    expect(ledger.spentUsd).toBe(0);
    expect(server.calls.some((call) => call.paid)).toBe(false);
  });

  it('surfaces a rejected settlement as payment_rejected and charges nothing', async () => {
    const { client, ledger } = makeClient({
      free: FREE,
      paid: { '/api/x402/v1/brief': { ...PAID['/api/x402/v1/brief'], reject: true, rejectReason: 'insufficient_funds' } },
    });
    await expect(client.call('/brief')).rejects.toBeInstanceOf(PaymentRejectedError);
    expect(ledger.spentUsd).toBe(0);
  });
});

describe('deterministic composer', () => {
  it('buys the plan cheapest-first and stops at the budget', async () => {
    const { client, server, ledger } = makeClient({ free: FREE, paid: PAID });
    const run = await runLocalBriefing(client, { budgetUsd: 0.11 });

    expect(ledger.spentUsd).toBeCloseTo(0.11, 6);
    expect(ledger.settledCount).toBe(4);
    expect(run.outcomes.filter((outcome) => outcome.free)).toHaveLength(2);
    expect(run.input.nextCall?.title).toBe('Event risk (7 days)');
    expect(run.markdown).toContain('## What this run cost');
    expect(run.markdown).toContain('$0.11');
    expect(server.calls.filter((call) => call.paid)).toHaveLength(4);
  });

  it('makes no paid call when the budget is below the cheapest price', async () => {
    const { client, ledger } = makeClient({ free: FREE, paid: PAID }, 0.005);
    const run = await runLocalBriefing(client, { budgetUsd: 0.005 });
    expect(ledger.spentUsd).toBe(0);
    expect(run.input.nextCall?.title).toBe('Market brief');
    expect(run.signals.regime.label).toBe('unclassified');
  });

  it('never pays twice for the same endpoint in one session', async () => {
    const { client, server, ledger } = makeClient({ free: FREE, paid: PAID });
    const session = new DeskSession(client);
    const first = await session.buy('brief');
    const second = await session.buy('brief');
    expect(first.reused).toBe(false);
    expect(second.reused).toBe(true);
    expect(ledger.settledCount).toBe(1);
    expect(server.calls.filter((call) => call.paid)).toHaveLength(1);
  });

  it('keeps going when one purchase fails and reports the gap', async () => {
    const { client } = makeClient({
      free: FREE,
      paid: { ...PAID, '/api/x402/v1/stablecoins': { ...PAID['/api/x402/v1/stablecoins'], reject: true } },
    });
    const run = await runLocalBriefing(client, { budgetUsd: 0.2 });
    expect(run.outcomes.some((outcome) => outcome.endpoint === 'brief')).toBe(true);
    expect(run.outcomes.some((outcome) => outcome.endpoint === 'stablecoins')).toBe(false);
    expect(run.markdown).toContain('stablecoin supply');
  });
});
