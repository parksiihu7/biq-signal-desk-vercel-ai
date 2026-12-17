#!/usr/bin/env node
/**
 * Blockchain IQ Signal Desk — command line entry point.
 *
 *   biq doctor                      environment + reachability check (free)
 *   biq catalog [--search x]        the x402 resource list (free)
 *   biq free                        free dashboards + BTC sample digest (free)
 *   biq quote <path>                read the 402 terms without paying (free)
 *   biq plan [--budget 0.20]        what the desk would buy, at what price (free)
 *   biq brief [--yes] [--local]     run the desk and write a briefing
 *   biq call <path> [--yes]         one paid call, with the settlement receipt
 *
 * Anything that spends money needs an explicit --yes. Without it the command
 * quotes the call, prints what it would cost, and exits with code 2.
 */

import { parseArgs } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loadConfig, requireWallet, type DeskConfig } from './config';
import { BiqClient } from './x402/client';
import { describeError, DeskError } from './x402/errors';
import { describeQuote } from './x402/payment-required';
import { SpendLedger } from './x402/ledger';
import { DeskSession } from './desk/session';
import { DEFAULT_PLAN, pricePlan, runLocalBriefing } from './desk/composer';
import { runAgentBriefing } from './desk/agent';
import { summarize } from './biq/summarize';
import { color, logger } from './util/logger';
import { formatCount, formatPct, formatUsd } from './util/money';
import { jsonPreview } from './util/json';

const EXIT_OK = 0;
const EXIT_ERROR = 1;
const EXIT_NEEDS_CONSENT = 2;

interface Flags {
  yes: boolean;
  json: boolean;
  verbose: boolean;
  local: boolean;
  agent: boolean;
  budget?: number;
  out?: string;
  question?: string;
  search?: string;
  model?: string;
  steps?: number;
  chain?: string;
}

export async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      yes: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      verbose: { type: 'boolean', default: false, short: 'v' },
      local: { type: 'boolean', default: false },
      agent: { type: 'boolean', default: false },
      budget: { type: 'string' },
      out: { type: 'string' },
      question: { type: 'string', short: 'q' },
      search: { type: 'string' },
      model: { type: 'string' },
      steps: { type: 'string' },
      chain: { type: 'string' },
      help: { type: 'boolean', default: false, short: 'h' },
    },
  });

  if (values.help || positionals.length === 0) {
    printHelp();
    return values.help ? EXIT_OK : EXIT_ERROR;
  }

  const flags: Flags = {
    yes: values.yes ?? false,
    json: values.json ?? false,
    verbose: values.verbose ?? false,
    local: values.local ?? false,
    agent: values.agent ?? false,
    budget: values.budget === undefined ? undefined : Number(values.budget),
    out: values.out,
    question: values.question,
    search: values.search,
    model: values.model,
    steps: values.steps === undefined ? undefined : Number(values.steps),
    chain: values.chain,
  };

  const [command, ...rest] = positionals;
  try {
    switch (command) {
      case 'doctor':
        return await doctor(flags);
      case 'catalog':
        return await catalog(flags);
      case 'free':
        return await freeDigest(flags);
      case 'quote':
        return await quote(rest[0], flags);
      case 'plan':
        return await plan(flags);
      case 'brief':
        return await brief(flags);
      case 'call':
        return await call(rest[0], flags);
      default:
        logger.error(`Unknown command: ${command}`);
        printHelp();
        return EXIT_ERROR;
    }
  } catch (error) {
    reportError(error, flags.json);
    return EXIT_ERROR;
  }
}

// ---------------------------------------------------------------------------
// commands
// ---------------------------------------------------------------------------

