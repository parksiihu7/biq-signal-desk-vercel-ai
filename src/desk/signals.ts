/**
 * Signal engine.
 *
 * This is where Blockchain IQ's separate datasets become one argument. Each
 * rule pairs two independent measurements (price versus dollar supply, price
 * versus chain usage, inflation versus the curve) and only fires when both
 * sides are present. Every signal carries its evidence — endpoint, field,
 * value and timestamp — so the briefing can be audited line by line.
 *
 * The thresholds are explicit and conservative on purpose: this is a reading
 * aid, not a trading model, and the report says so.
 */

import type {
  BriefSummary,
  CoinMove,
  EventRiskSummary,
  FreeDashboardSummary,
  MacroSummary,
  NetworkSummary,
  SampleSummary,
  StablecoinSummary,
} from '../biq/summarize';
import type { Citation } from '../desk/session';
import { formatCount, formatPct, formatUsd, formatUsdCompact } from '../util/money';

export type Severity = 'critical' | 'watch' | 'info';

export interface Evidence {
  endpoint: string;
  field: string;
  value: string;
  url: string;
  asOf: string | null;
}

export interface Signal {
  id: string;
  severity: Severity;
  headline: string;
  detail: string;
  evidence: Evidence[];
  confidence: 'high' | 'medium' | 'low';
  /** What would make this reading wrong again. */
  falsifier: string;
}

export interface SignalInput {
  brief?: BriefSummary;
  macro?: MacroSummary;
  network?: NetworkSummary;
  stablecoins?: StablecoinSummary;
  eventRisk?: EventRiskSummary;
  freeDashboard?: FreeDashboardSummary;
  sample?: SampleSummary;
}

export interface SignalOutput {
  signals: Signal[];
  /** Absolute price and flow facts quoted in the report header. */
  tape: TapeRow[];
  regime: Regime;
}

export interface TapeRow {
  symbol: string;
  price: number | null;
  change24h: number | null;
  change7d: number | null;
  change30d: number | null;
  rank: number | null;
}

export interface Regime {
  label: string;
  /** Short reason built from whichever datasets were bought. */
  reason: string;
  /** Datasets that would have sharpened it. */
  missing: string[];
}

const thresholds = {
  /** A move smaller than this is noise for a 7-day crypto read. */
  priceNoisePct: 1.5,
  /** Stablecoin supply change that counts as contraction rather than drift. */
  supplyDriftUsd: 25_000_000,
  /** Chain-usage drop that contradicts a rising price. */
  usageDropPct: -2,
  /** Cross-coin 7d spread that counts as dispersion. */
  dispersionPct: 12,
  /** Event-risk window, in days. */
  eventWindowDays: 3,
};

