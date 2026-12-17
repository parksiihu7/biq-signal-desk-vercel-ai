/**
 * Money helpers.
 *
 * USDC has 6 decimals, and x402 quotes prices in atomic units ("10000" = $0.01).
 * Every comparison in this project happens in integer micro-USD so that budget
 * checks never suffer from float drift.
 */

export const USDC_DECIMALS = 6;
export const MICRO_USD = 1_000_000;

/** Convert an atomic token amount ("10000") into a number of US dollars (0.01). */
export function atomicToUsd(amountAtomic: string, decimals: number = USDC_DECIMALS): number {
  if (!/^\d+$/.test(amountAtomic)) {
    throw new Error(`Not an atomic integer amount: ${JSON.stringify(amountAtomic)}`);
  }
  const divisor = 10n ** BigInt(decimals);
  const value = BigInt(amountAtomic);
  const whole = value / divisor;
  const fraction = value % divisor;
  return Number(whole) + Number(fraction) / Number(divisor);
}

/** Convert a US dollar amount into atomic units, rounded to the nearest unit. */
export function usdToAtomic(usd: number, decimals: number = USDC_DECIMALS): string {
  if (!Number.isFinite(usd) || usd < 0) {
    throw new Error(`Not a usable USD amount: ${usd}`);
  }
  const scaled = Math.round(usd * 10 ** decimals);
  return BigInt(scaled).toString();
}

/** Integer micro-USD for exact budget arithmetic. */
export function toMicroUsd(usd: number): number {
  return Math.round(usd * MICRO_USD);
}

export function fromMicroUsd(micro: number): number {
  return micro / MICRO_USD;
}

/**
 * Format USD for humans and for the briefing.
 * Keeps cents exact ($0.01) and never shows more than 4 decimals.
 */
export function formatUsd(usd: number): string {
  const micro = toMicroUsd(usd);
  if (micro === 0) return '$0.00';
  if (micro % MICRO_USD === 0) return `$${(micro / MICRO_USD).toFixed(0)}`;
  if (micro % 10_000 === 0) return `$${(micro / MICRO_USD).toFixed(2)}`;
  if (micro % 100 === 0) return `$${(micro / MICRO_USD).toFixed(4)}`;
  return `$${(micro / MICRO_USD).toFixed(6).replace(/0+$/, '')}`;
}

/** Compact USD for large figures: $4.40B, $1.28M, -$1.64M, $12.50. */
export function formatUsdCompact(usd: number | null | undefined, signed = false): string {
  if (usd === null || usd === undefined || !Number.isFinite(usd)) return 'n/a';
  const abs = Math.abs(usd);
  const sign = usd < 0 ? '-' : signed && usd > 0 ? '+' : '';
  if (abs < 1_000) return `${sign}$${abs.toFixed(2)}`;
  return `${sign}$${formatCount(abs)}`;
}

/** Signed percentage, e.g. +2.41% / -0.30%. */
export function formatPct(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'n/a';
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(digits)}%`;
}

/** Compact large numbers: 4.4B, 702.1K, 1,204. */
export function formatCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'n/a';
  const abs = Math.abs(value);
  if (abs >= 1e12) return `${(value / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (abs >= 1e4) return `${(value / 1e3).toFixed(1)}K`;
  return value.toLocaleString('en-US', { maximumFractionDigits: 2 });
}
