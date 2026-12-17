import { describe, expect, it } from 'vitest';
import {
  atomicToUsd,
  formatCount,
  formatPct,
  formatUsd,
  fromMicroUsd,
  toMicroUsd,
  usdToAtomic,
} from '../../src/util/money';

describe('money', () => {
  it('converts atomic USDC into dollars without float drift', () => {
    expect(atomicToUsd('10000')).toBe(0.01);
    expect(atomicToUsd('50000')).toBe(0.05);
    expect(atomicToUsd('1')).toBe(0.000001);
    expect(atomicToUsd('1000000')).toBe(1);
    expect(atomicToUsd('123456789')).toBe(123.456789);
  });

  it('rejects non-integer atomic amounts', () => {
    expect(() => atomicToUsd('1.5')).toThrow(/atomic integer/);
    expect(() => atomicToUsd('')).toThrow(/atomic integer/);
  });

  it('round-trips dollars and atomic units', () => {
    expect(usdToAtomic(0.01)).toBe('10000');
    expect(usdToAtomic(0.05)).toBe('50000');
    expect(usdToAtomic(1)).toBe('1000000');
    expect(() => usdToAtomic(-1)).toThrow();
  });

  it('formats USD with cents kept exact', () => {
    expect(formatUsd(0)).toBe('$0.00');
    expect(formatUsd(0.01)).toBe('$0.01');
    expect(formatUsd(0.05)).toBe('$0.05');
    expect(formatUsd(0.1 + 0.2 - 0.3)).toBe('$0.00');
    expect(formatUsd(4.4e9)).toBe('$4400000000');
  });

  it('adds cents exactly in micro units', () => {
    let micro = 0;
    for (let i = 0; i < 10; i += 1) micro += toMicroUsd(0.01);
    expect(fromMicroUsd(micro)).toBe(0.1);
    expect(formatUsd(fromMicroUsd(micro))).toBe('$0.10');
  });

  it('formats percentages with a sign', () => {
    expect(formatPct(2.4123)).toBe('+2.41%');
    expect(formatPct(-0.3)).toBe('-0.30%');
    expect(formatPct(null)).toBe('n/a');
  });

  it('compacts large counts', () => {
    expect(formatCount(697438)).toBe('697.4K');
    expect(formatCount(4_404_196_677)).toBe('4.40B');
    expect(formatCount(1204)).toBe('1,204');
    expect(formatCount(null)).toBe('n/a');
  });
});
