/**
 * Payload → compact, typed summary.
 *
 * The desk never renders raw API JSON. It reduces each payload to the fields it
 * will quote, keeps the unit and the source timestamp with every number, and
 * uses the *same* summary for the LLM tools and for the deterministic renderer.
 * That is what keeps the written briefing from inventing figures: the model gets
 * exactly the numbers that end up in the report.
 */

import { asArray, asRecord, bool, num, str, truncate } from '../util/json';
import type { EndpointId } from './registry';

export interface CoinMove {
  symbol: string;
  price: number | null;
  change24h: number | null;
  change7d: number | null;
  change30d: number | null;
  rank: number | null;
}

export interface CalendarEvent {
  date: string | null;
  time: string | null;
  title: string;
  category: string | null;
  importance: number | null;
}

export interface BriefSummary {
  kind: 'brief';
  asOf: string | null;
  coins: CoinMove[];
  events: CalendarEvent[];
  flags: string[];
}

export interface MacroIndicator {
  label: string;
  category: string | null;
  value: number | null;
  unit: string | null;
  asOf: string | null;
  priorValue: number | null;
  delta: number | null;
}

export interface MacroSummary {
  kind: 'macro';
  indicators: MacroIndicator[];
}

export interface NetworkMetric {
  title: string;
  unit: string | null;
  latestValue: number | null;
  latestAt: string | null;
  priorValue: number | null;
  change7dPct: number | null;
  analystRead: string | null;
}

export interface NetworkSummary {
  kind: 'network';
  chain: string | null;
  title: string | null;
  metrics: NetworkMetric[];
  refreshedAt: string | null;
}

export interface StablecoinRow {
  chain: string | null;
  token: string | null;
  totalSupply: number | null;
  change1d: number | null;
  change7d: number | null;
  change30d: number | null;
  netIssuance7d: Record<string, number> | null;
  blacklistAdds30d: number | null;
  lastControlEvent: string | null;
  asOfDay: string | null;
}

export interface StablecoinSummary {
  kind: 'stablecoins';
  rows: StablecoinRow[];
}

export interface EventRiskSummary {
  kind: 'eventRisk';
  from: string | null;
  days: number | null;
  highImportance: number | null;
  events: CalendarEvent[];
}

export interface IndicesSummary {
  kind: 'indices';
  indices: { slug: string; name: string; coinCount: number | null }[];
}

export interface DashboardPanel {
  slug: string;
  title: string;
  subtitle: string | null;
  kind: string | null;
  unit: string | null;
  asOf: string | null;
  latest: { label: string; value: number }[];
  analystRead: string | null;
}

export interface FreeDashboardSummary {
  kind: 'freeDashboard';
  slug: string;
  title: string;
  attribution: string | null;
  panels: DashboardPanel[];
}

export interface SampleSummary {
  kind: 'sample';
  chain: string | null;
  asOf: string | null;
  transactions: number | null;
  activeAddresses: number | null;
  feesBtc: number | null;
  refreshedAt: string | null;
}

export interface ResearchSummary {
  kind: 'research';
  slug: string | null;
  title: string | null;
  publishedAt: string | null;
  figuresAsOf: string | null;
  lede: string | null;
  excerpt: string;
  footnoteCount: number;
}

export interface CatalogSummary {
  kind: 'catalog';
  resources: { id: string; path: string; price: string; title: string }[];
}

export interface PanelSummary {
  kind: 'panel';
  dashboard: string | null;
  panel: DashboardPanel;
}

export interface OracleKeysSummary {
  kind: 'oracleKeys';
  scheme: string | null;
  network: string | null;
  verifier: string | null;
  signer: string | null;
}

export type BiqSummary =
  | BriefSummary
  | MacroSummary
  | NetworkSummary
  | StablecoinSummary
  | EventRiskSummary
  | IndicesSummary
  | FreeDashboardSummary
  | SampleSummary
  | ResearchSummary
  | CatalogSummary
  | PanelSummary
  | OracleKeysSummary;

/** Free dashboards are large; keep only the panels the desk actually reads. */
export const MACRO_PANEL_SLUGS = [
  'policy-rate-corridor',
  'treasury-yield-curve',
  'yield-curve-spreads',
  'inflation-yoy',
  'unemployment-rate',
  'federal-debt',
  'fed-operations',
  'fed-balance-sheet',
] as const;

export function summarize(endpointId: EndpointId, payload: unknown): BiqSummary {
  switch (endpointId) {
    case 'brief':
      return summarizeBrief(payload);
    case 'macro':
      return summarizeMacro(payload);
    case 'network':
      return summarizeNetwork(payload);
    case 'stablecoins':
      return summarizeStablecoins(payload);
    case 'eventRisk':
    case 'calendar':
      return summarizeEventRisk(payload);
    case 'indices':
      return summarizeIndices(payload);
    case 'freeDashboard':
      return summarizeFreeDashboard(payload);
    case 'sample':
      return summarizeSample(payload);
    case 'research':
      return summarizeResearch(payload);
    case 'catalog':
      return summarizeCatalog(payload);
    case 'dashboardPanel':
      return summarizePanel(payload);
    case 'oracleKeys':
      return summarizeOracleKeys(payload);
    case 'freeDashboards':
      return {
        kind: 'catalog',
        resources: asArray(asRecord(payload).data).map((entry) => {
          const row = asRecord(entry);
          return {
            id: str(row.slug) ?? '?',
            path: str(row.path) ?? str(row.slug) ?? '?',
            price: 'free',
            title: str(row.title) ?? '',
          };
        }),
      };
    default:
      // Endpoints without a dedicated summary (networks, market cap, history…)
      // still get a compact catalog-style entry so nothing is silently dropped.
      return {
        kind: 'catalog',
        resources: [{ id: endpointId, path: endpointId, price: 'paid', title: endpointId }],
      };
  }
}