async function doctor(flags: Flags): Promise<number> {
  const config = loadConfig();
  const client = new BiqClient(config);
  const rows: [string, string][] = [];

  rows.push(['node', process.version]);
  rows.push(['api root', config.baseUrl]);
  rows.push(['pay network', config.network]);
  rows.push(['per-call cap', formatUsd(config.maxUsdPerCall)]);
  rows.push(['session budget', formatUsd(config.sessionBudgetUsd)]);
  rows.push(['timeout', `${config.timeoutMs} ms`]);
  rows.push(['wallet', config.walletAddress ?? color.yellow('not configured (paid calls unavailable)')]);
  rows.push(['llm key', config.openaiApiKey ? `${config.model} (OPENAI_API_KEY set)` : 'not set (use --local)']);

  try {
    const catalog = await client.fetchUnpaid('/api/x402/v1');
    const summary = summarize('catalog', catalog.data);
    rows.push(['catalog', color.green(`reachable · ${summary.kind === 'catalog' ? summary.resources.length : '?'} resources`)]);
  } catch (error) {
    rows.push(['catalog', color.red(`unreachable — ${describeError(error)}`)]);
  }

  try {
    const sample = await client.fetchUnpaid('/api/x402/v1/sample');
    const summary = summarize('sample', sample.data);
    rows.push([
      'free sample',
      color.green(
        summary.kind === 'sample'
          ? `reachable · ${formatCount(summary.transactions)} tx on ${summary.asOf ?? 'latest day'}`
          : 'reachable',
      ),
    ]);
  } catch (error) {
    rows.push(['free sample', color.red(`unreachable — ${describeError(error)}`)]);
  }

  try {
    const q = await client.quote('/api/x402/v1/brief');
    rows.push([
      'paywall (/brief)',
      q
        ? color.green(
            `${q.x402Version === 2 ? 'x402 v2' : `x402 v${q.x402Version}`} · ${formatUsd(q.priceUsd)} · rails ${q.options
              .map((option) => option.networkName)
              .join(', ')}`,
          )
        : color.yellow('answered 200 without payment — unexpected for /brief'),
    ]);
  } catch (error) {
    rows.push(['paywall (/brief)', color.red(describeError(error))]);
  }

  if (config.walletAddress) {
    try {
      requireWallet(config);
      rows.push(['payment path', color.green('key parses; x402 client can sign EIP-3009 authorizations')]);
    } catch (error) {
      rows.push(['payment path', color.red(describeError(error))]);
    }
  }

  if (flags.json) {
    logger.out(JSON.stringify(Object.fromEntries(rows), null, 2));
  } else {
    const width = Math.max(...rows.map(([key]) => key.length));
    logger.out('');
    for (const [key, value] of rows) logger.out(`  ${key.padEnd(width)}  ${value}`);
    logger.out('');
  }
  return EXIT_OK;
}

async function catalog(flags: Flags): Promise<number> {
  const client = new BiqClient(loadConfig());
  const result = await client.fetchUnpaid('/api/x402/v1');
  const summary = summarize('catalog', result.data);
  if (summary.kind !== 'catalog') throw new DeskError('protocol', 'Catalog payload was not a resource list.');
  const search = flags.search?.toLowerCase();
  const resources = search
    ? summary.resources.filter((row) => `${row.id} ${row.title} ${row.path}`.toLowerCase().includes(search))
    : summary.resources;

  if (flags.json) {
    logger.out(JSON.stringify(resources, null, 2));
    return EXIT_OK;
  }
  logger.out('');
  logger.out(`  ${resources.length} resources (free: ${resources.filter((row) => row.price === 'free').length})`);
  logger.out('');
  for (const row of resources) {
    const price = row.price === 'free' ? color.green('free'.padEnd(7)) : color.magenta(row.price.padEnd(7));
    logger.out(`  ${price} ${row.path.padEnd(58)} ${color.dim(row.id)}`);
  }
  logger.out('');
  return EXIT_OK;
}

async function freeDigest(flags: Flags): Promise<number> {
  const client = new BiqClient(loadConfig());
  const session = new DeskSession(client);
  const sample = await session.free('sample');
  const dashboards = await session.free('freeDashboards');
  const macro = await session.free('freeDashboard', { slug: 'macro-and-rates' });

  if (flags.json) {
    logger.out(JSON.stringify({ sample: sample.summary, dashboards: dashboards.summary, macro: macro.summary }, null, 2));
    return EXIT_OK;
  }

  logger.out('');
  if (sample.summary.kind === 'sample') {
    const s = sample.summary;
    logger.out(color.bold(`  Bitcoin network · ${s.asOf ?? 'latest'} (free)`));
    logger.out(
      `  ${formatCount(s.transactions)} transactions · ${formatCount(s.activeAddresses)} active addresses · ${
        s.feesBtc ?? 'n/a'
      } BTC fees`,
    );
    logger.out(color.dim(`  ${sample.citation.url}`));
    logger.out('');
  }
  if (macro.summary.kind === 'freeDashboard') {
    const d = macro.summary;
    logger.out(color.bold(`  ${d.title} (free dashboard)`));
    for (const panel of d.panels.slice(0, 8)) {
      const values = panel.latest
        .slice(0, 2)
        .map((value) => `${value.label} ${value.value}${panel.unit === 'percent' ? '%' : ''}`)
        .join(' · ');
      logger.out(`  - ${panel.title}: ${values}`);
    }
    logger.out(color.dim(`  ${(d.attribution ?? '').slice(0, 160)}${(d.attribution ?? '').length > 160 ? '…' : ''}`));
    logger.out('');
  }
  if (dashboards.summary.kind === 'catalog') {
    logger.out(color.bold('  Free dashboards (no payment)'));
    for (const row of dashboards.summary.resources) {
      logger.out(`  - ${row.title} ${color.dim(`/free/dashboards/${row.id}`)}`);
    }
    logger.out('');
  }
  logger.out(color.dim('  No payment was made. `biq quote /brief` shows the paid terms.'));
  logger.out('');
  return EXIT_OK;
}

