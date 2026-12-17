#!/usr/bin/env node
/**
 * Refresh the test fixtures from the live Blockchain IQ API.
 *
 * Everything written here is either a free endpoint or the paywall metadata the
 * server publishes for free (the 402 body/header and its example payload), so
 * refreshing costs nothing:
 *
 *   node scripts/refresh-fixtures.mjs
 *
 * The fixtures are committed so the unit tests run offline.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const BASE = 'https://www.blockchainiq.co/api/x402/v1';
const OUT = path.join(process.cwd(), 'test', 'fixtures');

async function get(pathname) {
  const response = await fetch(`${BASE}${pathname}`, { headers: { accept: 'application/json' } });
  const text = await response.text();
  return { status: response.status, headers: response.headers, text };
}

function paymentRequiredFrom(headers) {
  const header = headers.get('payment-required');
  if (!header) throw new Error('no PAYMENT-REQUIRED header');
  return JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
}

async function main() {
  await mkdir(path.join(OUT, 'examples'), { recursive: true });

  const catalog = await get('');
  const catalogJson = JSON.parse(catalog.text);
  // Trim the discovery blocks: they are documentation, not test data.
  const trimmed = {
    ...catalogJson,
    data: catalogJson.data.map(({ discovery, ...rest }) => rest),
  };
  await writeFile(path.join(OUT, 'catalog.json'), JSON.stringify(trimmed, null, 2));

  const sample = await get('/sample');
  await writeFile(path.join(OUT, 'sample.json'), sample.text);

  const dashboards = await get('/free/dashboards');
  await writeFile(path.join(OUT, 'free-dashboards.json'), dashboards.text);

  // The full macro dashboard is ~170 KB of history; keep the three panels the
  // desk actually reads, so the fixture stays reviewable.
  const macroDashboard = await get('/free/dashboards/macro-and-rates');
  const macroJson = JSON.parse(macroDashboard.text);
  const keep = new Set(['policy-rate-corridor', 'yield-curve-spreads', 'inflation-yoy']);
  await writeFile(
    path.join(OUT, 'free-dashboard-macro.json'),
    JSON.stringify(
      {
        ...macroJson,
        panelCount: macroJson.data.panels.filter((panel) => keep.has(panel.panelSlug)).length,
        data: { ...macroJson.data, panels: macroJson.data.panels.filter((panel) => keep.has(panel.panelSlug)) },
      },
      null,
      2,
    ),
  );

  const paid = ['/brief', '/macro', '/network/bitcoin', '/stablecoins', '/event-risk', '/indices'];
  for (const pathname of paid) {
    const response = await get(pathname);
    if (response.status !== 402) throw new Error(`${pathname} did not answer 402 (got ${response.status})`);
    const required = paymentRequiredFrom(response.headers);
    const name = pathname.replace(/^\//, '').replace(/\//g, '-');
    await writeFile(path.join(OUT, 'examples', `${name}.payment-required.json`), JSON.stringify(required, null, 2));
    const example = required?.extensions?.bazaar?.info?.output?.example;
    if (example) {
      await writeFile(path.join(OUT, 'examples', `${name}.payload.json`), JSON.stringify(example, null, 2));
    }
    console.log(`${pathname} → ${required.accepts[0].amount} atomic (${required.accepts.length} rails)`);
  }

  const briefHeader = paymentRequiredFrom((await get('/brief')).headers);
  await writeFile(
    path.join(OUT, 'payment-required-brief.txt'),
    Buffer.from(JSON.stringify(briefHeader)).toString('base64'),
  );

  console.log(`fixtures written to ${OUT}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
