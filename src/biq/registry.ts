/**
 * Endpoint registry.
 *
 * Every call the desk makes goes through one of these specs, so parameters are
 * validated *before* the paywall. That matters: Blockchain IQ answers 402
 * before it validates parameters, so an unvalidated `?days=500` would be paid
 * for and then rejected. Anything we can check locally, we check locally.
 */

import { z } from 'zod';
import { ValidationError } from '../x402/errors';

export type EndpointId =
  | 'catalog'
  | 'sample'
  | 'freeDashboards'
  | 'freeDashboard'
  | 'brief'
  | 'macro'
  | 'eventRisk'
  | 'network'
  | 'networks'
  | 'indices'
  | 'calendar'
  | 'stablecoins'
  | 'stablecoinHistory'
  | 'marketCap'
  | 'research'
  | 'researchIndex'
  | 'dashboardPanel'
  | 'oracleKeys';

export interface EndpointSpec<P = Record<string, never>> {
  id: EndpointId;
  /** Path on blockchainiq.co, with template placeholders. */
  path: string;
  title: string;
  /** One sentence the LLM and the CLI both use. */
  description: string;
  /** Catalog price class, informational (the live quote is authoritative). */
  listPriceUsd: number;
  free: boolean;
  schema: z.ZodType<P>;
  build: (params: P) => string;
}

/** Dashboards given away for free, per /free/dashboards. */
export const FREE_DASHBOARD_SLUGS = ['macro-and-rates', 'sanctions-and-freezes', 'stablecoin-peg-and-rlusd'] as const;

/** Chain identifiers the network endpoint documents ("btc", "eth", …) plus slug forms. */
export const KNOWN_NETWORK_CHAINS = ['btc', 'eth', 'sol', 'xrp', 'ada', 'doge', 'ltc', 'xmr'] as const;

const enc = encodeURIComponent;

const none = z.object({}).strict() as unknown as z.ZodType<Record<string, never>>;

export type AnyEndpointSpec = EndpointSpec<any>;

