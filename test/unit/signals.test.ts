import { describe, expect, it } from 'vitest';
import { deriveSignals, type SignalInput } from '../../src/desk/signals';
import type { Citation } from '../../src/desk/session';
import type { BriefSummary, EventRiskSummary, FreeDashboardSummary, MacroSummary, NetworkSummary, StablecoinSummary } from '../../src/biq/summarize';

const daysFromNow = (days: number): string => {
  const date = new Date(Date.now() + days * 86_400_000);
  return date.toISOString().slice(0, 10);
};

function citations(...endpoints: string[]): Map<string, Citation> {
  return new Map(
    endpoints.map((endpoint) => [
      endpoint,
      { endpoint: endpoint as Citation['endpoint'], url: `https://www.blockchainiq.co/api/x402/v1/${endpoint}`, fetchedAt: new Date().toISOString(), asOf: '2026-12-17' },
    ]),
  );
}

const brief = (btc7d: number, eth7d = btc7d, sol7d = btc7d): BriefSummary => ({
  kind: 'brief',
  asOf: '2026-12-17T08:00:00.000Z',
  coins: [
    { symbol: 'BTC', price: 90000, change24h: 0.4, change7d: btc7d, change30d: 2, rank: 1 },
    { symbol: 'ETH', price: 3200, change24h: 0.2, change7d: eth7d, change30d: 1, rank: 2 },
    { symbol: 'SOL', price: 150, change24h: 0.1, change7d: sol7d, change30d: 3, rank: 5 },
    { symbol: 'XRP', price: 2.1, change24h: -0.1, change7d: sol7d, change30d: 4, rank: 4 },
  ],
  events: [],
  flags: ['1 high-importance event in the next 48h'],
});

const stablecoins = (d7: number, total = 10_000_000_000): StablecoinSummary => ({
  kind: 'stablecoins',
  rows: [
    {
      chain: 'base',
      token: 'USDC',
      totalSupply: total / 2,
      change1d: 1_000_000,
      change7d: d7 / 2,
      change30d: 100_000_000,
      netIssuance7d: { cctpV2: 5_000_000, unlabelled: -1_000_000 },
      blacklistAdds30d: 2,
      lastControlEvent: 'MinterConfigured',
      asOfDay: '2026-12-16',
    },
    {
      chain: 'ethereum',
      token: 'USDC',
      totalSupply: total / 2,
      change1d: 1_000_000,
      change7d: d7 / 2,
      change30d: 100_000_000,
      netIssuance7d: { cctpV1: 3_000_000 },
      blacklistAdds30d: 1,
      lastControlEvent: 'Blacklisted',
      asOfDay: '2026-12-16',
    },
  ],
});

const network = (change7dPct: number): NetworkSummary => ({
  kind: 'network',
  chain: 'btc',
  title: 'Bitcoin network',
  metrics: [
    {
      title: 'Active addresses',
      unit: 'count',
      latestValue: 700_000,
      latestAt: '2026-12-15T00:00:00.000Z',
      priorValue: 710_000,
      change7dPct,
      analystRead: 'Band-bound.',
    },
    {
      title: 'Transactions per week',
      unit: 'count',
      latestValue: 4_600_000,
      latestAt: '2026-12-15T00:00:00.000Z',
      priorValue: 4_700_000,
      change7dPct: change7dPct - 0.5,
      analystRead: null,
    },
  ],
  refreshedAt: '2026-12-16T00:00:00.000Z',
});

const macro = (value: number, prior: number): MacroSummary => ({
  kind: 'macro',
  indicators: [
    {
      label: 'CPI inflation (y/y)',
      category: 'Inflation',
      value,
      unit: '%',
      asOf: '2026-11-01',
      priorValue: prior,
      delta: Number((value - prior).toFixed(4)),
    },
  ],
});

const events = (importance: number, daysAhead = 1): EventRiskSummary => ({
  kind: 'eventRisk',
  from: '2026-12-17',
  days: 7,
  highImportance: importance >= 3 ? 1 : 0,
  events: [
    {
      date: daysFromNow(daysAhead),
      time: '08:30',
      title: 'Consumer Price Index (CPI)',
      category: 'Macro',
      importance,
    },
  ],
});

