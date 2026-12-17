/**
 * Public programmatic surface.
 *
 * Anything the CLI can do, an embedder can do:
 *
 *   const client = new BiqClient(loadConfig());
 *   const brief = await runLocalBriefing(client, { budgetUsd: 0.16 });
 *   console.log(brief.markdown);
 */

export { loadConfig, requireWallet, type DeskConfig, type SupportedNetwork } from './config';
export { BiqClient, type CallResult, type BiqClientOptions } from './x402/client';
export { SpendLedger, type SpendReceipt, type LedgerOptions } from './x402/ledger';
export { createX402Client, type PaymentClient, type PaymentClientOptions } from './x402/paying';
export {
  DeskError,
  ConfigError,
  ValidationError,
  NetworkError,
  TimeoutError,
  ProtocolError,
  PaymentRequiredError,
  PaymentRejectedError,
  SpendLimitError,
  DataUnavailableError,
  NotFoundError,
  UpstreamError,
  HttpError,
  describeError,
  type DeskErrorKind,
} from './x402/errors';
export {
  buildQuote,
  decodePaymentRequiredHeader,
  quoteFromResponse,
  pickOption,
  describeQuote,
  type PaymentQuote,
  type PaymentOption,
} from './x402/payment-required';
export { withRetry, parseRetryAfter, DEFAULT_RETRY_POLICY, type RetryPolicy } from './x402/retry';
export { ENDPOINTS, buildPath, getSpec, FREE_DASHBOARD_SLUGS, KNOWN_NETWORK_CHAINS, type EndpointId, type EndpointSpec } from './biq/registry';
export {
  summarize,
  summarizeBrief,
  summarizeMacro,
  summarizeNetwork,
  summarizeStablecoins,
  summarizeEventRisk,
  summarizeFreeDashboard,
  summarizeSample,
  summarizeResearch,
  type BiqSummary,
} from './biq/summarize';
export { DeskSession, type ToolOutcome, type Citation } from './desk/session';
export { deriveSignals, composeThesis, type Signal, type SignalOutput, type SignalInput } from './desk/signals';
export { createDeskTools, type DeskTools, type ToolResult } from './desk/tools';
export { runLocalBriefing, pricePlan, DEFAULT_PLAN, type PlannedCall, type LocalBriefingResult } from './desk/composer';
export { runAgentBriefing, DESK_SYSTEM_PROMPT, type AgentRun, type AgentOptions } from './desk/agent';
export { renderBriefing, type BriefingInput } from './report/render';
export { formatUsd, formatPct, formatCount, atomicToUsd, usdToAtomic } from './util/money';
