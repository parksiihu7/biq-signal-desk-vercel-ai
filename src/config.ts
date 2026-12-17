/**
 * Environment configuration.
 *
 * Everything is optional except a wallet key, and the wallet key is only needed
 * for calls that actually pay. `biq doctor`, `biq catalog`, `biq quote` and the
 * live tests for free endpoints all run with no key at all.
 */

import { config as loadDotenv } from 'dotenv';
import { privateKeyToAccount } from 'viem/accounts';
import { z } from 'zod';
import { ConfigError } from './x402/errors';

export const SUPPORTED_NETWORKS = ['eip155:8453', 'eip155:137'] as const;
export type SupportedNetwork = (typeof SUPPORTED_NETWORKS)[number];

export const DEFAULT_BASE_URL = 'https://www.blockchainiq.co';

const envSchema = z.object({
  BIQ_BASE_URL: z.string().url().default(DEFAULT_BASE_URL),
  BIQ_PAY_NETWORK: z.enum(SUPPORTED_NETWORKS).default('eip155:8453'),
  BIQ_MAX_USD_PER_CALL: z.coerce.number().positive().max(1_000).default(0.25),
  BIQ_SESSION_BUDGET_USD: z.coerce.number().positive().max(10_000).default(0.2),
  BIQ_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(120_000).default(20_000),
  BIQ_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
  EVM_PRIVATE_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  BIQ_MODEL: z.string().default('gpt-4.1-mini'),
});

export interface DeskConfig {
  baseUrl: string;
  network: SupportedNetwork;
  maxUsdPerCall: number;
  sessionBudgetUsd: number;
  timeoutMs: number;
  retries: number;
  privateKey?: `0x${string}`;
  walletAddress?: `0x${string}`;
  openaiApiKey?: string;
  model: string;
}

let dotenvLoaded = false;

function ensureDotenv(): void {
  if (dotenvLoaded) return;
  dotenvLoaded = true;
  // Quietly load .env when present; real environment variables win.
  loadDotenv({ override: false, quiet: true });
}

/** True when the string looks like a 32-byte hex private key. */
export function isPrivateKey(value: string): value is `0x${string}` {
  return /^0x[0-9a-fA-F]{64}$/.test(value);
}

export interface LoadConfigOptions {
  env?: NodeJS.ProcessEnv;
  overrides?: Partial<Omit<DeskConfig, 'walletAddress'>>;
  /** Load .env from the working directory (default true). */
  loadEnvFile?: boolean;
}

export function loadConfig(options: LoadConfigOptions = {}): DeskConfig {
  if (options.loadEnvFile !== false) ensureDotenv();
  const env = options.env ?? process.env;
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigError(
      `Invalid environment: ${parsed.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('; ')}`,
    );
  }

  const raw = parsed.data;
  const merged = { ...raw, ...options.overrides } as typeof raw & Partial<DeskConfig>;

  let privateKey: `0x${string}` | undefined;
  let walletAddress: `0x${string}` | undefined;

  const candidate = merged.EVM_PRIVATE_KEY ?? merged.privateKey;
  if (candidate) {
    const value = candidate.trim();
    // The placeholder in .env.example is all zeroes: treat it as "not set".
    const isPlaceholder = /^0x0{64}$/.test(value);
    if (value !== '' && !isPlaceholder) {
      if (!isPrivateKey(value)) {
        throw new ConfigError(
          'EVM_PRIVATE_KEY must be a 0x-prefixed 32-byte hex private key (66 characters). Got something else.',
        );
      }
      privateKey = value;
      walletAddress = privateKeyToAccount(value).address;
    }
  }

  const config: DeskConfig = {
    baseUrl: stripTrailingSlash(merged.BIQ_BASE_URL ?? DEFAULT_BASE_URL),
    network: (merged.BIQ_PAY_NETWORK ?? 'eip155:8453') as SupportedNetwork,
    maxUsdPerCall: merged.BIQ_MAX_USD_PER_CALL ?? 0.25,
    sessionBudgetUsd: merged.BIQ_SESSION_BUDGET_USD ?? 0.2,
    timeoutMs: merged.BIQ_TIMEOUT_MS ?? 20_000,
    retries: merged.BIQ_RETRIES ?? 2,
    privateKey,
    walletAddress,
    openaiApiKey: (merged.OPENAI_API_KEY ?? '').trim() || undefined,
    model: merged.BIQ_MODEL ?? 'gpt-4.1-mini',
  };

  if (config.sessionBudgetUsd < 0.01) {
    // A budget below the cheapest paid call means no plan can run at all.
    process.emitWarning(
      `BIQ_SESSION_BUDGET_USD (${config.sessionBudgetUsd}) is below the cheapest paid call ($0.01); no paid call can be made.`,
    );
  }

  return config;
}

/** Throw a helpful error when a paid call is attempted without a wallet. */
export function requireWallet(config: DeskConfig): { privateKey: `0x${string}`; address: `0x${string}` } {
  if (!config.privateKey || !config.walletAddress) {
    throw new ConfigError(
      'No wallet configured. Put a funded, low-balance EVM private key in EVM_PRIVATE_KEY (see .env.example), ' +
        'or run a free command such as `biq quote /brief` / `biq free` to see the data flow without paying.',
    );
  }
  return { privateKey: config.privateKey, address: config.walletAddress };
}

export function stripTrailingSlash(url: string): string {
  return url.endsWith('/') ? url.slice(0, -1) : url;
}
