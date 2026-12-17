/**
 * The deterministic desk: plan → buy → read → write.
 *
 * This is the path that runs with no LLM key at all, and it is also the path the
 * agent uses for its data: both go through `DeskSession`, so the numbers in the
 * report are identical. The only thing the agent adds is prose.
 *
 * The plan is ordered by information value per dollar, not by catalog order:
 *   $0.01 market brief      → price, 48h flags (the spine of any read)
 *   $0.02 stablecoins       → is the dollar base growing?
 *   $0.03 bitcoin network   → is usage confirming price?
 *   $0.05 macro             → what regime are we in?
 *   $0.05 event risk        → what is scheduled to break it?
 *   $0.05 coin research     → optional deep dive
 */

import type { BiqClient } from '../x402/client';
import type { EndpointId } from '../biq/registry';
import { DeskSession, type ToolOutcome } from './session';
import { deriveSignals, type SignalOutput } from './signals';
import { MACRO_PANEL_SLUGS } from '../biq/summarize';
import { logger } from '../util/logger';
import { renderBriefing, type BriefingInput } from '../report/render';

export interface PlannedCall {
  id: EndpointId;
  params: Record<string, unknown>;
  title: string;
  /** Why this call is worth its price. */
  value: string;
  /** Filled in by `pricePlan`. */
  priceUsd?: number;
}

export const DEFAULT_PLAN: PlannedCall[] = [
  {
    id: 'brief',
    params: {},
    title: 'Market brief',
    value: 'Price, 24h/7d/30d moves, 48-hour flags — the spine of the read.',
  },
  {
    id: 'stablecoins',
    params: {},
    title: 'Stablecoin supply',
    value: 'Whether the dollar base behind the tape is growing or shrinking.',
  },
  {
    id: 'network',
    params: { chain: 'btc' },
    title: 'Bitcoin network activity',
    value: 'Whether on-chain usage confirms or contradicts the price move.',
  },
  {
    id: 'macro',
    params: {},
    title: 'US macro indicators',
    value: 'Inflation, employment and rates — the regime the trade sits in.',
  },
  {
    id: 'eventRisk',
    params: { days: 7, minImportance: 2 },
    title: 'Event risk (7 days)',
    value: 'What is scheduled that could break the read this week.',
  },
  {
    id: 'research',
    params: { coin: 'btc' },
    title: 'BTC research brief',
    value: 'The long-form thesis, for the deep dive.',
  },
];

export interface PlanPrice extends PlannedCall {
  priceUsd: number;
  affordable: boolean;
}

/** Quote every planned call without paying, so the plan shows exact prices. */
export async function pricePlan(
  session: DeskSession,
  plan: PlannedCall[] = DEFAULT_PLAN,
  budgetUsd?: number,
): Promise<PlanPrice[]> {
  const budget = Math.min(session.ledger.budgetUsd, budgetUsd ?? session.ledger.budgetUsd);
  const available = Math.max(0, budget - session.ledger.spentUsd);
  const priced: PlanPrice[] = [];
  let reserved = 0;
  for (const call of plan) {
    const priceUsd = await session.price(call.id, call.params);
    const affordable = priceUsd <= session.ledger.maxPerCallUsd && reserved + priceUsd <= available;
    priced.push({ ...call, priceUsd, affordable });
    if (affordable) reserved += priceUsd;
  }
  return priced;
}

export interface LocalBriefingResult {
  markdown: string;
  input: BriefingInput;
  outcomes: ToolOutcome[];
  signals: SignalOutput;
}

export interface RunLocalOptions {
  plan?: PlannedCall[];
  /** Stop buying once this many dollars are spent; defaults to the ledger budget. */
  budgetUsd?: number;
  verbose?: boolean;
}

/**
 * Run the deterministic desk end to end.
 * Free context is fetched first (it costs nothing), then the plan is executed
 * cheapest-first while the budget allows.
 */