const dashboard = (spread: number): FreeDashboardSummary => ({
  kind: 'freeDashboard',
  slug: 'macro-and-rates',
  title: 'Macro and Rates',
  attribution: 'Sources: FRED',
  panels: [
    {
      slug: 'yield-curve-spreads',
      title: 'Yield curve spreads',
      subtitle: null,
      kind: 'time_series',
      unit: 'percent',
      asOf: '2026-12-14',
      latest: [{ label: '10-year minus 2-year', value: spread }],
      analystRead: null,
    },
  ],
});

describe('signal engine', () => {
  it('flags price rising on a shrinking dollar base', () => {
    const out = deriveSignals(
      { brief: brief(4.2), stablecoins: stablecoins(-600_000_000) },
      citations('brief', 'stablecoins'),
    );
    const signal = out.signals.find((item) => item.id === 'liquidity-divergence');
    expect(signal).toBeDefined();
    expect(signal?.severity).toBe('critical');
    expect(signal?.detail).toContain('$600.00M');
    expect(signal?.evidence).toHaveLength(2);
    expect(out.regime.label).toBe('fragile bid');
  });

  it('does not flag a healthy combination', () => {
    const out = deriveSignals(
      { brief: brief(3.1), stablecoins: stablecoins(300_000_000) },
      citations('brief', 'stablecoins'),
    );
    expect(out.signals.find((item) => item.id === 'liquidity-divergence')).toBeUndefined();
    expect(out.regime.label).toBe('constructive');
  });

  it('flags price rising while chain usage falls', () => {
    const out = deriveSignals({ brief: brief(5), network: network(-4) }, citations('brief', 'network'));
    const signal = out.signals.find((item) => item.id === 'usage-divergence');
    expect(signal?.severity).toBe('watch');
    expect(signal?.headline.toLowerCase()).toContain('active addresses');
  });

  it('flags usage holding up while price falls', () => {
    const out = deriveSignals({ brief: brief(-4), network: network(3) }, citations('brief', 'network'));
    expect(out.signals.find((item) => item.id === 'accumulation-hint')).toBeDefined();
  });

  it('flags a high-importance event inside the window', () => {
    const out = deriveSignals({ eventRisk: events(3, 1) }, citations('eventRisk'));
    const signal = out.signals.find((item) => item.id === 'event-window');
    expect(signal?.severity).toBe('critical');
    expect(signal?.detail).toContain('Consumer Price Index');
  });

  it('ignores events outside the window', () => {
    const out = deriveSignals({ eventRisk: events(3, 20) }, citations('eventRisk'));
    expect(out.signals.find((item) => item.id === 'event-window')).toBeUndefined();
  });

  it('flags re-accelerating inflation and an inverted curve', () => {
    const out = deriveSignals(
      { macro: macro(3.4, 3.1), freeDashboard: dashboard(-0.2) },
      citations('macro', 'freeDashboard'),
    );
    expect(out.signals.find((item) => item.id === 'macro-headwind')?.severity).toBe('watch');
    expect(out.signals.find((item) => item.id === 'curve-inverted')).toBeDefined();
  });

  it('flags wide dispersion across the tape', () => {
    const out = deriveSignals({ brief: brief(2, -14) }, citations('brief'));
    const signal = out.signals.find((item) => item.id === 'dispersion');
    expect(signal?.headline).toContain('16.0pt');
  });

  it('reports what it could not check instead of guessing', () => {
    const out = deriveSignals({}, citations());
    const gap = out.signals.find((item) => item.id === 'coverage-gap');
    expect(gap?.severity).toBe('info');
    expect(gap?.headline).toContain('market brief');
    expect(out.regime.missing.length).toBe(5);
  });

  it('sorts critical signals before watch and info', () => {
    const out = deriveSignals(
      { brief: brief(6, -10), stablecoins: stablecoins(-700_000_000), eventRisk: events(3, 1) },
      citations('brief', 'stablecoins', 'eventRisk'),
    );
    const severities = out.signals.map((signal) => signal.severity);
    const firstInfo = severities.indexOf('info');
    const lastWatch = severities.lastIndexOf('watch');
    expect(firstInfo).toBeGreaterThan(lastWatch);
  });
});
