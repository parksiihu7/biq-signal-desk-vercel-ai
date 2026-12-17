import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildQuote,
  decodePaymentRequiredHeader,
  describeQuote,
  pickOption,
  quoteFromResponse,
} from '../../src/x402/payment-required';
import { ProtocolError } from '../../src/x402/errors';

const fixtures = path.join(__dirname, '..', 'fixtures');
const header = readFileSync(path.join(fixtures, 'payment-required-brief.txt'), 'utf8').trim();
const requiredJson = JSON.parse(readFileSync(path.join(fixtures, 'examples', 'brief.payment-required.json'), 'utf8'));

const encode = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64');

describe('x402 PAYMENT-REQUIRED parsing', () => {
  it('decodes the real /brief header captured from blockchainiq.co', () => {
    const required = decodePaymentRequiredHeader(header);
    expect(required.x402Version).toBe(2);
    expect(required.resource?.url).toMatch(/\/api\/x402\/v1\/brief$/);
    expect(required.accepts).toHaveLength(3);
    expect(required.accepts.map((accept) => accept.network)).toEqual([
      'eip155:8453',
      'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
      'eip155:137',
    ]);
    expect(required.accepts.every((accept) => accept.amount === '10000')).toBe(true);
    expect(required.accepts.every((accept) => accept.amount === '10000')).toBe(true);
  });

  it('turns the requirement into a USD quote with named rails', () => {
    const quote = buildQuote('https://www.blockchainiq.co/api/x402/v1/brief', decodePaymentRequiredHeader(header));
    expect(quote.priceUsd).toBe(0.01);
    expect(quote.priceAtomic).toBe('10000');
    expect(quote.options.map((option) => option.networkName)).toEqual(['base', 'solana', 'polygon']);
    expect(quote.options.every((option) => option.assetSymbol === 'USDC')).toBe(true);
    expect(quote.options[0]?.payTo).toBe('0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e');
    expect(quote.validitySeconds).toBe(300);
    expect(quote.resource.serviceName).toBeTruthy();
  });

  it('picks the rail for the configured network', () => {
    const quote = buildQuote('https://www.blockchainiq.co/api/x402/v1/brief', decodePaymentRequiredHeader(header));
    expect(pickOption(quote, 'eip155:8453')?.networkName).toBe('base');
    expect(pickOption(quote, 'eip155:137')?.networkName).toBe('polygon');
    expect(pickOption(quote, 'eip155:1')).toBeUndefined();
  });

  it('accepts a plain JSON header as well as base64', () => {
    const decoded = decodePaymentRequiredHeader(JSON.stringify(requiredJson));
    expect(decoded.accepts[0]?.amount).toBe('10000');
  });

  it('rejects an empty header', () => {
    expect(() => decodePaymentRequiredHeader('   ')).toThrow(ProtocolError);
  });

  it('rejects base64 that is not JSON', () => {
    expect(() => decodePaymentRequiredHeader(Buffer.from('not json').toString('base64'))).toThrow(/not JSON|neither/);
  });

  it('rejects a requirement with no rails', () => {
    const broken = { ...requiredJson, accepts: [] };
    expect(() => decodePaymentRequiredHeader(encode(broken))).toThrow(/no payment rails/);
  });

  it('rejects a requirement whose amount is not an integer', () => {
    const broken = {
      ...requiredJson,
      accepts: [{ ...requiredJson.accepts[0], amount: '0.01' }],
    };
    expect(() => decodePaymentRequiredHeader(encode(broken))).toThrow(/atomic units/);
  });

  it('sorts rails cheapest first regardless of server order', () => {
    const expensiveFirst = {
      ...requiredJson,
      accepts: [
        { ...requiredJson.accepts[0], amount: '50000' },
        { ...requiredJson.accepts[2], amount: '10000' },
      ],
    };
    const quote = buildQuote('https://example.test/x', decodePaymentRequiredHeader(encode(expensiveFirst)));
    expect(quote.priceUsd).toBe(0.01);
    expect(quote.options[0]?.amountAtomic).toBe('10000');
  });

  it('reads a quote off a Response and returns null for non-402s', () => {
    const response = new Response('{}', {
      status: 402,
      headers: { 'payment-required': header },
    });
    const quote = quoteFromResponse(response, 'https://www.blockchainiq.co/api/x402/v1/brief');
    expect(quote?.priceUsd).toBe(0.01);

    const ok = new Response('{}', { status: 200 });
    expect(quoteFromResponse(ok, 'https://x.test')).toBeNull();

    const bare402 = new Response('{}', { status: 402 });
    expect(quoteFromResponse(bare402, 'https://x.test')).toBeNull();
  });

  it('describes a quote in human terms', () => {
    const quote = buildQuote('https://www.blockchainiq.co/api/x402/v1/brief', decodePaymentRequiredHeader(header));
    const text = describeQuote(quote);
    expect(text).toContain('$0.01');
    expect(text).toContain('base');
    expect(text).toContain('300s');
  });
});
