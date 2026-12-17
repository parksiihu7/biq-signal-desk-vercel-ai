/**
 * One typed error taxonomy for the whole desk.
 *
 * The point of the taxonomy is that the CLI can tell a user *what happened and
 * whether money moved*: a 503 from Blockchain IQ ("data missing or stale") is a
 * free failure, while a rejected settlement is a payment-path failure, and the
 * two must never be reported the same way.
 */

export type DeskErrorKind =
  | 'config' // missing/invalid environment (no private key, bad address, …)
  | 'validation' // caller passed something the endpoint does not accept
  | 'network' // DNS/TCP/TLS/connection reset
  | 'timeout' // the request took longer than BIQ_TIMEOUT_MS
  | 'protocol' // the server answered 402 but the requirement could not be parsed
  | 'payment_required' // a paid call came back 402 although a payment was sent
  | 'payment_rejected' // payment was signed but the facilitator refused it
  | 'spend_limit' // a local cap stopped the call before signing
  | 'data_unavailable' // BIQ 503: figures missing or stale, and not charged
  | 'not_found' // BIQ 404: no such resource
  | 'upstream' // any other 5xx
  | 'http'; // any other non-2xx

export interface DeskErrorDetails {
  status?: number;
  url?: string;
  /** True only when a payment was signed *and* settled for this request. */
  paid?: boolean;
  /** On-chain transaction hash of the settlement, when one exists. */
  transaction?: string;
  /** Server-provided reason ("insufficient_funds", "invalid_signature", …). */
  reason?: string;
  /** Parsed error body or quote, for debugging. */
  body?: unknown;
  retryAfterMs?: number;
}

export class DeskError extends Error {
  readonly kind: DeskErrorKind;
  readonly details: DeskErrorDetails;

  constructor(kind: DeskErrorKind, message: string, details: DeskErrorDetails = {}) {
    super(message);
    this.name = new.target.name;
    this.kind = kind;
    this.details = details;
  }

  /** Whether retrying the same call could plausibly help. */
  get retryable(): boolean {
    return this.kind === 'network' || this.kind === 'timeout' ||
      (this.kind === 'upstream' && (this.details.status ?? 0) >= 502) ||
      this.kind === 'data_unavailable';
  }

  /** Whether the user was charged for this failed call. */
  get charged(): boolean {
    return this.details.paid === true;
  }
}

export class ConfigError extends DeskError {
  constructor(message: string, details: DeskErrorDetails = {}) {
    super('config', message, details);
  }
}

export class ValidationError extends DeskError {
  constructor(message: string, details: DeskErrorDetails = {}) {
    super('validation', message, details);
  }
}

export class NetworkError extends DeskError {
  constructor(message: string, details: DeskErrorDetails = {}) {
    super('network', message, details);
  }
}

export class TimeoutError extends DeskError {
  constructor(message: string, details: DeskErrorDetails = {}) {
    super('timeout', message, details);
  }
}

export class ProtocolError extends DeskError {
  constructor(message: string, details: DeskErrorDetails = {}) {
    super('protocol', message, details);
  }
}

export class PaymentRequiredError extends DeskError {
  constructor(message: string, details: DeskErrorDetails = {}) {
    super('payment_required', message, details);
  }
}

export class PaymentRejectedError extends DeskError {
  constructor(message: string, details: DeskErrorDetails = {}) {
    super('payment_rejected', message, { paid: false, ...details });
  }
}

export class SpendLimitError extends DeskError {
  constructor(message: string, details: DeskErrorDetails = {}) {
    super('spend_limit', message, { paid: false, ...details });
  }
}

export class DataUnavailableError extends DeskError {
  constructor(message: string, details: DeskErrorDetails = {}) {
    super('data_unavailable', message, { paid: false, ...details });
  }
}

export class NotFoundError extends DeskError {
  constructor(message: string, details: DeskErrorDetails = {}) {
    super('not_found', message, { paid: false, ...details });
  }
}

export class UpstreamError extends DeskError {
  constructor(message: string, details: DeskErrorDetails = {}) {
    super('upstream', message, details);
  }
}

export class HttpError extends DeskError {
  constructor(message: string, details: DeskErrorDetails = {}) {
    super('http', message, details);
  }
}

/** A one-line, user-facing explanation of any thrown value. */
export function describeError(error: unknown): string {
  if (error instanceof DeskError) {
    const bits: string[] = [error.message];
    if (error.details.status) bits.push(`HTTP ${error.details.status}`);
    if (error.details.reason) bits.push(`reason: ${error.details.reason}`);
    if (error.charged) bits.push(`charged: yes${error.details.transaction ? ` (${error.details.transaction})` : ''}`);
    else if (error.kind !== 'config' && error.kind !== 'validation') bits.push('charged: no');
    return bits.join(' | ');
  }
  if (error instanceof Error) return error.message;
  return String(error);
}

/**
 * Turn a non-2xx HTTP answer into the right typed error.
 * `paid` tells us whether this response followed a settlement attempt.
 */
export function errorFromResponse(args: {
  status: number;
  url: string;
  body: unknown;
  paid: boolean;
  transaction?: string;
  retryAfterMs?: number;
}): DeskError {
  const { status, url, body, paid, transaction, retryAfterMs } = args;
  const serverMessage = extractErrorMessage(body);
  const details: DeskErrorDetails = { status, url, paid, body, transaction, retryAfterMs };

  if (status === 404) {
    return new NotFoundError(serverMessage ?? `No such resource: ${url}`, details);
  }
  if (status === 503) {
    const note = paid ? '' : ' You were not charged.';
    return new DataUnavailableError(
      serverMessage ? `${serverMessage}${note}` : `Blockchain IQ data is unavailable or stale (HTTP 503).${note}`,
      details,
    );
  }
  if (status === 402) {
    return new PaymentRequiredError(
      serverMessage ?? 'Payment required (HTTP 402). Pay the PAYMENT-REQUIRED header and retry.',
      details,
    );
  }
  if (status === 400 || status === 422) {
    return new ValidationError(serverMessage ?? `Rejected input (HTTP ${status}).`, details);
  }
  if (status === 429) {
    return new HttpError(serverMessage ?? 'Rate limited (HTTP 429). Back off and retry.', details);
  }
  if (status >= 500) {
    return new UpstreamError(serverMessage ?? `Blockchain IQ answered HTTP ${status}.`, details);
  }
  return new HttpError(serverMessage ?? `HTTP ${status} from ${url}.`, details);
}

export function extractErrorMessage(body: unknown): string | undefined {
  if (typeof body === 'string') {
    const text = body.trim();
    // An HTML error page is not a message: say nothing rather than dumping markup.
    if (text === '' || text.startsWith('<')) return undefined;
    return text.slice(0, 300);
  }
  if (typeof body === 'object' && body !== null) {
    const record = body as Record<string, unknown>;
    for (const key of ['error', 'message', 'detail', 'invalidMessage']) {
      const value = record[key];
      if (typeof value === 'string' && value.trim() !== '') return value.trim();
      if (typeof value === 'object' && value !== null) {
        const nested = extractErrorMessage(value);
        if (nested) return nested;
      }
    }
  }
  return undefined;
}
