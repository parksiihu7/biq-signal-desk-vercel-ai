/**
 * Markdown briefing renderer.
 *
 * Everything numeric here comes from a `ToolOutcome` summary — the renderer has
 * no constants of its own and never estimates. If a dataset was not bought, the
 * section says so instead of guessing.
 */

import type { ToolOutcome } from '../desk/session';
import type { Signal, SignalOutput } from '../desk/signals';
import type { SpendReceipt } from '../x402/ledger';
import {
  type BriefSummary,
  type EventRiskSummary,
  type FreeDashboardSummary,
  type MacroSummary,
  type NetworkSummary,
  type SampleSummary,
  type StablecoinSummary,
} from '../biq/summarize';
import { formatCount, formatPct, formatUsd, formatUsdCompact } from '../util/money';

export interface BriefingInput {
  generatedAt: string;
  baseUrl: string;
  mode: 'local' | 'agent';
  outcomes: ToolOutcome[];
  signals: SignalOutput;
  ledger: {
    budgetUsd: number;
    spentUsd: number;
    remainingUsd: number;
    receipts: SpendReceipt[];
  };
  /** Model-written prose, when the agent path produced one. */
  narrative?: string;
  /** Cheapest call that was skipped because of the budget. */
  nextCall?: { title: string; priceUsd: number; reason: string };
}

