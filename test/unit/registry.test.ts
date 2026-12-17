import { describe, expect, it } from 'vitest';
import { ENDPOINTS, buildPath, getSpec } from '../../src/biq/registry';
import { ValidationError } from '../../src/x402/errors';

describe('endpoint registry', () => {
  it('builds parameter-free paths', () => {
    expect(buildPath(ENDPOINTS.brief, {})).toBe('/api/x402/v1/brief');
    expect(buildPath(ENDPOINTS.macro, undefined)).toBe('/api/x402/v1/macro');
  });

  it('fills path parameters', () => {
    expect(buildPath(ENDPOINTS.network, { chain: 'btc' })).toBe('/api/x402/v1/network/btc');
    expect(buildPath(ENDPOINTS.research, { coin: 'bitcoin' })).toBe('/api/x402/v1/research/bitcoin');
    expect(buildPath(ENDPOINTS.dashboardPanel, { slug: 'bitcoin-network', panel: 'active-addresses' })).toBe(
      '/api/x402/v1/dashboards/bitcoin-network/active-addresses',
    );
  });

  it('applies query defaults', () => {
    expect(buildPath(ENDPOINTS.eventRisk, {})).toBe('/api/x402/v1/event-risk?days=7&minImportance=1');
    expect(buildPath(ENDPOINTS.stablecoinHistory, {})).toBe(
      '/api/x402/v1/stablecoins/history?chain=ethereum&token=USDC&days=30',
    );
  });

  it('rejects parameters BIQ would only refuse after payment', () => {
    expect(() => buildPath(ENDPOINTS.eventRisk, { days: 500 })).toThrow(ValidationError);
    expect(() => buildPath(ENDPOINTS.eventRisk, { days: 5, minImportance: 9 })).toThrow(ValidationError);
    expect(() => buildPath(ENDPOINTS.network, { chain: 'BTC!' })).toThrow(ValidationError);
    expect(() => buildPath(ENDPOINTS.freeDashboard, { slug: 'not-a-dashboard' })).toThrow(ValidationError);
    expect(() => buildPath(ENDPOINTS.research, {})).toThrow(ValidationError);
  });

  it('marks free endpoints as free and prices the paid ones', () => {
    const free = Object.values(ENDPOINTS).filter((spec) => spec.free).map((spec) => spec.id);
    expect(free).toContain('sample');
    expect(free).toContain('freeDashboard');
    expect(ENDPOINTS.brief.listPriceUsd).toBe(0.01);
    expect(ENDPOINTS.macro.listPriceUsd).toBe(0.05);
  });

  it('throws on an unknown endpoint id', () => {
    expect(() => getSpec('nope' as never)).toThrow(ValidationError);
  });
});
