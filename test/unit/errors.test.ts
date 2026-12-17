import { describe, expect, it } from 'vitest';
import {
  DataUnavailableError,
  DeskError,
  HttpError,
  NetworkError,
  NotFoundError,
  PaymentRequiredError,
  UpstreamError,
  ValidationError,
  describeError,
  errorFromResponse,
  extractErrorMessage,
} from '../../src/x402/errors';

const url = 'https://www.blockchainiq.co/api/x402/v1/brief';

describe('error taxonomy', () => {
  it('maps a 402 to PaymentRequiredError', () => {
    const error = errorFromResponse({ status: 402, url, body: { error: 'Payment required.' }, paid: false });
    expect(error).toBeInstanceOf(PaymentRequiredError);
    expect(error.kind).toBe('payment_required');
    expect(error.charged).toBe(false);
  });

  it('maps a 404 to NotFoundError and keeps the server sentence', () => {
    const error = errorFromResponse({
      status: 404,
      url,
      body: { error: "No free dashboard with slug 'nope'." },
      paid: false,
    });
    expect(error).toBeInstanceOf(NotFoundError);
    expect(error.message).toContain('No free dashboard');
  });

  it('maps a 503 to a data outage that says you were not charged', () => {
    const error = errorFromResponse({ status: 503, url, body: { error: 'Figures are stale.' }, paid: false });
    expect(error).toBeInstanceOf(DataUnavailableError);
    expect(error.message).toContain('You were not charged');
    expect(error.retryable).toBe(true);
  });

  it('does not claim "not charged" when a 503 follows a settlement', () => {
    const error = errorFromResponse({ status: 503, url, body: null, paid: true, transaction: '0xabc' });
    expect(error.message).not.toContain('not charged');
    expect(error.charged).toBe(true);
  });

  it('maps 400/422 to ValidationError and 5xx to UpstreamError', () => {
    expect(errorFromResponse({ status: 400, url, body: null, paid: false })).toBeInstanceOf(ValidationError);
    expect(errorFromResponse({ status: 500, url, body: null, paid: false })).toBeInstanceOf(UpstreamError);
    expect(errorFromResponse({ status: 502, url, body: null, paid: false }).retryable).toBe(true);
    expect(errorFromResponse({ status: 429, url, body: null, paid: false })).toBeInstanceOf(HttpError);
  });

  it('ignores HTML error pages instead of dumping markup', () => {
    const error = errorFromResponse({ status: 404, url, body: '<!DOCTYPE html><html>…', paid: false });
    expect(error.message).not.toContain('DOCTYPE');
    expect(error.message).toContain('No such resource');
  });

  it('reads the message out of nested error bodies', () => {
    expect(extractErrorMessage({ error: { message: 'deep' } })).toBe('deep');
    expect(extractErrorMessage('plain')).toBe('plain');
    expect(extractErrorMessage(undefined)).toBeUndefined();
  });

  it('describes charged vs not charged in one line', () => {
    const network = new NetworkError('dns failure');
    expect(describeError(network)).toContain('charged: no');
    const charged = new DeskError('upstream', 'boom', { paid: true, transaction: '0xdead' });
    expect(describeError(charged)).toContain('charged: yes');
    expect(describeError(charged)).toContain('0xdead');
  });
});