async function quote(pathOrUrl: string | undefined, flags: Flags): Promise<number> {
  if (!pathOrUrl) throw new DeskError('validation', 'Usage: biq quote <path-or-url>');
  const client = new BiqClient(loadConfig());
  const q = await client.quote(pathOrUrl);
  if (!q) {
    const free = await client.fetchUnpaid(pathOrUrl);
    logger.out(free.status === 200 ? color.green('This endpoint is free — HTTP 200, no payment required.') : `HTTP ${free.status}`);
    return EXIT_OK;
  }
  if (flags.json) {
    logger.out(JSON.stringify(q, null, 2));
    return EXIT_OK;
  }
  logger.out('');
  logger.out(describeQuote(q));
  logger.out('');
  logger.out(color.dim('  Nothing was paid. `biq call <path> --yes` would pay this quote.'));
  logger.out('');
  return EXIT_OK;
}

async function plan(flags: Flags): Promise<number> {
  const config = loadConfig();
  const client = new BiqClient(config, {
    ledger: new SpendLedger({ budgetUsd: flags.budget ?? config.sessionBudgetUsd, maxPerCallUsd: config.maxUsdPerCall }),
  });
  const session = new DeskSession(client);
  const priced = await pricePlan(session, DEFAULT_PLAN);
  const total = priced.reduce((sum, call) => sum + call.priceUsd, 0);
  const affordable = priced.filter((call) => call.affordable);

  if (flags.json) {
    logger.out(JSON.stringify({ budgetUsd: session.ledger.budgetUsd, totalUsd: total, plan: priced }, null, 2));
    return EXIT_OK;
  }
  logger.out('');
  logger.out(
    `  Budget ${formatUsd(session.ledger.budgetUsd)} · full plan ${formatUsd(total)} · ` +
      `${affordable.length}/${priced.length} calls fit`,
  );
  logger.out('');
  for (const call of priced) {
    const mark = call.affordable ? color.green('buy ') : color.yellow('skip');
    logger.out(
      `  ${mark} ${formatUsd(call.priceUsd).padStart(6)}  ${call.title.padEnd(26)} ${color.dim(call.value)}`,
    );
  }
  logger.out('');
  logger.out(color.dim('  Prices came from live PAYMENT-REQUIRED headers; nothing was paid.'));
  logger.out('');
  return EXIT_OK;
}

