/**
 * Live tests against blockchainiq.co.
 *
 * These run by default (they are fast and free) and can be skipped in an
 * offline environment with BIQ_SKIP_LIVE=1.
 *
 * What they prove, without spending anything:
 *   - the free endpoints answer with the documented shapes
 *   - the paywall answers 402 with a PAYMENT-REQUIRED header we can parse
 *   - the quoted price, asset and payTo match the catalog
 *   - parameters are validated locally, because BIQ gates payment before input
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BiqClient } from '../../src/x402/client';
import { loadConfig } from '../../src/config';
import { decodePaymentRequiredHeader, buildQuote, quoteFromResponse } from '../../src/x402/payment-required';
import { summarizeBrief, summarizeFreeDashboard, summarizeSample } from '../../src/biq/summarize';
import { DeskSession } from '../../src/desk/session';
import { NotFoundError } from '../../src/x402/errors';

const skip = process.env.BIQ_SKIP_LIVE === '1';
const client = new BiqClient(loadConfig({ loadEnvFile: false }));
const catalog = JSON.parse(readFileSync(path.join(__dirname, '..', 'fixtures', 'catalog.json'), 'utf8'));

describe.skipIf(skip)('live: free endpoints', () => {
  it('serves the catalog with free and paid resources', async () => {
    const result = await client.fetchUnpaid('/api/x402/v1');
    expect(result.status).toBe(200);
    const body = result.data as { data: { id: string; price: string; path: string }[]; x402Version: number };
    expect(body.x402Version).toBe(2);
    expect(body.data.length).toBeGreaterThan(50);
    expect(body.data.some((resource) => resource.price === 'free')).toBe(true);
    expect(body.data.find((resource) => resource.id === 'brief')?.price).toBe('$0.01');
  });

  it('serves the free bitcoin sample with a recent day', async () => {
    const result = await client.fetchUnpaid('/api/x402/v1/sample');
    const summary = summarizeSample(result.data);
    expect(result.status).toBe(200);
    expect(summary.transactions).toBeGreaterThan(0);
    expect(summary.activeAddresses).toBeGreaterThan(0);
    expect(summary.feesBtc).toBeGreaterThan(0);
    const asOf = Date.parse(`${summary.asOf}T00:00:00Z`);
    expect(Date.now() - asOf).toBeLessThan(10 * 86_400_000);
  });

  it('lists three free dashboards', async () => {
    const result = await client.fetchUnpaid('/api/x402/v1/free/dashboards');
    const body = result.data as { count: number; data: { slug: string }[] };
    expect(body.count).toBe(3);
    expect(body.data.map((row) => row.slug)).toContain('macro-and-rates');
  });

  it('serves a free dashboard with analyst reads', async () => {
    const session = new DeskSession(client);
    const outcome = await session.free('freeDashboard', { slug: 'macro-and-rates' });
    const summary = outcome.summary as ReturnType<typeof summarizeFreeDashboard>;
    expect(summary.kind).toBe('freeDashboard');
    expect(summary.panels.length).toBeGreaterThan(5);
    expect(summary.panels.some((panel) => typeof panel.analystRead === 'string')).toBe(true);
    expect(outcome.priceUsd).toBe(0);
  });

  it('404s on an unknown free dashboard and says why', async () => {
    await expect(client.fetchUnpaid('/api/x402/v1/free/dashboards/not-a-dashboard')).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe.skipIf(skip)('live: the x402 paywall', () => {
  it('answers 402 with a parseable PAYMENT-REQUIRED header on /brief', async () => {
    const result = await client.fetchUnpaid('/api/x402/v1/brief');
    expect(result.status).toBe(402);
    const header = result.headers.get('payment-required');
    expect(header).toBeTruthy();
    const required = decodePaymentRequiredHeader(header!);
    expect(required.x402Version).toBe(2);
    expect(required.accepts.length).toBe(3);
    expect(required.accepts.every((accept) => accept.amount === '10000')).toBe(true);
    expect(required.accepts.map((accept) => accept.network)).toEqual([
      'eip155:8453',
      'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
      'eip155:137',
    ]);
  });

  it('quotes the catalog price and the catalog payTo', async () => {
    const quote = await client.quote('/api/x402/v1/brief');
    expect(quote?.priceUsd).toBe(0.01);
    const baseRail = quote?.options.find((option) => option.network === 'eip155:8453');
    const catalogRail = catalog.paymentRails.find((rail: { network: string }) => rail.network === 'eip155:8453');
    expect(baseRail?.payTo.toLowerCase()).toBe(catalogRail.payTo.toLowerCase());
    expect(baseRail?.asset.toLowerCase()).toBe('0x833589fcD6eDb6E08f4c7C32D4f71b54bdA02913'.toLowerCase());
  });

  it('quotes each planned endpoint at its catalog price', async () => {
    const expected: [string, number][] = [
      ['/api/x402/v1/brief', 0.01],
      ['/api/x402/v1/stablecoins', 0.02],
      ['/api/x402/v1/network/btc', 0.03],
      ['/api/x402/v1/macro', 0.05],
      ['/api/x402/v1/event-risk?days=7&minImportance=2', 0.05],
    ];
    for (const [pathname, price] of expected) {
      const quote = await client.quote(pathname);
      expect(quote?.priceUsd, pathname).toBe(price);
    }
  });

  it('parses the quote from the raw Response as well as via the client', async () => {
    const response = await fetch('https://www.blockchainiq.co/api/x402/v1/brief');
    const quote = quoteFromResponse(response, 'https://www.blockchainiq.co/api/x402/v1/brief');
    expect(quote?.priceUsd).toBe(0.01);
    expect(buildQuote(response.url || 'https://x', decodePaymentRequiredHeader(response.headers.get('payment-required')!)).priceUsd).toBe(0.01);
  });

  it('gates payment before validating parameters (so we validate locally)', async () => {
    // /event-risk?days=500 is invalid, but the paywall answers first: 402, not 400.
    const result = await client.fetchUnpaid('/api/x402/v1/event-risk?days=500');
    expect(result.status).toBe(402);
  });

  it('does not leak data through the 402 body', async () => {
    const result = await client.fetchUnpaid('/api/x402/v1/brief');
    const body = result.data as Record<string, unknown>;
    expect(body.data).toBeUndefined();
    expect(body.price).toBe('$0.01');
  });
});

describe.skipIf(skip)('live: spend gate', () => {
  it('quotes instead of paying when --yes is missing, and exits 2', async () => {
    const { main } = await import('../../src/cli');
    const code = await main(['call', '/brief']);
    expect(code).toBe(2);
  });
});

describe.skipIf(skip)('live: free-only briefing', () => {
  it('builds a briefing from free data alone without a wallet', async () => {
    const session = new DeskSession(client);
    await session.free('sample');
    await session.free('freeDashboard', { slug: 'macro-and-rates' });
    expect(session.outcomes).toHaveLength(2);
    expect(session.spentUsd).toBe(0);
    const summary = summarizeBrief({ data: { coins: [], events: [], flags: [], asOf: null } });
    expect(summary.coins).toEqual([]);
  });
});