export function deriveSignals(input: SignalInput, citations: Map<string, Citation>): SignalOutput {
  const signals: Signal[] = [];
  const btc = input.brief?.coins.find((coin) => coin.symbol === 'BTC');
  const usdc = aggregateStablecoin(input.stablecoins);
  const ev = (endpoint: string, field: string, value: string): Evidence => {
    const citation = citations.get(endpoint);
    return {
      endpoint,
      field,
      value,
      url: citation?.url ?? '',
      asOf: citation?.asOf ?? null,
    };
  };

  // 1. Dollar base versus price ------------------------------------------------
  if (btc && usdc && usdc.supplyChange7d !== null && btc.change7d !== null) {
    const supply = usdc.supplyChange7d;
    const price = btc.change7d;
    const material = Math.abs(supply) >= thresholds.supplyDriftUsd;
    if (material && price > thresholds.priceNoisePct && supply < 0) {
      signals.push({
        id: 'liquidity-divergence',
        severity: Math.abs(supply) > 500_000_000 ? 'critical' : 'watch',
        headline: 'Price is rising while the dollar base shrinks',
        detail:
          `USDC supply across the chains Blockchain IQ covers fell ${formatUsdCompact(Math.abs(supply))} over 7 days ` +
          `(${formatPct((supply / Math.max(1, usdc.totalSupply ?? 0)) * 100)} of supply) while BTC rose ${formatPct(price)}. ` +
          'Rallies that run on shrinking stablecoin float are funded by rotation, not new dollars, so they tend to be narrower and quicker to unwind.',
        evidence: [
          ev('stablecoins', 'supplyChange.d7 (USDC, summed)', formatUsdCompact(supply, true)),
          ev('brief', 'coins[btc].change7d', formatPct(price)),
        ],
        confidence: 'high',
        falsifier: 'Two consecutive weeks of positive USDC net issuance would remove the divergence.',
      });
    } else if (material && price < -thresholds.priceNoisePct && supply > 0) {
      signals.push({
        id: 'dry-powder-build',
        severity: 'info',
        headline: 'Dollar base is expanding against a falling tape',
        detail:
          `USDC supply grew ${formatUsdCompact(supply, true)} in 7 days while BTC fell ${formatPct(price)}. ` +
          'Fresh stablecoins sitting idle are the raw material for a later bid; the tell is whether they stay idle or move to exchanges.',
        evidence: [
          ev('stablecoins', 'supplyChange.d7 (USDC, summed)', formatUsdCompact(supply, true)),
          ev('brief', 'coins[btc].change7d', formatPct(price)),
        ],
        confidence: 'medium',
        falsifier: 'Issuance turning negative next week would make this a one-off mint, not a trend.',
      });
    }
  }

  // 2. Price versus chain usage ------------------------------------------------
  if (btc && input.network && btc.change7d !== null) {
    const usage = pickUsage(input.network);
    if (usage && usage.change7dPct !== null) {
      if (btc.change7d > thresholds.priceNoisePct && usage.change7dPct < thresholds.usageDropPct) {
        signals.push({
          id: 'usage-divergence',
          severity: 'watch',
          headline: `BTC price is up while ${usage.title.toLowerCase()} is down`,
          detail:
            `BTC gained ${formatPct(btc.change7d)} over 7 days but ${usage.title.toLowerCase()} on ${usage.chainLabel} ` +
            `fell ${formatPct(usage.change7dPct)} to ${formatCount(usage.latestValue)}. ` +
            'Price without usage is a positioning move; it needs a flow story (ETF, treasury buyer) to hold.',
          evidence: [
            ev('brief', 'coins[btc].change7d', formatPct(btc.change7d)),
            ev('network', `${usage.slug}.change7dPct`, formatPct(usage.change7dPct)),
          ],
          confidence: 'medium',
          falsifier: `Two weeks of rising ${usage.title.toLowerCase()} would restore the price/usage link.`,
        });
      } else if (btc.change7d < -thresholds.priceNoisePct && usage.change7dPct > Math.abs(thresholds.usageDropPct)) {
        signals.push({
          id: 'accumulation-hint',
          severity: 'info',
          headline: `Usage is holding up while BTC falls`,
          detail:
            `BTC fell ${formatPct(btc.change7d)} but ${usage.title.toLowerCase()} rose ${formatPct(usage.change7dPct)}. ` +
            'Chain demand that ignores price is usually genuine settlement or accumulation rather than speculation.',
          evidence: [
            ev('brief', 'coins[btc].change7d', formatPct(btc.change7d)),
            ev('network', `${usage.slug}.change7dPct`, formatPct(usage.change7dPct)),
          ],
          confidence: 'medium',
          falsifier: 'A single bad week in fee markets would make this a data artefact rather than demand.',
        });
      }
    }
  }

  // 3. Event window ------------------------------------------------------------
  const upcoming = upcomingHighImportance(input.eventRisk, thresholds.eventWindowDays);
  if (upcoming.length > 0) {
    signals.push({
      id: 'event-window',
      severity: upcoming.some((event) => (event.importance ?? 0) >= 3) ? 'critical' : 'watch',
      headline: `${upcoming.length} high-importance event${upcoming.length > 1 ? 's' : ''} inside ${thresholds.eventWindowDays} days`,
      detail:
        'Scheduled releases move the whole complex at once: ' +
        upcoming
          .map((event) => `${event.title}${event.date ? ` (${event.date}${event.time ? ` ${event.time} ET` : ''})` : ''}`)
          .join('; ') +
        '. Positioning into these prints, not the prints themselves, is where most of the damage happens.',
      evidence: upcoming.map((event) => ev('eventRisk', `events[${event.title}].importance`, String(event.importance ?? 'n/a'))),
      confidence: 'high',
      falsifier: 'A benign print clears the window; the signal is about timing, not direction.',
    });
  }

  // 4. Macro regime ------------------------------------------------------------
  const inflation = input.macro?.indicators.find((row) => /CPI/i.test(row.label) && row.unit === '%');
  const curve = input.freeDashboard?.panels.find((panel) => panel.slug === 'yield-curve-spreads');
  const curveValues = curve?.latest ?? [];
  const inverted = curveValues.filter((row) => /minus|minus|-/i.test(row.label) && row.value < 0);

  if (inflation && inflation.value !== null && inflation.delta !== null) {
    if (inflation.delta > 0) {
      signals.push({
        id: 'macro-headwind',
        severity: inflation.value > 3 && inflation.delta >= 0.2 ? 'watch' : 'info',
        headline: `Inflation re-accelerating: ${inflation.label} at ${inflation.value}%`,
        detail:
          `${inflation.label} rose ${inflation.delta.toFixed(2)}pt to ${inflation.value}% (prior ${inflation.priorValue}%, ` +
          `as of ${inflation.asOf}). A rising print keeps the policy rate higher for longer, which caps how much ` +
          'multiple expansion crypto can borrow from the rates market.',
        evidence: [ev('macro', `${inflation.label}.value`, `${inflation.value}% (prior ${inflation.priorValue}%)`)],
        confidence: 'high',
        falsifier: 'The next print cooling by more than 0.2pt would flip this to a tailwind.',
      });
    } else if (inflation.delta < 0) {
      signals.push({
        id: 'macro-tailwind',
        severity: 'info',
        headline: `Inflation cooling: ${inflation.label} at ${inflation.value}%`,
        detail:
          `${inflation.label} fell ${Math.abs(inflation.delta).toFixed(2)}pt to ${inflation.value}% (prior ${inflation.priorValue}%). ` +
          'Cooling prints give the Fed room, and crypto usually front-runs that room.',
        evidence: [ev('macro', `${inflation.label}.value`, `${inflation.value}% (prior ${inflation.priorValue}%)`)],
        confidence: 'medium',
        falsifier: 'A hot CPI or PCE print inside the window would remove the tailwind.',
      });
    }
  }

  if (inverted.length > 0) {
    signals.push({
      id: 'curve-inverted',
      severity: 'watch',
      headline: 'Treasury curve is inverted on at least one measure',
      detail:
        inverted.map((row) => `${row.label} at ${row.value}%`).join('; ') +
        '. An inverted curve prices a slowdown; risk assets historically top out after inversion, not at it, so treat it as a regime label rather than a timing signal.',
      evidence: inverted.map((row) => ev('freeDashboard', `yield-curve-spreads.${row.label}`, `${row.value}%`)),
      confidence: 'high',
      falsifier: 'A sustained re-steepening through positive spreads ends the regime.',
    });
  }

  // 5. Dispersion --------------------------------------------------------------
  const moves = (input.brief?.coins ?? []).filter((coin): coin is CoinMove & { change7d: number } => coin.change7d !== null);
  if (moves.length >= 2) {
    const best = moves.reduce((a, b) => (b.change7d > a.change7d ? b : a));
    const worst = moves.reduce((a, b) => (b.change7d < a.change7d ? b : a));
    const spread = best.change7d - worst.change7d;
    if (spread >= thresholds.dispersionPct) {
      signals.push({
        id: 'dispersion',
        severity: 'info',
        headline: `Wide 7-day dispersion: ${spread.toFixed(1)}pt between ${best.symbol} and ${worst.symbol}`,
        detail:
          `${best.symbol} ${formatPct(best.change7d)} versus ${worst.symbol} ${formatPct(worst.change7d)} over 7 days. ` +
          'Dispersion this wide means the trade is relative value, not beta: index exposure dilutes the move.',
        evidence: [
          ev('brief', `coins[${best.symbol}].change7d`, formatPct(best.change7d)),
          ev('brief', `coins[${worst.symbol}].change7d`, formatPct(worst.change7d)),
        ],
        confidence: 'high',
        falsifier: 'Dispersion collapsing under 5pt would mean a beta-driven tape again.',
      });
    }
  }

  // 6. Stablecoin plumbing -----------------------------------------------------
  const blacklistAdds = (input.stablecoins?.rows ?? []).reduce((sum, row) => sum + (row.blacklistAdds30d ?? 0), 0);
  if (blacklistAdds > 0) {
    signals.push({
      id: 'stablecoin-controls',
      severity: 'info',
      headline: `${blacklistAdds} stablecoin blacklist action${blacklistAdds > 1 ? 's' : ''} in 30 days`,
      detail:
        'Circle control events are a compliance thermometer: they rise when law-enforcement or sanctions pressure rises, ' +
        'and they are the main non-market risk for anyone holding USDC in a hot wallet.',
      evidence: [ev('stablecoins', 'blacklist.adds30d (summed)', String(blacklistAdds))],
      confidence: 'high',
      falsifier: 'A quiet month (zero adds) would normalise this.',
    });
  }

  // 7. What we could not check -------------------------------------------------
  const missing: string[] = [];
  if (!input.brief) missing.push('market brief (price moves and 48h flags)');
  if (!input.stablecoins) missing.push('stablecoin supply');
  if (!input.network) missing.push('chain usage');
  if (!input.macro) missing.push('macro indicators');
  if (!input.eventRisk) missing.push('scheduled events');
  if (missing.length > 0) {
    signals.push({
      id: 'coverage-gap',
      severity: 'info',
      headline: `Not bought this run: ${missing.join(', ')}`,
      detail:
        'Each missing dataset is a rule that could not fire. Raise --budget to close the gap; the plan in the header shows the next cheapest call.',
      evidence: [],
      confidence: 'high',
      falsifier: 'Buying the missing endpoints and re-running removes this line.',
    });
  }

  return {
    signals: signals.sort((a, b) => severityRank(a.severity) - severityRank(b.severity)),
    tape: (input.brief?.coins ?? []).map((coin) => ({
      symbol: coin.symbol,
      price: coin.price,
      change24h: coin.change24h,
      change7d: coin.change7d,
      change30d: coin.change30d,
      rank: coin.rank,
    })),
    regime: describeRegime(input, btc, usdc),
  };
}