export const ENDPOINTS: Record<EndpointId, AnyEndpointSpec> = {
  catalog: {
    id: 'catalog',
    path: '/api/x402/v1',
    title: 'Catalog',
    description: 'The resource list: every endpoint, its price class, parameters and an example response.',
    listPriceUsd: 0,
    free: true,
    schema: none,
    build: () => '/api/x402/v1',
  },
  sample: {
    id: 'sample',
    path: '/api/x402/v1/sample',
    title: 'Free sample',
    description: "Bitcoin's latest UTC day: transactions, active addresses and fees in BTC.",
    listPriceUsd: 0,
    free: true,
    schema: none,
    build: () => '/api/x402/v1/sample',
  },
  freeDashboards: {
    id: 'freeDashboards',
    path: '/api/x402/v1/free/dashboards',
    title: 'Free dashboards',
    description: 'The dashboards Blockchain IQ gives away, with their slugs.',
    listPriceUsd: 0,
    free: true,
    schema: none,
    build: () => '/api/x402/v1/free/dashboards',
  },
  freeDashboard: {
    id: 'freeDashboard',
    path: '/api/x402/v1/free/dashboards/{slug}',
    title: 'Free dashboard',
    description: 'Every panel of one free dashboard, with the analyst read for each chart.',
    listPriceUsd: 0,
    free: true,
    schema: z.object({ slug: z.enum(FREE_DASHBOARD_SLUGS) }),
    build: ({ slug }) => `/api/x402/v1/free/dashboards/${enc(slug)}`,
  },
  brief: {
    id: 'brief',
    path: '/api/x402/v1/brief',
    title: 'Market brief',
    description:
      'BTC, ETH, SOL and XRP on BIQ Price with 24h/7d/30d moves and rank, scheduled events in the next 48h, and short risk flags.',
    listPriceUsd: 0.01,
    free: false,
    schema: none,
    build: () => '/api/x402/v1/brief',
  },
  macro: {
    id: 'macro',
    path: '/api/x402/v1/macro',
    title: 'US macro indicators',
    description: 'Growth, inflation, employment and rate indicators from FRED plus WTI, gold and silver.',
    listPriceUsd: 0.05,
    free: false,
    schema: none,
    build: () => '/api/x402/v1/macro',
  },
  eventRisk: {
    id: 'eventRisk',
    path: '/api/x402/v1/event-risk',
    title: 'Event risk',
    description: 'Scheduled macro and crypto events for the next N days, filtered by importance.',
    listPriceUsd: 0.05,
    free: false,
    schema: z.object({
      days: z.number().int().min(1).max(90).default(7),
      minImportance: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(1),
    }),
    build: ({ days, minImportance }) => `/api/x402/v1/event-risk?days=${days}&minImportance=${minImportance}`,
  },
  network: {
    id: 'network',
    path: '/api/x402/v1/network/{chain}',
    title: 'Network activity',
    description: 'Metrics, rankings and analyst reads for one chain dashboard (btc, eth, sol, xrp, …).',
    listPriceUsd: 0.03,
    free: false,
    schema: z.object({
      chain: z
        .string()
        .min(2)
        .max(40)
        .regex(/^[a-z0-9][a-z0-9-]*$/, 'chain must be a lowercase symbol (btc) or dashboard slug (bitcoin-network)'),
    }),
    build: ({ chain }) => `/api/x402/v1/network/${enc(chain)}`,
  },
  networks: {
    id: 'networks',
    path: '/api/x402/v1/networks',
    title: 'All networks',
    description: 'Every network object in one call.',
    listPriceUsd: 0.1,
    free: false,
    schema: none,
    build: () => '/api/x402/v1/networks',
  },
  indices: {
    id: 'indices',
    path: '/api/x402/v1/indices',
    title: 'Indices list',
    description: 'The Blockchain IQ index definitions and how many coins each holds.',
    listPriceUsd: 0.03,
    free: false,
    schema: none,
    build: () => '/api/x402/v1/indices',
  },
  calendar: {
    id: 'calendar',
    path: '/api/x402/v1/calendar',
    title: 'Economic and crypto calendar',
    description: 'The full scheduled-event calendar with importance, firm and source links.',
    listPriceUsd: 0.03,
    free: false,
    schema: none,
    build: () => '/api/x402/v1/calendar',
  },
  stablecoins: {
    id: 'stablecoins',
    path: '/api/x402/v1/stablecoins',
    title: 'Stablecoin snapshot',
    description: 'Circle USDC/EURC supply, 1d/7d/30d change, net issuance by minter class, controls and blacklist counts.',
    listPriceUsd: 0.02,
    free: false,
    schema: none,
    build: () => '/api/x402/v1/stablecoins',
  },
  stablecoinHistory: {
    id: 'stablecoinHistory',
    path: '/api/x402/v1/stablecoins/history',
    title: 'Stablecoin history',
    description: 'Daily supply, mints, burns and control events for one token on one chain.',
    listPriceUsd: 0.02,
    free: false,
    schema: z.object({
      chain: z.enum(['ethereum', 'base', 'arbitrum']).default('ethereum'),
      token: z.enum(['USDC', 'EURC']).default('USDC'),
      days: z.number().int().min(1).max(365).default(30),
    }),
    build: ({ chain, token, days }) => `/api/x402/v1/stablecoins/history?chain=${chain}&token=${token}&days=${days}`,
  },
  marketCap: {
    id: 'marketCap',
    path: '/api/x402/v1/market-cap',
    title: 'BIQ Market Cap',
    description: 'Market caps by coin with the method and reference used for each figure.',
    listPriceUsd: 0.02,
    free: false,
    schema: none,
    build: () => '/api/x402/v1/market-cap',
  },
  research: {
    id: 'research',
    path: '/api/x402/v1/research/{coin}',
    title: 'Coin research brief',
    description: 'The written research piece for one coin, as markdown plus structured blocks.',
    listPriceUsd: 0.05,
    free: false,
    schema: z.object({
      coin: z
        .string()
        .min(2)
        .max(40)
        .regex(/^[a-z0-9][a-z0-9-]*$/, 'coin must be a slug (btc, eth, xrp) or a CoinGecko id (bitcoin)'),
    }),
    build: ({ coin }) => `/api/x402/v1/research/${enc(coin)}`,
  },
  researchIndex: {
    id: 'researchIndex',
    path: '/api/x402/v1/research',
    title: 'Coin Research index',
    description: 'Which coins have a research brief.',
    listPriceUsd: 0,
    free: true,
    schema: none,
    build: () => '/api/x402/v1/research',
  },
  dashboardPanel: {
    id: 'dashboardPanel',
    path: '/api/x402/v1/dashboards/{slug}/{panel}',
    title: 'Analytics chart',
    description: 'One chart from one dashboard, with its analyst read.',
    listPriceUsd: 0.03,
    free: false,
    schema: z.object({
      slug: z.string().min(2).max(60).regex(/^[a-z0-9][a-z0-9-]*$/),
      panel: z.string().min(2).max(60).regex(/^[a-z0-9][a-z0-9-]*$/),
    }),
    build: ({ slug, panel }) => `/api/x402/v1/dashboards/${enc(slug)}/${enc(panel)}`,
  },
  oracleKeys: {
    id: 'oracleKeys',
    path: '/api/x402/v1/oracle/keys',
    title: 'BIQ Signed Oracle keys',
    description: 'The public keys used to verify BIQ Signed Oracle prices.',
    listPriceUsd: 0,
    free: true,
    schema: none,
    build: () => '/api/x402/v1/oracle/keys',
  },
};

/** Validate params for an endpoint and build its path. Returns the path only. */
export function buildPath(spec: AnyEndpointSpec, params: unknown): string {
  const parsed = spec.schema.safeParse(params ?? {});
  if (!parsed.success) {
    throw new ValidationError(
      `Invalid parameters for ${spec.id}: ${parsed.error.issues
        .map((issue) => `${issue.path.join('.') || '<root>'} ${issue.message}`)
        .join('; ')}`,
    );
  }
  return spec.build(parsed.data);
}

export function getSpec(id: EndpointId): AnyEndpointSpec {
  const spec = ENDPOINTS[id];
  if (!spec) throw new ValidationError(`Unknown endpoint id: ${id}`);
  return spec;
}
