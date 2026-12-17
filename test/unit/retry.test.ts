import { describe, expect, it } from 'vitest';
import { withRetry, parseRetryAfter, shouldRetryFreeRequest } from '../../src/x402/retry';
import { DataUnavailableError, NetworkError, SpendLimitError, TimeoutError, errorFromResponse } from '../../src/x402/errors';

const noSleep = async () => {};

describe('retry policy', () => {
  it('retries a network error and then succeeds', async () => {
    let attempts = 0;
    const result = await withRetry(
      async () => {
        attempts += 1;
        if (attempts < 3) throw new NetworkError('socket hang up');
        return 'ok';
      },
      { retries: 2, baseDelayMs: 1, maxDelayMs: 2 },
      shouldRetryFreeRequest,
      { sleep: noSleep },
    );
    expect(result).toBe('ok');
    expect(attempts).toBe(3);
  });

  it('gives up after the configured attempts and rethrows', async () => {
    let attempts = 0;
    await expect(
      withRetry(
        async () => {
          attempts += 1;
          throw new TimeoutError('no answer');
        },
        { retries: 1, baseDelayMs: 1, maxDelayMs: 2 },
        shouldRetryFreeRequest,
        { sleep: noSleep },
      ),
    ).rejects.toBeInstanceOf(TimeoutError);
    expect(attempts).toBe(2);
  });

  it('never retries a spend-limit refusal', async () => {
    let attempts = 0;
    await expect(
      withRetry(
        async () => {
          attempts += 1;
          throw new SpendLimitError('over budget');
        },
        { retries: 3, baseDelayMs: 1, maxDelayMs: 2 },
        shouldRetryFreeRequest,
        { sleep: noSleep },
      ),
    ).rejects.toBeInstanceOf(SpendLimitError);
    expect(attempts).toBe(1);
  });

  it('retries 503 data outages but not 404s', () => {
    expect(shouldRetryFreeRequest(errorFromResponse({ status: 503, url: 'https://x', body: null, paid: false }))).toBe(true);
    expect(shouldRetryFreeRequest(errorFromResponse({ status: 404, url: 'https://x', body: null, paid: false }))).toBe(false);
    expect(shouldRetryFreeRequest(new Error('nope'))).toBe(false);
    expect(() => new DataUnavailableError('stale')).not.toThrow();
  });

  it('honours Retry-After in seconds and as a date', () => {
    expect(parseRetryAfter('2')).toBe(2000);
    const now = Date.parse('2026-12-17T00:00:00Z');
    expect(parseRetryAfter('Thu, 17 Dec 2026 00:00:05 GMT', now)).toBe(5000);
    expect(parseRetryAfter('')).toBeUndefined();
    expect(parseRetryAfter('soon')).toBeUndefined();
  });

  it('uses the server hint as the delay', async () => {
    const delays: number[] = [];
    await withRetry(
      async (attempt) => {
        if (attempt === 0) {
          throw errorFromResponse({ status: 429, url: 'https://x', body: null, paid: false, retryAfterMs: 1234 });
        }
        return 'ok';
      },
      { retries: 1, baseDelayMs: 1, maxDelayMs: 2 },
      shouldRetryFreeRequest,
      {
        sleep: async (ms) => {
          delays.push(ms);
        },
      },
    );
    expect(delays).toEqual([1234]);
  });
});