function dataOf(payload: unknown): unknown {
  return asRecord(payload).data ?? payload;
}

function toEvent(value: unknown): CalendarEvent {
  const event = asRecord(value);
  return {
    date: str(event.date),
    time: str(event.time),
    title: str(event.title) ?? '(untitled event)',
    category: str(event.category),
    importance: num(event.importance),
  };
}

export function summarizeBrief(payload: unknown): BriefSummary {
  const root = asRecord(payload);
  const data = asRecord(root.data ?? payload);
  const coins = asArray(data.coins).map((entry): CoinMove => {
    const coin = asRecord(entry);
    return {
      symbol: (str(coin.symbol) ?? '').toUpperCase(),
      price: num(coin.price),
      change24h: num(coin.change24h),
      change7d: num(coin.change7d),
      change30d: num(coin.change30d),
      rank: num(coin.marketCapRank),
    };
  });
  return {
    kind: 'brief',
    asOf: str(data.asOf),
    coins,
    events: asArray(data.events).map(toEvent),
    flags: asArray(data.flags).map((flag) => String(flag)),
  };
}

export function summarizeMacro(payload: unknown): MacroSummary {
  const root = asRecord(payload);
  const rows = asArray(root.data);
  const indicators = rows.map((entry): MacroIndicator => {
    const row = asRecord(entry);
    const value = num(row.value);
    const prior = num(row.priorValue);
    return {
      label: str(row.label) ?? str(row.seriesId) ?? 'indicator',
      category: str(row.category),
      value,
      unit: str(row.unit),
      asOf: str(row.asOf),
      priorValue: prior,
      delta: value !== null && prior !== null ? Number((value - prior).toFixed(4)) : null,
    };
  });
  return { kind: 'macro', indicators };
}

export function summarizeNetwork(payload: unknown): NetworkSummary {
  const root = asRecord(payload);
  const data = asRecord(root.data ?? payload);
  const reads = asRecord(data.analystReads);
  const metrics = asArray(data.metrics).map((entry): NetworkMetric => {
    const metric = asRecord(entry);
    const latest = asRecord(metric.latest);
    const prior = asRecord(metric.prior);
    const slug = str(metric.panelSlug);
    return {
      title: str(metric.title) ?? slug ?? 'metric',
      unit: str(metric.unit),
      latestValue: num(latest.v),
      latestAt: str(latest.t),
      priorValue: num(prior.v),
      change7dPct: num(metric.change7dPct),
      analystRead: slug ? (str(reads[slug]) ?? null) : null,
    };
  });
  return {
    kind: 'network',
    chain: str(data.chain),
    title: str(data.title),
    metrics,
    refreshedAt: str(data.refreshedAt),
  };
}

export function summarizeStablecoins(payload: unknown): StablecoinSummary {
  const rows = asArray(asRecord(payload).data).map((entry): StablecoinRow => {
    const row = asRecord(entry);
    const change = asRecord(row.supplyChange);
    const issuance = asRecord(row.netIssuance7d);
    const netIssuance: Record<string, number> = {};
    for (const [key, value] of Object.entries(issuance)) {
      const parsed = num(value);
      if (parsed !== null) netIssuance[key] = parsed;
    }
    const control = asRecord(row.lastControlEvent);
    return {
      chain: str(row.chain),
      token: str(row.token),
      totalSupply: num(row.totalSupply),
      change1d: num(change.d1),
      change7d: num(change.d7),
      change30d: num(change.d30),
      netIssuance7d: Object.keys(netIssuance).length > 0 ? netIssuance : null,
      blacklistAdds30d: num(asRecord(row.blacklist).adds30d),
      lastControlEvent: str(control.type),
      asOfDay: str(row.asOfDay),
    };
  });
  return { kind: 'stablecoins', rows };
}

export function summarizeEventRisk(payload: unknown): EventRiskSummary {
  const data = asRecord(asRecord(payload).data ?? payload);
  const events = asArray(data.events).map(toEvent).filter((event) => event.title !== '(untitled event)' || event.date);
  return {
    kind: 'eventRisk',
    from: str(data.from),
    days: num(data.days),
    highImportance: num(data.highImportance),
    events: events.sort((a, b) => `${a.date ?? ''}${a.time ?? ''}`.localeCompare(`${b.date ?? ''}${b.time ?? ''}`)),
  };
}