export async function runLocalBriefing(
  client: BiqClient,
  options: RunLocalOptions = {},
): Promise<LocalBriefingResult> {
  const session = new DeskSession(client, { panelFilter: MACRO_PANEL_SLUGS, verbose: options.verbose });
  const plan = options.plan ?? DEFAULT_PLAN;

  // 1. Free recon ------------------------------------------------------------
  await safeStep('free macro dashboard', () => session.free('freeDashboard', { slug: 'macro-and-rates' }), options.verbose);
  await safeStep('free bitcoin sample', () => session.free('sample'), options.verbose);

  // 2. Price the plan (free) -------------------------------------------------
  const priced = await pricePlan(session, plan, options.budgetUsd);

  // A wallet is only needed for the paid part; say so once instead of six times.
  if (!client.config.privateKey) {
    logger.warn('No wallet configured: free data only. Set EVM_PRIVATE_KEY to buy the paid datasets.');
    return assemble(client, session, 'local', { title: priced[0]?.title ?? 'market brief', priceUsd: priced[0]?.priceUsd ?? 0.01, reason: 'no wallet configured' });
  }

  // 3. Buy while affordable --------------------------------------------------
  let nextCall: BriefingInput['nextCall'];
  const budgetCap = Math.min(session.ledger.budgetUsd, options.budgetUsd ?? session.ledger.budgetUsd);
  for (const call of priced) {
    const remaining = Math.min(session.remainingUsd, Math.max(0, budgetCap - session.ledger.spentUsd));
    if (call.priceUsd > remaining || call.priceUsd > session.ledger.maxPerCallUsd) {
      if (!nextCall) {
        nextCall = {
          title: call.title,
          priceUsd: call.priceUsd,
          reason:
            call.priceUsd > session.ledger.maxPerCallUsd
              ? `above the per-call cap of ${session.ledger.maxPerCallUsd.toFixed(2)}`
              : `only $${remaining.toFixed(2)} of the budget is left`,
        };
      }
      if (options.verbose) logger.warn(`skipping ${call.title} ($${call.priceUsd.toFixed(2)}) — budget/cap`);
      continue;
    }
    try {
      await session.buy(call.id, call.params);
    } catch (error) {
      // A single failed purchase must not kill the report; the renderer shows
      // the gap as a coverage signal instead.
      logger.warn(`${call.title} failed: ${(error as Error).message}`);
    }
  }

  return assemble(client, session, 'local', nextCall);
}

/** Build the briefing object (signals + markdown) from whatever a session collected. */
export function assemble(
  client: BiqClient,
  session: DeskSession,
  mode: 'local' | 'agent',
  nextCall?: BriefingInput['nextCall'],
  narrative?: string,
): LocalBriefingResult {
  const outcomes = session.outcomes;
  const citations = new Map(outcomes.map((outcome) => [outcome.endpoint as string, outcome.citation] as const));
  const signals = deriveSignals(
    {
      brief: pick(outcomes, 'brief'),
      macro: pick(outcomes, 'macro'),
      network: pick(outcomes, 'network'),
      stablecoins: pick(outcomes, 'stablecoins'),
      eventRisk: pick(outcomes, 'eventRisk'),
      freeDashboard: pick(outcomes, 'freeDashboard'),
      sample: pick(outcomes, 'sample'),
    },
    citations,
  );

  const ledger = session.ledger;
  const input: BriefingInput = {
    generatedAt: new Date().toISOString(),
    baseUrl: client.config.baseUrl,
    mode,
    outcomes,
    signals,
    ledger: {
      budgetUsd: ledger.budgetUsd,
      spentUsd: ledger.spentUsd,
      remainingUsd: ledger.remainingUsd,
      receipts: [...ledger.all],
    },
    narrative,
    nextCall,
  };

  if (!narrative) {
    // Local mode: the prose is written by the renderer from the same signals.
    input.narrative = undefined;
  }

  return { markdown: renderBriefing(input), input, outcomes, signals };
}

function pick<T>(outcomes: ToolOutcome[], endpoint: EndpointId): T | undefined {
  return outcomes.find((outcome) => outcome.endpoint === endpoint)?.summary as T | undefined;
}

async function safeStep(
  label: string,
  fn: () => Promise<unknown>,
  verbose: boolean | undefined,
): Promise<void> {
  try {
    await fn();
    if (verbose) logger.ok(label);
  } catch (error) {
    logger.warn(`${label} unavailable: ${(error as Error).message}`);
  }
}