export function renderBriefing(input: BriefingInput): string {
  const out: string[] = [];
  const { signals } = input;

  out.push('# Blockchain IQ Signal Desk');
  out.push('');
  out.push(
    `_${new Date(input.generatedAt).toUTCString()} · ${input.mode === 'agent' ? 'AI SDK tool-loop' : 'deterministic composer'} · ` +
      `source [blockchainiq.co](${input.baseUrl}/api/x402/v1)_`,
  );
  out.push('');
  out.push('> Market data and analysis, not investment advice. Every figure below carries the endpoint it came from.');
  out.push('');

  // Executive view -----------------------------------------------------------
  out.push('## The read');
  out.push('');
  out.push(`**Regime — ${signals.regime.label}.** ${signals.regime.reason}`);
  out.push('');
  if (input.narrative) {
    out.push(input.narrative.trim());
    out.push('');
  } else {
    const lines = signals.signals.filter((signal) => signal.severity !== 'info').slice(0, 3);
    const boughtPaid = input.outcomes.some((outcome) => !outcome.free);
    if (lines.length === 0 && !boughtPaid) {
      out.push(
        'Only free endpoints were used this run. No paid dataset was bought, so no cross-dataset rule could fire — ' +
          'this report is context, not a call.',
      );
    } else if (lines.length === 0) {
      const infoCount = signals.signals.filter((signal) => signal.severity === 'info' && signal.id !== 'coverage-gap').length;
      out.push(
        infoCount > 0
          ? `No divergence fired this run: the bought datasets agree with the price. ${infoCount} informational reading${infoCount > 1 ? 's are' : ' is'} below.`
          : 'No rule fired this run: the bought datasets agree with the price. That is a reading, not a hedge.',
      );
    } else {
      for (const signal of lines) {
        out.push(`- **${signal.headline}.** ${firstSentence(signal.detail)}`);
      }
    }
    out.push('');
  }

  // Tape ---------------------------------------------------------------------
  if (signals.tape.length > 0) {
    out.push('## Tape');
    out.push('');
    out.push('| | 24h | 7d | 30d | Rank |');
    out.push('|---|---:|---:|---:|---:|');
    for (const row of signals.tape) {
      out.push(
        `| **${row.symbol}** ${row.price === null ? '' : formatUsd(row.price)} | ${formatPct(row.change24h)} | ${formatPct(
          row.change7d,
        )} | ${formatPct(row.change30d)} | ${row.rank ?? '—'} |`,
      );
    }
    out.push('');
    out.push(`${cite(input, 'brief')} · BIQ Price, ${briefAsOf(input) ?? 'timestamp unavailable'}`);
    out.push('');
  }

  // Signals ------------------------------------------------------------------
  out.push('## Signals');
  out.push('');
  if (signals.signals.length === 0) {
    out.push('_Nothing to flag._');
    out.push('');
  }
  for (const signal of signals.signals) {
    out.push(renderSignal(signal));
    out.push('');
  }

  // Macro --------------------------------------------------------------------
  const macro = find<MacroSummary>(input, 'macro');
  const dashboard = find<FreeDashboardSummary>(input, 'freeDashboard');
  if (macro || dashboard) {
    out.push('## Macro backdrop');
    out.push('');
    if (macro) {
      const rows = macro.indicators
        .filter((row) => row.value !== null)
        .slice(0, 8)
        .map(
          (row) =>
            `| ${row.label} | ${row.value}${row.unit === '%' ? '%' : ` ${row.unit ?? ''}`} | ${
              row.delta === null ? '—' : row.delta > 0 ? `+${row.delta}` : `${row.delta}`
            } | ${row.asOf ?? '—'} |`,
        );
      if (rows.length > 0) {
        out.push('| Indicator | Latest | Change | As of |');
        out.push('|---|---:|---:|---|');
        out.push(...rows);
        out.push('');
        out.push(`${cite(input, 'macro')}`);
        out.push('');
      }
    }
    if (dashboard) {
      const attribution = dashboard.attribution ?? 'US government public data';
      out.push(`**Free dashboard — ${dashboard.title}** (${attribution.slice(0, 180)}${attribution.length > 180 ? '…' : ''})`);
      out.push('');
      const panels = dashboard.panels
        .filter((panel) => panel.latest.length > 0)
        .slice(0, 6)
        .map((panel) => {
          const values = panel.latest
            .slice(0, 3)
            .map((value) => `${value.label}: ${formatPoint(value.value, panel.unit)}`)
            .join(' · ');
          return `- **${panel.title}** — ${values}${panel.asOf ? ` (${panel.asOf.slice(0, 10)})` : ''}`;
        });
      out.push(...panels);
      out.push('');
      out.push(`${cite(input, 'freeDashboard')} — no payment required.`);
      out.push('');
    }
  }

  // Chain usage --------------------------------------------------------------
  const network = find<NetworkSummary>(input, 'network');
  if (network) {
    out.push(`## Chain usage — ${network.title ?? network.chain ?? 'network'}`);
    out.push('');
    out.push('| Metric | Latest | 7d |');
    out.push('|---|---:|---:|');
    for (const metric of network.metrics.slice(0, 8)) {
      out.push(`| ${metric.title} | ${formatCount(metric.latestValue)} | ${formatPct(metric.change7dPct)} |`);
    }
    out.push('');
    const reads = network.metrics.filter((metric) => metric.analystRead).slice(0, 2);
    for (const metric of reads) {
      out.push(`> **${metric.title}.** ${metric.analystRead}`);
      out.push('');
    }
    out.push(`${cite(input, 'network')}${network.refreshedAt ? ` · refreshed ${network.refreshedAt}` : ''}`);
    out.push('');
  }

  // Dollar plumbing ----------------------------------------------------------
  const stable = find<StablecoinSummary>(input, 'stablecoins');
  if (stable && stable.rows.length > 0) {
    out.push('## Dollar plumbing');
    out.push('');
    out.push('| Chain | Token | Supply | 1d | 7d | 30d |');
    out.push('|---|---|---:|---:|---:|---:|');
    for (const row of stable.rows) {
      out.push(
        `| ${row.chain ?? '—'} | ${row.token ?? '—'} | ${formatUsdCompact(row.totalSupply)} | ${formatUsdCompact(
          row.change1d,
          true,
        )} | ${formatUsdCompact(row.change7d, true)} | ${formatUsdCompact(row.change30d, true)} |`,
      );
    }
    out.push('');
    const issuance = stable.rows.find((row) => row.netIssuance7d);
    if (issuance?.netIssuance7d) {
      const parts = Object.entries(issuance.netIssuance7d)
        .map(([key, value]) => `${key} ${formatUsdCompact(value, true)}`)
        .join(' · ');
      out.push(`7-day net issuance (${issuance.chain ?? 'chain'}): ${parts}`);
      out.push('');
    }
    out.push(`${cite(input, 'stablecoins')}`);
    out.push('');
  }

  // Events -------------------------------------------------------------------
  const events = find<EventRiskSummary>(input, 'eventRisk');
  if (events) {
    out.push('## Event risk');
    out.push('');
    if (events.events.length === 0) {
      out.push(`_No scheduled events in the ${events.days ?? 'requested'} day window._`);
      out.push('');
    } else {
      out.push('| Date | Time (ET) | Event | Category | Importance |');
      out.push('|---|---|---|---|---:|');
      for (const event of events.events.slice(0, 12)) {
        out.push(
          `| ${event.date ?? '—'} | ${event.time ?? '—'} | ${event.title} | ${event.category ?? '—'} | ${
            event.importance === null ? '—' : '★'.repeat(event.importance)
          } |`,
        );
      }
      out.push('');
    }
    out.push(`${cite(input, 'eventRisk')}`);
    out.push('');
  }

  // Free sample, when nothing else on-chain was bought ------------------------
  const sample = find<SampleSummary>(input, 'sample');
  if (sample && !network) {
    out.push('## Bitcoin network (free sample)');
    out.push('');
    out.push(
      `${sample.asOf ?? 'latest day'}: ${formatCount(sample.transactions)} transactions, ` +
        `${formatCount(sample.activeAddresses)} active addresses, ${sample.feesBtc ?? 'n/a'} BTC in fees.`,
    );
    out.push('');
    out.push(`${cite(input, 'sample')} · no payment required`);
    out.push('');
  }

  // Provenance ---------------------------------------------------------------
  out.push('## What this run cost');
  out.push('');
  if (input.ledger.receipts.length === 0) {
    out.push('No payment was made: this run used free endpoints only.');
    out.push('');
  } else {
    out.push('| # | Endpoint | Paid | Settlement |');
    out.push('|---|---|---:|---|');
    for (const receipt of input.ledger.receipts) {
      out.push(
        `| ${receipt.id} | \`${receipt.endpoint}\` | ${formatUsd(receipt.amountUsd)} | ${
          receipt.success ? `\`${receipt.transaction}\`` : `failed: ${receipt.errorReason ?? 'unknown'}`
        } |`,
      );
    }
    out.push('');
    out.push(
      `Total **${formatUsd(input.ledger.spentUsd)}** of a ${formatUsd(input.ledger.budgetUsd)} budget · ` +
        `${formatUsd(input.ledger.remainingUsd)} unspent.`,
    );
    out.push('');
  }
  if (input.nextCall) {
    out.push(
      `_Next call the budget skipped: **${input.nextCall.title}** at ${formatUsd(input.nextCall.priceUsd)} — ${input.nextCall.reason}._`,
    );
    out.push('');
  }

  // Falsifiers ---------------------------------------------------------------
  const falsifiers = signals.signals.filter((signal) => signal.falsifier);
  if (falsifiers.length > 0) {
    out.push('## What would change this view');
    out.push('');
    for (const signal of falsifiers) {
      out.push(`- **${signal.headline}** — ${signal.falsifier}`);
    }
    out.push('');
  }

  // Method -------------------------------------------------------------------
  out.push('## Method');
  out.push('');
  out.push(
    '- Each paid call is a real x402 request: the desk reads the `PAYMENT-REQUIRED` header, checks it against its own ' +
      'spend caps, signs a USDC authorization, and retries with `PAYMENT-SIGNATURE`. The settlement hash in the table ' +
      'above is the on-chain receipt.',
  );
  out.push('- Rules pair two independent datasets and only fire when both are present; missing data is reported, never filled in.');
  out.push('- No figure in this report is model-generated. The narrative layer may only describe the numbers in these tables.');
  out.push('');
  out.push(`> ${input.baseUrl}/api/x402/v1 · Market data and analysis, not investment advice.`);
  out.push('');

  return out.join('\n');
}

function renderSignal(signal: Signal): string {
  const badge = signal.severity === 'critical' ? '🔴 critical' : signal.severity === 'watch' ? '🟠 watch' : '🔵 info';
  const lines: string[] = [];
  lines.push(`### ${badge} — ${signal.headline}`);
  lines.push('');
  lines.push(signal.detail);
  if (signal.evidence.length > 0) {
    lines.push('');
    for (const item of signal.evidence) {
      const link = item.url ? `([source](${item.url}))` : '';
      lines.push(`- \`${item.endpoint}.${item.field}\` = **${item.value}** ${link}`.trimEnd());
    }
  }
  lines.push('');
  lines.push(`_Confidence: ${signal.confidence}._`);
  return lines.join('\n');
}

function find<T>(input: BriefingInput, endpoint: ToolOutcome['endpoint']): T | undefined {
  const outcome = input.outcomes.find((item) => item.endpoint === endpoint);
  return outcome?.summary as T | undefined;
}

function cite(input: BriefingInput, endpoint: ToolOutcome['endpoint']): string {
  const outcome = input.outcomes.find((item) => item.endpoint === endpoint);
  if (!outcome) return `_${endpoint}: not bought_`;
  const price = outcome.free ? 'free' : formatUsd(outcome.priceUsd);
  return `Source: [${outcome.endpoint}](${outcome.citation.url}) · ${price} · fetched ${outcome.citation.fetchedAt.slice(0, 19)}Z`;
}

function briefAsOf(input: BriefingInput): string | null {
  const brief = find<BriefSummary>(input, 'brief');
  return brief?.asOf ?? null;
}

function firstSentence(text: string): string {
  const match = text.match(/^(.+?[.!?])(\s|$)/);
  return (match?.[1] ?? text).trim();
}

function formatPoint(value: number, unit: string | null): string {
  if (unit === 'percent') return `${value}%`;
  if (unit === 'usd') return Math.abs(value) >= 1_000_000 ? `$${formatCount(value)}` : formatUsd(value);
  return formatCount(value);
}