function severityRank(severity: Severity): number {
  return severity === 'critical' ? 0 : severity === 'watch' ? 1 : 2;
}

interface UsagePick {
  slug: string;
  title: string;
  latestValue: number | null;
  change7dPct: number | null;
  chainLabel: string;
}

function pickUsage(network: NetworkSummary): UsagePick | null {
  const preferred = ['active-addresses', 'weekly-transactions', 'transactions', 'daily-transactions'];
  const byTitle = [...network.metrics].sort((a, b) => {
    const ai = preferred.findIndex((slug) => a.title.toLowerCase().includes(slug.split('-')[0]!));
    const bi = preferred.findIndex((slug) => b.title.toLowerCase().includes(slug.split('-')[0]!));
    return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
  });
  const metric = byTitle.find((row) => row.change7dPct !== null && /address|transaction/i.test(row.title));
  if (!metric) return null;
  return {
    slug: metric.title.toLowerCase().replace(/\s+/g, '-'),
    title: metric.title,
    latestValue: metric.latestValue,
    change7dPct: metric.change7dPct,
    chainLabel: (network.chain ?? 'the chain').toUpperCase(),
  };
}

function aggregateStablecoin(summary: StablecoinSummary | undefined): {
  supplyChange7d: number | null;
  totalSupply: number | null;
} | null {
  if (!summary || summary.rows.length === 0) return null;
  const usdc = summary.rows.filter((row) => (row.token ?? '').toUpperCase() === 'USDC');
  if (usdc.length === 0) return null;
  const changes = usdc.map((row) => row.change7d).filter((value): value is number => value !== null);
  const supplies = usdc.map((row) => row.totalSupply).filter((value): value is number => value !== null);
  return {
    supplyChange7d: changes.length > 0 ? changes.reduce((a, b) => a + b, 0) : null,
    totalSupply: supplies.length > 0 ? supplies.reduce((a, b) => a + b, 0) : null,
  };
}

