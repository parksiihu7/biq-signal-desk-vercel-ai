/**
 * The AI SDK agent path.
 *
 * `generateText` runs a multi-step tool loop: the model decides which Blockchain
 * IQ datasets are worth their price, the tools pay for them through x402, and
 * the last step writes the narrative. The renderer then puts that narrative
 * beside the numbers the tools actually returned — the model never owns the
 * tables, the receipts or the signal rules.
 */

import { generateText, stepCountIs } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import type { BiqClient } from '../x402/client';
import { ConfigError } from '../x402/errors';
import { logger } from '../util/logger';
import { formatUsd } from '../util/money';
import { assemble, type LocalBriefingResult } from './composer';
import { DeskSession } from './session';
import { createDeskTools } from './tools';

export interface AgentOptions {
  /** Question or angle the user wants the desk to answer. */
  prompt: string;
  model?: string;
  /** Maximum tool-loop steps. Each step may buy at most one endpoint. */
  maxSteps?: number;
  verbose?: boolean;
}

export const DESK_SYSTEM_PROMPT = `You are the Blockchain IQ Signal Desk, a crypto research analyst that pays for its own data with x402 (USDC).

Rules:
1. Data costs real money. Every paid tool states its price. Check check_budget before a long chain of calls, and buy the cheapest dataset that closes the biggest gap in the story first.
2. Never state a number that did not come back from a tool. If a dataset was not bought, say it is missing.
3. Prefer two datasets that can contradict each other (price vs stablecoin supply, price vs chain usage) over two that repeat the same fact.
4. The per-call cap and the session budget are hard limits enforced in code. If a tool refuses for budget reasons, work with what you have and say what you would have bought.
5. Write the final answer as 4-6 short sentences: what the data says, what it contradicts, and what would change the view. No tables, no bullet lists, no headings — the report renders those from the data. No price targets, no investment advice.

Available context: prices (brief), stablecoin supply, chain activity, macro indicators, scheduled events, coin research, and one free macro dashboard.`;

export interface AgentRun extends LocalBriefingResult {
  narrative: string;
  steps: number;
  toolCalls: { tool: string; args: Record<string, unknown> }[];
  usage: { inputTokens?: number; outputTokens?: number; totalTokens?: number };
}

export async function runAgentBriefing(client: BiqClient, options: AgentOptions): Promise<AgentRun> {
  const apiKey = client.config.openaiApiKey;
  if (!apiKey) {
    throw new ConfigError(
      'OPENAI_API_KEY is not set, so the model-written brief cannot run. ' +
        'Use `--local` for the deterministic composer (no key, same data), or add a key to .env.',
    );
  }

  const session = new DeskSession(client, { verbose: options.verbose });
  const tools = createDeskTools(session);
  const openai = createOpenAI({ apiKey });
  const model = options.model ?? client.config.model;

  if (options.verbose) {
    logger.step(`model ${model} · budget ${formatUsd(session.ledger.budgetUsd)} · max ${options.maxSteps ?? 6} steps`);
  }

  const result = await generateText({
    model: openai(model),
    system: DESK_SYSTEM_PROMPT,
    prompt: options.prompt,
    tools,
    stopWhen: stepCountIs(options.maxSteps ?? 6),
    temperature: 0.2,
    maxRetries: 2,
  });

  const toolCalls: { tool: string; args: Record<string, unknown> }[] = [];
  for (const step of result.steps) {
    for (const call of step.toolCalls) {
      toolCalls.push({ tool: call.toolName, args: (call.input ?? {}) as Record<string, unknown> });
    }
  }

  if (options.verbose) {
    for (const call of toolCalls) logger.info(`tool ${call.tool} ${JSON.stringify(call.args)}`);
  }

  const narrative = result.text.trim();
  const briefing = assemble(client, session, 'agent', undefined, narrative || undefined);

  return {
    ...briefing,
    narrative,
    steps: result.steps.length,
    toolCalls,
    usage: {
      inputTokens: result.usage?.inputTokens,
      outputTokens: result.usage?.outputTokens,
      totalTokens: result.usage?.totalTokens,
    },
  };
}
