import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderBriefing, type BriefingInput } from '../../src/report/render';
import { deriveSignals } from '../../src/desk/signals';
import type { ToolOutcome } from '../../src/desk/session';
import { summarizeBrief, summarizeEventRisk, summarizeNetwork, summarizeStablecoins } from '../../src/biq/summarize';

const fixtures = path.join(__dirname, '..', 'fixtures');
const payload = (name: string): unknown => JSON.parse(readFileSync(path.join(fixtures, 'examples', name), 'utf8'));

const outcome = (name: 'brief' | 'network' | 'stablecoins' | 'eventRisk', file: string, price: number): ToolOutcome => {
  const summary =
    name === 'brief'
      ? summarizeBrief(payload(file))
      : name === 'network'
        ? summarizeNetwork(payload(file))
        : name === 'stablecoins'
          ? summarizeStablecoins(payload(file))
          : summarizeEventRisk(payload(file));
  return {
    endpoint: name,
    path: `/api/x402/v1/${file}`,
    title: name,
    priceUsd: price,
    free: false,
    summary,
    citation: {
      endpoint: name,
      url: `https://www.blockchainiq.co/api/x402/v1/${name}`,
      fetchedAt: '2026-12-17T08:00:00.000Z',
      asOf: '2026-12-16',
    },
    receipt: { transaction: `0x${'ab'.repeat(32)}`, network: 'eip155:8453', amountUsd: price },
    reused: false,
  } as ToolOutcome;
};

function buildInput(overrides: Partial<BriefingInput> = {}): BriefingInput {
  const outcomes = [
    outcome('brief', 'brief.payload.json', 0.01),
    outcome('stablecoins', 'stablecoins.payload.json', 0.02),
    outcome('network', 'network-bitcoin.payload.json', 0.03),
    outcome('eventRisk', 'event-risk.payload.json', 0.05),
  ];
  const citations = new Map(outcomes.map((item) => [item.endpoint as string, item.citation]));
  const signals = deriveSignals(
    {
      brief: outcomes[0]!.summary as never,
      stablecoins: outcomes[1]!.summary as never,
      network: outcomes[2]!.summary as never,
      eventRisk: outcomes[3]!.summary as never,
    },
    citations,
  );
  return {
    generatedAt: '2026-12-17T08:00:00.000Z',
    baseUrl: 'https://www.blockchainiq.co',
    mode: 'local',
    outcomes,
    signals,
    ledger: {
      budgetUsd: 0.11,
      spentUsd: 0.11,
      remainingUsd: 0,
      receipts: outcomes.map((item, index) => ({
        id: `pay_${index + 1}`,
        url: item.citation.url,
        endpoint: item.endpoint,
        network: 'eip155:8453',
        asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
        amountAtomic: String(item.priceUsd * 1e6),
        amountUsd: item.priceUsd,
        transaction: item.receipt!.transaction,
        settledAt: '2026-12-17T07:59:00.000Z',
        success: true,
      })),
    },
    ...overrides,
  };
}

describe('briefing renderer', () => {
  it('renders the tape, the signals and the receipt ledger', () => {
    const markdown = renderBriefing(buildInput());
    expect(markdown).toContain('# Blockchain IQ Signal Desk');
    expect(markdown).toContain('## Tape');
    expect(markdown).toContain('**BTC**');
    expect(markdown).toContain('## Signals');
    expect(markdown).toContain('## What this run cost');
    expect(markdown).toContain('$0.11');
    expect(markdown).toContain('0xabababab');
    expect(markdown).toContain('not investment advice');
  });

  it('quotes only numbers that came from the data', () => {
    const input = buildInput();
    const markdown = renderBriefing(input);
    const brief = input.outcomes[0]!.summary as ReturnType<typeof summarizeBrief>;
    for (const coin of brief.coins) {
      if (coin.change7d === null) continue;
      const formatted = `${coin.change7d > 0 ? '+' : ''}${coin.change7d.toFixed(2)}%`;
      expect(markdown).toContain(formatted);
    }
    // A number that exists nowhere in the payload must not appear in the tape.
    expect(markdown).not.toContain('$123,456');
  });

  it('says out loud when a dataset was not bought', () => {
    const input = buildInput();
    input.outcomes = input.outcomes.filter((item) => item.endpoint === 'brief');
    const citations = new Map(input.outcomes.map((item) => [item.endpoint as string, item.citation]));
    input.signals = deriveSignals({ brief: input.outcomes[0]!.summary as never }, citations);
    const markdown = renderBriefing(input);
    expect(markdown).toContain('Not bought this run');
    expect(markdown).toContain('stablecoin supply');
  });

  it('uses the model narrative when one is supplied, and keeps the tables', () => {
    const markdown = renderBriefing(buildInput({ narrative: 'The bid is narrow, and the dollar base agrees.' }));
    expect(markdown).toContain('The bid is narrow, and the dollar base agrees.');
    expect(markdown).toContain('## Tape');
  });

  it('marks a free-only run as context rather than a call', () => {
    const input = buildInput();
    input.outcomes = [];
    input.signals = deriveSignals({}, new Map());
    input.ledger = { budgetUsd: 0.2, spentUsd: 0, remainingUsd: 0.2, receipts: [] };
    const markdown = renderBriefing(input);
    expect(markdown).toContain('Only free endpoints were used this run');
    expect(markdown).toContain('No payment was made');
  });

  it('names the next call the budget skipped', () => {
    const markdown = renderBriefing(
      buildInput({ nextCall: { title: 'Event risk (7 days)', priceUsd: 0.05, reason: 'only $0.04 of the budget is left' } }),
    );
    expect(markdown).toContain('Next call the budget skipped');
    expect(markdown).toContain('Event risk (7 days)');
  });
});