function upcomingHighImportance(summary: EventRiskSummary | undefined, withinDays: number) {
  if (!summary) return [];
  const now = Date.now();
  const horizon = now + withinDays * 86_400_000;
  return summary.events.filter((event) => {
    if ((event.importance ?? 0) < 2) return false;
    if (!event.date) return false;
    const at = Date.parse(`${event.date}T${event.time ?? '00:00'}:00Z`);
    return Number.isFinite(at) && at >= now - 86_400_000 && at <= horizon;
  });
}

function describeRegime(
  input: SignalInput,
  btc: CoinMove | undefined,
  usdc: { supplyChange7d: number | null } | null,
): Regime {
  const missing: string[] = [];
  if (!input.brief) missing.push('brief');
  if (!input.stablecoins) missing.push('stablecoins');
  if (!input.network) missing.push('network');
  if (!input.macro) missing.push('macro');
  if (!input.eventRisk) missing.push('eventRisk');

  const price7d = btc?.change7d ?? null;
  const supply = usdc?.supplyChange7d ?? null;

  let label = 'unclassified';
  let reason = 'Not enough data bought this run to name a regime.';

  if (price7d !== null) {
    if (price7d > thresholds.priceNoisePct && supply !== null && supply < 0) {
      label = 'fragile bid';
      reason = 'Price up, dollar base down: the move is rotation-funded rather than new money.';
    } else if (price7d > thresholds.priceNoisePct && (supply === null || supply >= 0)) {
      label = 'constructive';
      reason = 'Price up with a stable or growing dollar base.';
    } else if (price7d < -thresholds.priceNoisePct && supply !== null && supply > 0) {
      label = 'accumulation window';
      reason = 'Price down while stablecoin supply grows: dry powder building.';
    } else if (price7d < -thresholds.priceNoisePct) {
      label = 'distribution';
      reason = 'Price down without a growing dollar base.';
    } else {
      label = 'range';
      reason = 'Seven-day moves are inside the noise band on every coin measured.';
    }
  }

  return { label, reason, missing };
}

/** Compose the one-paragraph house view used at the top of the report. */
export function composeThesis(output: SignalOutput, spentUsd: number, remainingUsd: number): string {
  const top = output.signals.filter((signal) => signal.severity !== 'info').slice(0, 2);
  const regime = output.regime.label;
  const lines: string[] = [];
  lines.push(`Regime: ${regime}. ${output.regime.reason}`);
  if (top.length > 0) {
    for (const signal of top) {
      lines.push(`${signal.headline}. ${signal.detail.split('. ')[0]}.`);
    }
  } else {
    lines.push('No rule fired hard enough to call a divergence this run; the datasets agree with the price.');
  }
  lines.push(`Spent ${formatUsd(spentUsd)} of the session budget, ${formatUsd(remainingUsd)} left.`);
  return lines.join(' ');
}
