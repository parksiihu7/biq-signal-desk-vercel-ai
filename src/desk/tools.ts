/**
 * Vercel AI SDK tools.
 *
 * Each tool is a thin, priced wrapper around one Blockchain IQ endpoint. The
 * description tells the model what the call costs and what it buys, so the model
 * can plan under a budget instead of blindly calling everything: the cheapest
 * call that closes the biggest gap in the story wins.
 *
 * Tool results are the same compact summaries the deterministic renderer uses,
 * so a model that hallucinates a number is contradicted by the data it was given.
 */

import { tool } from 'ai';
import { z } from 'zod';
import { KNOWN_NETWORK_CHAINS } from '../biq/registry';
import type { DeskSession, ToolOutcome } from '../desk/session';
import { formatUsd } from '../util/money';

export interface ToolResult {
  endpoint: string;
  title: string;
  priceUsd: number;
  /** True when this endpoint was already paid for earlier in the session. */
  reused: boolean;
  budgetLeftUsd: number;
  citation: { url: string; asOf: string | null; fetchedAt: string };
  data: unknown;
}

function toResult(session: DeskSession, outcome: ToolOutcome): ToolResult {
  return {
    endpoint: outcome.endpoint,
    title: outcome.title,
    priceUsd: outcome.priceUsd,
    reused: outcome.reused,
    budgetLeftUsd: Number(session.remainingUsd.toFixed(6)),
    citation: {
      url: outcome.citation.url,
      asOf: outcome.citation.asOf,
      fetchedAt: outcome.citation.fetchedAt,
    },
    data: outcome.summary,
  };
}

/**
 * Build the tool set bound to one session.
 * The same session is passed to the model and to the renderer afterwards.
 */
export function createDeskTools(session: DeskSession) {
  return {
    get_market_brief: tool({
      description:
        'BTC, ETH, SOL and XRP prices with 24h/7d/30d moves and market-cap rank, scheduled events in the next 48h and short risk flags. Costs $0.01 — the cheapest and most load-bearing dataset; buy it first.',
      inputSchema: z.object({}),
      execute: async () => toResult(session, await session.buy('brief')),
    }),

    get_stablecoin_supply: tool({
      description:
        'USDC/EURC supply per chain with 1d/7d/30d change, net issuance by minter class and Circle control events. Costs $0.02. Buy it to test whether a price move is funded by new dollars or by rotation.',
      inputSchema: z.object({}),
      execute: async () => toResult(session, await session.buy('stablecoins')),
    }),

    get_chain_activity: tool({
      description:
        'On-chain metrics for one chain (active addresses, transactions, fees) with 7-day change and the analyst read. Costs $0.03. Use it to check whether usage confirms the price.',
      inputSchema: z.object({
        chain: z
          .string()
          .describe(`Chain symbol or dashboard slug, e.g. ${KNOWN_NETWORK_CHAINS.slice(0, 4).join(', ')} or bitcoin-network.`),
      }),
      execute: async ({ chain }) => toResult(session, await session.buy('network', { chain })),
    }),

    get_macro_indicators: tool({
      description:
        'US inflation, employment, growth and rate indicators plus WTI, gold and silver, with the prior reading for each. Costs $0.05. Buy it when the read needs a regime rather than a price.',
      inputSchema: z.object({}),
      execute: async () => toResult(session, await session.buy('macro')),
    }),

    get_event_risk: tool({
      description:
        'Scheduled macro and crypto events over the next 1-90 days, filtered by importance (1 everything, 3 high only). Costs $0.05. Buy it before saying anything about timing.',
      inputSchema: z.object({
        days: z.number().int().min(1).max(90).default(7).describe('Look-ahead window in days.'),
        minImportance: z
          .union([z.literal(1), z.literal(2), z.literal(3)])
          .default(2)
          .describe('Minimum importance: 1 everything, 2 medium and up, 3 high only.'),
      }),
      execute: async ({ days, minImportance }) => toResult(session, await session.buy('eventRisk', { days, minImportance })),
    }),

    get_free_macro_dashboard: tool({
      description:
        'Free (no payment): the Fed policy corridor, Treasury curve and spreads, inflation, jobs, federal debt and the Fed balance sheet, with an analyst read per panel. Cheap context — use it before buying the $0.05 macro set.',
      inputSchema: z.object({
        slug: z
          .enum(['macro-and-rates', 'sanctions-and-freezes', 'stablecoin-peg-and-rlusd'])
          .default('macro-and-rates')
          .describe('Which free dashboard.'),
      }),
      execute: async ({ slug }) => toResult(session, await session.free('freeDashboard', { slug })),
    }),

    get_coin_research: tool({
      description:
        'The long-form research brief for one coin (btc, eth, xrp, sol or a CoinGecko id) as markdown plus structured blocks. Costs $0.05. Only buy it when the user asked "why", not "what".',
      inputSchema: z.object({
        coin: z.string().describe('Slug such as btc, eth, xrp, sol, or a CoinGecko id such as bitcoin.'),
      }),
      execute: async ({ coin }) => toResult(session, await session.buy('research', { coin })),
    }),

    check_budget: tool({
      description:
        'Free: how much of the session budget is left, what has been bought and what each remaining call would cost. Check this before starting an expensive chain of calls.',
      inputSchema: z.object({}),
      execute: async () => ({
        budgetUsd: session.ledger.budgetUsd,
        spentUsd: Number(session.ledger.spentUsd.toFixed(6)),
        remainingUsd: Number(session.remainingUsd.toFixed(6)),
        maxPerCallUsd: session.ledger.maxPerCallUsd,
        bought: session.outcomes.map((outcome) => ({
          endpoint: outcome.endpoint,
          priceUsd: outcome.priceUsd,
          title: outcome.title,
        })),
        note: `Prices are fixed in USD and settled in USDC; the per-call cap is ${formatUsd(session.ledger.maxPerCallUsd)}.`,
      }),
    }),
  };
}

export type DeskTools = ReturnType<typeof createDeskTools>;
