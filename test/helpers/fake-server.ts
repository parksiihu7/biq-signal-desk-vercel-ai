/**
 * An in-process stand-in for blockchainiq.co.
 *
 * It reproduces the parts of the x402 handshake the client actually depends on:
 * 402 + PAYMENT-REQUIRED before payment, 200 + PAYMENT-RESPONSE after, and the
 * 402-with-reason a facilitator sends when settlement fails.
 */

export interface FakePaidEndpoint {
  amountAtomic: string;
  payload: unknown;
  /** Return a failing settlement instead of data. */
  reject?: boolean;
  rejectReason?: string;
  network?: string;
  payTo?: string;
  asset?: string;
}

export interface FakeServerOptions {
  free?: Record<string, unknown>;
  paid?: Record<string, FakePaidEndpoint>;
  /** Override the settle transaction per call index. */
  transactions?: string[];
}

export interface FakeServer {
  fetch: typeof globalThis.fetch;
  calls: { url: string; paid: boolean }[];
}

const BASE = 'https://www.blockchainiq.co';

const encode = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64');

export function makeFakeServer(options: FakeServerOptions): FakeServer {
  const calls: { url: string; paid: boolean }[] = [];
  let paidCount = 0;

  const fakeFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input as RequestInfo, init);
    const url = new URL(request.url);
    const path = url.pathname + url.search;
    const hasPayment = request.headers.has('payment-signature') || request.headers.has('x-payment');
    calls.push({ url: path, paid: hasPayment });

    const free = options.free?.[path];
    if (free !== undefined) {
      return new Response(JSON.stringify(free), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    const paid = options.paid?.[path];
    if (!paid) {
      return new Response(JSON.stringify({ error: `No such resource: ${path}` }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    }

    const network = paid.network ?? 'eip155:8453';
    const requirement = {
      x402Version: 2,
      error: paid.reject ? 'Payment required' : 'Payment required',
      resource: {
        url: `${BASE}${path}`,
        description: `Fake resource ${path}`,
        mimeType: 'application/json',
        serviceName: `Fake ${path}`,
        tags: ['test'],
      },
      accepts: [
        {
          scheme: 'exact',
          network,
          amount: paid.amountAtomic,
          asset: paid.asset ?? '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
          payTo: paid.payTo ?? '0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e',
          maxTimeoutSeconds: 300,
          extra: { name: 'USD Coin', version: '2' },
        },
      ],
    };

    if (!hasPayment) {
      return new Response(JSON.stringify({ error: 'Payment required.' }), {
        status: 402,
        headers: { 'content-type': 'application/json', 'payment-required': encode(requirement) },
      });
    }

    if (paid.reject) {
      return new Response(JSON.stringify({ error: 'Payment not accepted.' }), {
        status: 402,
        headers: {
          'content-type': 'application/json',
          'payment-required': encode({
            ...requirement,
            error: paid.rejectReason ?? 'insufficient_funds',
          }),
        },
      });
    }

    paidCount += 1;
    const transaction =
      options.transactions?.[paidCount - 1] ??
      `0x${String(paidCount).padStart(64, '0')}`;
    const settle = {
      success: true,
      transaction,
      network,
      payer: '0x1111111111111111111111111111111111111111',
      amount: paid.amountAtomic,
    };
    return new Response(JSON.stringify(paid.payload), {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'payment-response': encode(settle),
      },
    });
  };

  return { fetch: fakeFetch as typeof globalThis.fetch, calls };
}