export function summarizeIndices(payload: unknown): IndicesSummary {
  const indices = asArray(asRecord(payload).data).map((entry) => {
    const row = asRecord(entry);
    return {
      slug: str(row.slug) ?? str(row.id) ?? 'index',
      name: str(row.name) ?? str(row.slug) ?? 'index',
      coinCount: num(row.coinCount),
    };
  });
  return { kind: 'indices', indices };
}

export function summarizeFreeDashboard(payload: unknown, panelSlugs?: readonly string[]): FreeDashboardSummary {
  const data = asRecord(asRecord(payload).data ?? payload);
  const dashboard = asRecord(data.dashboard);
  const keep = panelSlugs ? new Set(panelSlugs) : null;
  const panels = asArray(data.panels)
    .map((entry) => summarizePanelValue(entry))
    .filter((panel): panel is DashboardPanel => panel !== null)
    .filter((panel) => (keep ? keep.has(panel.slug) : true));
  return {
    kind: 'freeDashboard',
    slug: str(dashboard.slug) ?? 'unknown',
    title: str(dashboard.title) ?? 'Free dashboard',
    attribution: str(dashboard.attribution),
    panels,
  };
}

export function summarizePanel(payload: unknown): PanelSummary {
  const data = asRecord(asRecord(payload).data ?? payload);
  const dashboard = asRecord(data.dashboard);
  const panel = summarizePanelValue(data.panel);
  return {
    kind: 'panel',
    dashboard: str(dashboard.title) ?? str(dashboard.slug),
    panel: panel ?? {
      slug: 'unknown',
      title: 'panel',
      subtitle: null,
      kind: null,
      unit: null,
      asOf: null,
      latest: [],
      analystRead: null,
    },
  };
}

function summarizePanelValue(value: unknown): DashboardPanel | null {
  const panel = asRecord(value);
  const slug = str(panel.panelSlug);
  if (!slug) return null;
  const data = asRecord(panel.data);
  const unit = str(data.unit);
  const latest: { label: string; value: number }[] = [];

  const series = asArray(data.series);
  for (const entry of series) {
    const line = asRecord(entry);
    const points = asArray(line.points);
    const last = asRecord(points[points.length - 1]);
    const v = num(last.v);
    if (v !== null) latest.push({ label: str(line.name) ?? 'value', value: v });
  }

  const bars = asArray(data.bars);
  for (const entry of bars) {
    const bar = asRecord(entry);
    const v = num(bar.value);
    if (v !== null) latest.push({ label: str(bar.label) ?? 'value', value: v });
  }

  return {
    slug,
    title: str(panel.title) ?? slug,
    subtitle: str(panel.subtitle),
    kind: str(panel.kind),
    unit,
    asOf: str(data.asOf) ?? str(panel.refreshedAt),
    latest: latest.slice(0, 8),
    analystRead: str(panel.analyst_read),
  };
}

export function summarizeSample(payload: unknown): SampleSummary {
  const data = asRecord(asRecord(payload).data ?? payload);
  return {
    kind: 'sample',
    chain: str(data.chain),
    asOf: str(data.asOf),
    transactions: num(asRecord(data.transactions).value),
    activeAddresses: num(asRecord(data.activeAddresses).value),
    feesBtc: num(asRecord(data.fees).value),
    refreshedAt: str(data.refreshedAt),
  };
}

export function summarizeResearch(payload: unknown): ResearchSummary {
  const data = asRecord(asRecord(payload).data ?? payload);
  const markdown = str(data.markdown) ?? '';
  return {
    kind: 'research',
    slug: str(data.slug),
    title: str(data.title),
    publishedAt: str(data.publishedAt),
    figuresAsOf: str(data.figuresAsOf),
    lede: str(data.lede),
    excerpt: truncate(markdown.replace(/\s+/g, ' ').trim(), 1_600),
    footnoteCount: asArray(data.footnotes).length,
  };
}

export function summarizeCatalog(payload: unknown): CatalogSummary {
  const resources = asArray(asRecord(payload).data).map((entry) => {
    const row = asRecord(entry);
    return {
      id: str(row.id) ?? '?',
      path: str(row.path) ?? '?',
      price: str(row.price) ?? '?',
      title: str(row.title) ?? '',
    };
  });
  return { kind: 'catalog', resources };
}

export function summarizeOracleKeys(payload: unknown): OracleKeysSummary {
  const data = asRecord(asRecord(payload).data ?? payload);
  return {
    kind: 'oracleKeys',
    scheme: str(data.scheme),
    network: str(data.network),
    verifier: str(data.verifier),
    signer: str(asRecord(data.ecdsa).signer),
  };
}

/** Guard used by tests: are all numbers in the rendered text present in the summary? */
export function numbersIn(value: unknown, out = new Set<string>()): Set<string> {
  if (typeof value === 'number') {
    out.add(String(value));
    out.add(value.toFixed(2));
    out.add(value.toFixed(4));
  } else if (Array.isArray(value)) {
    for (const item of value) numbersIn(item, out);
  } else if (value && typeof value === 'object') {
    for (const item of Object.values(value)) numbersIn(item, out);
  }
  void bool;
  return out;
}
