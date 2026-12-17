/**
 * Retry policy for *free* requests only.
 *
 * The desk retries a preflight (quote / free endpoint) on network errors,
 * timeouts, 429 and 503 — all of which cost nothing. It never retries a request
 * that already carried a payment signature: a lost response after settlement
 * would otherwise pay twice for one dataset.
 */

import { DeskError } from './errors';

export interface RetryPolicy {
  /** Extra attempts after the first one. 0 disables retrying. */
  retries: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = { retries: 2, baseDelayMs: 400, maxDelayMs: 4_000 };

export function shouldRetryFreeRequest(error: unknown): boolean {
  if (!(error instanceof DeskError)) return false;
  if (error.kind === 'network' || error.kind === 'timeout') return true;
  if (error.details.status === 429) return true;
  if (error.details.status === 502 || error.details.status === 503 || error.details.status === 504) return true;
  return false;
}

/** Parse `Retry-After` (seconds or HTTP date) into milliseconds. */
export function parseRetryAfter(value: string | null | undefined, now: number = Date.now()): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (trimmed === '') return undefined;
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1_000;
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, date - now);
}

export interface RetryHooks {
  onRetry?: (info: { attempt: number; delayMs: number; error: unknown }) => void;
  sleep?: (ms: number) => Promise<void>;
  /** Deterministic jitter for tests. */
  random?: () => number;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Run `fn`, retrying when `shouldRetry` says the failure is worth another try.
 * The final failure is re-thrown unchanged.
 */
export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  policy: RetryPolicy = DEFAULT_RETRY_POLICY,
  shouldRetry: (error: unknown) => boolean = shouldRetryFreeRequest,
  hooks: RetryHooks = {},
): Promise<T> {
  const sleep = hooks.sleep ?? defaultSleep;
  const random = hooks.random ?? Math.random;
  let lastError: unknown;

  for (let attempt = 0; attempt <= policy.retries; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (error) {
      lastError = error;
      if (attempt === policy.retries || !shouldRetry(error)) throw error;

      const hinted = error instanceof DeskError ? error.details.retryAfterMs : undefined;
      const exponential = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** attempt);
      const jittered = exponential * (0.75 + random() * 0.5);
      const delayMs = Math.round(hinted ?? jittered);
      hooks.onRetry?.({ attempt: attempt + 1, delayMs, error });
      await sleep(delayMs);
    }
  }
  throw lastError;
}
