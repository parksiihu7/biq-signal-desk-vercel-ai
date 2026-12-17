/**
 * Regenerate `examples/simulated-briefing.md`.
 *
 * This runs the *whole* desk — plan, budget, purchases, signals, receipts,
 * markdown — against the recorded 402 example payloads in test/fixtures instead
 * of the live API. No network, no wallet, no money. It exists so the creative
 * output can be reviewed without funding a wallet, and so the pipeline can be
 * inspected offline.
 *
 *   npm run demo:simulate
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { BiqClient } from '../src/x402/client';
import { SpendLedger } from '../src/x402/ledger';
import { runLocalBriefing } from '../src/desk/composer';
import type { DeskConfig } from '../src/config';

const root = process.cwd();
const fixtures = path.join(root, 'test', 'fixtures');
const read = (name: string): unknown => JSON.parse(readFileSync(path.join(fixtures, name), 'utf8'));

const encode = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64');

const paid: Record<string, { amount: string; payload: unknown }> = {
  '/api/x402/v1/brief': { amount: '10000', payload: read('examples/brief.payload.json') },
  '/api/x402/v1/stablecoins': { amount: '20000', payload: read('examples/stablecoins.payload.json') },
  '/api/x402/v1/network/btc': { amount: '30000', payload: read('examples/network-bitcoin.payload.json') },
  '/api/x402/v1/macro': { amount: '50000', payload: read('examples/macro.payload.json') },
  '/api/x402/v1/event-risk?days=7&minImportance=2': { amount: '50000', payload: read('examples/event-risk.payload.json') },
  '/api/x402/v1/research/btc': { amount: '50000', payload: { data: { slug: 'btc', markdown: '# BTC (omitted in simulation)' } } },
};

const free: Record<string, unknown> = {
  '/api/x402/v1/sample': read('sample.json'),
  '/api/x402/v1/free/dashboards/macro-and-rates': read('free-dashboard-macro.json'),
};

let paidCount = 0;
const fakeFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const request = new Request(input as RequestInfo, init);
  const pathname = new URL(request.url).pathname + new URL(request.url).search;
  const hasPayment = request.headers.has('payment-signature');

  if (free[pathname] !== undefined) {
    return new Response(JSON.stringify(free[pathname]), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  const endpoint = paid[pathname];
  if (!endpoint) return new Response(JSON.stringify({ error: 'not found' }), { status: 404 });

  const requirement = {
    x402Version: 2,
    resource: { url: `https://www.blockchainiq.co${pathname}`, serviceName: `Simulated ${pathname}` },
    accepts: [
      {
        scheme: 'exact',
        network: 'eip155:8453',
        amount: endpoint.amount,
        asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
        payTo: '0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e',
        maxTimeoutSeconds: 300,
        extra: { name: 'USD Coin', version: '2' },
      },
    ],
  };

  if (!hasPayment) {
    return new Response(JSON.stringify({ error: 'Payment required.' }), {
      status: 402,
      headers: { 'payment-required': encode(requirement) },
    });
  }

  paidCount += 1;
  return new Response(JSON.stringify(endpoint.payload), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'payment-response': encode({
        success: true,
        transaction: `0x${'simulated'.padEnd(64, '0')}${paidCount}`,
        network: 'eip155:8453',
        amount: endpoint.amount,
      }),
    },
  });
};

const privateKey = generatePrivateKey();
const config: DeskConfig = {
  baseUrl: 'https://www.blockchainiq.co',
  network: 'eip155:8453',
  maxUsdPerCall: 0.25,
  sessionBudgetUsd: 0.2,
  timeoutMs: 5_000,
  retries: 0,
  privateKey,
  walletAddress: privateKeyToAccount(privateKey).address,
  model: 'simulation',
};

const client = new BiqClient(config, {
  fetchImpl: fakeFetch as typeof globalThis.fetch,
  ledger: new SpendLedger({ budgetUsd: 0.2, maxPerCallUsd: 0.25 }),
});

const run = await runLocalBriefing(client, { budgetUsd: 0.2 });

const header = [
  '<!--',
  '  SIMULATED RUN — no wallet, no network, no money.',
  '  Produced by `npm run demo:simulate` against the recorded PAYMENT-REQUIRED',
  '  example payloads in test/fixtures. The transaction hashes below are',
  '  placeholders; a real run writes real Base settlement hashes.',
  '-->',
  '',
].join('\n');

mkdirSync(path.join(root, 'examples'), { recursive: true });
writeFileSync(path.join(root, 'examples', 'simulated-briefing.md'), header + run.markdown, 'utf8');
console.log(`wrote examples/simulated-briefing.md (${run.markdown.length} chars, $${run.input.ledger.spentUsd} spent)`);
