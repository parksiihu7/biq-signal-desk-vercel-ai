/**
 * The x402 payment client itself.
 *
 * Kept separate from the HTTP client so it can be exercised offline: given a
 * parsed `PaymentRequired`, `createPaymentPayload` signs an EIP-3009
 * authorization locally, with no network call and no funds.
 */

import { x402Client } from '@x402/fetch';
import { ExactEvmScheme } from '@x402/evm';
import type { PrivateKeyAccount } from 'viem/accounts';
import type { Network } from '@x402/core/types';
import type { PaymentCreationContext } from '@x402/core/client';

export interface PaymentClientOptions {
  /** CAIP-2 network, e.g. "eip155:8453". */
  network: Network;
  /** A viem private-key account (address + signTypedData). */
  account: PrivateKeyAccount;
  /** Hard USD ceiling per payment, enforced by the SDK's spend controls. */
  maxUsdPerCall: number;
  /** Extra guard executed just before each payload is signed. */
  onBeforePayment?: (context: PaymentCreationContext) => Promise<void | { abort: true; reason: string }>;
}

export type PaymentClient = x402Client;

export function createX402Client(options: PaymentClientOptions): PaymentClient {
  const client = x402Client.fromConfig({
    schemes: [{ network: options.network, client: new ExactEvmScheme(options.account) }],
    // The SDK drops every advertised rail above this price before selection.
    spendControls: { maxAmountPerPayment: `$${options.maxUsdPerCall.toFixed(2)}` },
    // Prefer the cheapest advertised rail on the registered network.
    paymentRequirementsSelector: (_version, accepts) =>
      [...accepts].sort((a, b) => {
        const left = BigInt(a.amount);
        const right = BigInt(b.amount);
        return left < right ? -1 : left > right ? 1 : 0;
      })[0]!,
  });

  if (options.onBeforePayment) {
    client.onBeforePaymentCreation(options.onBeforePayment);
  }

  return client;
}
