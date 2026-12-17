import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  summarize,
  summarizeBrief,
  summarizeEventRisk,
  summarizeMacro,
  summarizeNetwork,
  summarizeSample,
  summarizeStablecoins,
} from '../../src/biq/summarize';

const fixtures = path.join(__dirname, '..', 'fixtures');
const example = (name: string): unknown =>
  JSON.parse(readFileSync(path.join(fixtures, 'examples', `${name}.payload.json`), 'utf8'));

describe('payload summaries', () => {
  it('reduces a brief to coins, events and flags', () => {
    const summary = summarizeBrief(example('brief'));
    expect(summary.kind).toBe('brief');
    expect(summary.coins.length).toBeGreaterThan(0);
    const btc = summary.coins.find((coin) => coin.symbol === 'BTC');
    expect(btc?.price).toBeTypeOf('number');
    expect(btc?.change7d).toBeTypeOf('number');
    expect(summary.flags.length).toBeGreaterThan(0);
    expect(summary.events.length).toBeGreaterThan(0);
  });

  it('keeps units and prior readings on macro indicators', () => {
    const summary = summarizeMacro(example('macro'));
    const cpi = summary.indicators.find((row) => /CPI/i.test(row.label));
    expect(cpi?.unit).toBe('%');
    expect(cpi?.delta).toBeTypeOf('number');
    expect(cpi?.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('carries the analyst read through for network metrics', () => {
    const summary = summarizeNetwork(example('network-bitcoin'));
    expect(summary.chain).toBe('btc');
    expect(summary.metrics.length).toBeGreaterThan(0);
    expect(summary.metrics.some((metric) => typeof metric.analystRead === 'string')).toBe(true);
    expect(summary.metrics[0]?.change7dPct).toBeTypeOf('number');
  });

  it('sums stablecoin change fields without inventing values', () => {
    const summary = summarizeStablecoins(example('stablecoins'));
    expect(summary.rows.length).toBeGreaterThan(0);
    const row = summary.rows[0]!;
    expect(row.token).toBeTypeOf('string');
    expect(row.totalSupply).toBeTypeOf('number');
    expect(Object.keys(row.netIssuance7d ?? {})).toContain('cctpV2');
  });

  it('sorts events by date and keeps importance', () => {
    const summary = summarizeEventRisk(example('event-risk'));
    expect(summary.events.length).toBeGreaterThan(0);
    expect(summary.events[0]?.importance).toBeTypeOf('number');
    const dates = summary.events.map((event) => event.date ?? '');
    expect([...dates].sort()).toEqual(dates);
  });

  it('summarises the free bitcoin sample', () => {
    const payload = JSON.parse(readFileSync(path.join(fixtures, 'sample.json'), 'utf8'));
    const summary = summarizeSample(payload);
    expect(summary.kind).toBe('sample');
    expect(summary.transactions).toBeGreaterThan(0);
    expect(summary.feesBtc).toBeGreaterThan(0);
  });

  it('falls back to a catalog-style entry for endpoints without a dedicated summary', () => {
    const summary = summarize('networks', { data: [] });
    expect(summary.kind).toBe('catalog');
    expect(summary.kind === 'catalog' && summary.resources[0]?.id).toBe('networks');
  });

  it('tolerates junk without throwing', () => {
    expect(() => summarizeBrief(null)).not.toThrow();
    expect(summarizeBrief({ data: { coins: 'nope' } }).coins).toEqual([]);
    expect(summarizeMacro({ data: [{}] }).indicators[0]?.label).toBe('indicator');
  });
});