async function brief(flags: Flags): Promise<number> {
  const config = loadConfig();
  const budget = flags.budget ?? config.sessionBudgetUsd;

  if (!flags.yes) {
    logger.warn('This command spends USDC. Showing the plan first — re-run with --yes to buy.');
    return await plan({ ...flags, budget });
  }

  const ledger = new SpendLedger({ budgetUsd: budget, maxPerCallUsd: config.maxUsdPerCall });
  const client = new BiqClient(config, { ledger, verbose: flags.verbose });
  logger.step(`budget ${formatUsd(budget)} · cap ${formatUsd(config.maxUsdPerCall)} per call · ${config.network}`);

  const useAgent = flags.agent || (!flags.local && Boolean(config.openaiApiKey));
  if (flags.question && !useAgent) {
    logger.warn('--question only applies to the agent path; --local reads the same data deterministically.');
  }
  const run = useAgent
    ? await runAgentBriefing(client, {
        prompt:
          flags.question ??
          'Give me today’s read: what do the data say, what do they contradict, and what is scheduled to break it?',
        model: flags.model,
        maxSteps: flags.steps ?? 6,
        verbose: flags.verbose,
      })
    : await runLocalBriefing(client, { budgetUsd: budget, verbose: flags.verbose });

  if (flags.json) {
    const payload = {
      mode: useAgent ? 'agent' : 'local',
      generatedAt: run.input.generatedAt,
      regime: run.signals.regime,
      signals: run.signals.signals,
      tape: run.signals.tape,
      spentUsd: run.input.ledger.spentUsd,
      remainingUsd: run.input.ledger.remainingUsd,
      receipts: run.input.ledger.receipts,
      nextCall: run.input.nextCall,
      narrative: 'narrative' in run ? run.narrative : undefined,
    };
    logger.out(JSON.stringify(payload, null, 2));
  } else {
    logger.out(run.markdown);
  }

  if (flags.out !== '-') {
    const dir = path.join(process.cwd(), 'runs');
    await mkdir(dir, { recursive: true });
    const file = flags.out ?? path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-briefing.md`);
    await writeFile(file, run.markdown, 'utf8');
    logger.ok(`briefing saved: ${file}`);
  }

  const spent = run.input.ledger.spentUsd;
  logger.spend(`spent ${formatUsd(spent)} · ${formatUsd(run.input.ledger.remainingUsd)} unspent`);
  return EXIT_OK;
}

async function call(pathOrUrl: string | undefined, flags: Flags): Promise<number> {
  if (!pathOrUrl) throw new DeskError('validation', 'Usage: biq call <path-or-url> --yes');
  const config = loadConfig();
  const client = new BiqClient(config, { verbose: flags.verbose || !flags.json });

  const q = await client.quote(pathOrUrl);
  if (!q) {
    const free = await client.fetchUnpaid(pathOrUrl);
    logger.out(JSON.stringify(free.data, null, 2));
    return EXIT_OK;
  }

  if (!flags.yes) {
    logger.out('');
    logger.out(describeQuote(q));
    logger.out('');
    logger.warn(`Nothing paid. Re-run the same command with --yes to pay ${formatUsd(q.priceUsd)}.`);
    return EXIT_NEEDS_CONSENT;
  }

  const result = await client.call(pathOrUrl);
  if (flags.json) {
    logger.out(JSON.stringify({ data: result.data, receipt: result.receipt }, null, 2));
    return EXIT_OK;
  }
  logger.out(jsonPreview(result.data, 4_000));
  if (result.receipt) {
    logger.out('');
    logger.spend(
      `settled ${formatUsd(result.receipt.amountUsd)} · tx ${result.receipt.transaction} · network ${result.receipt.network}`,
    );
  }
  return EXIT_OK;
}

// ---------------------------------------------------------------------------
// output helpers
// ---------------------------------------------------------------------------

function reportError(error: unknown, json: boolean): void {
  if (json) {
    const kind = error instanceof DeskError ? error.kind : 'error';
    logger.out(JSON.stringify({ ok: false, kind, error: describeError(error) }, null, 2));
    return;
  }
  if (error instanceof DeskError) {
    logger.error(describeError(error));
    if (error.kind === 'spend_limit') logger.info('Budget and caps live in .env (BIQ_SESSION_BUDGET_USD / BIQ_MAX_USD_PER_CALL).');
    if (error.kind === 'config') logger.info('Copy .env.example to .env and fill in what you need.');
    if (error.kind === 'payment_rejected') {
      logger.info('Most often this is an empty wallet. Fund it with a few USDC on Base and retry.');
    }
  } else {
    logger.error(error instanceof Error ? error.stack ?? error.message : String(error));
  }
}

function printHelp(): void {
  const lines = [
    '',
    `  ${color.bold('Blockchain IQ Signal Desk')} — pays for x402 data with USDC, writes an evidence-backed briefing.`,
    '',
    '  Usage: npm run biq -- <command> [options]',
    '',
    '  Commands',
    '    doctor                 environment, reachability and paywall check (free)',
    '    catalog [--search x]   the x402 resource list (free)',
    '    free                   free dashboards + BTC sample digest (free)',
    '    quote <path>           the 402 terms for one endpoint, without paying (free)',
    '    plan [--budget 0.20]   what the desk would buy and what it costs (free)',
    '    brief [--yes]          run the desk and write runs/<timestamp>-briefing.md',
    '    call <path> [--yes]    one call; --yes actually pays',
    '',
    '  Options',
    '    --budget <usd>         session budget for this run (default BIQ_SESSION_BUDGET_USD)',
    '    --local                deterministic composer, no LLM key needed',
    '    --agent                force the AI SDK tool loop (needs OPENAI_API_KEY)',
    '    -q, --question <text>  the angle for the agent, e.g. "is the BTC bid real?"',
    '    --model <name>         override BIQ_MODEL',
    '    --steps <n>            max agent tool steps (default 6)',
    '    --chain <symbol>       chain for network activity in the plan',
    '    --json                 machine-readable output',
    '    --out <path|->         where to write the briefing (- = stdout only)',
    '    -v, --verbose          show x402 steps and retries',
    '',
  ];
  logger.out(lines.join('\n'));
}

const isDirectRun = process.argv[1] !== undefined && import.meta.url === `file://${path.resolve(process.argv[1])}`;
if (isDirectRun) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      logger.error(error instanceof Error ? error.message : String(error));
      process.exitCode = EXIT_ERROR;
    });
}
