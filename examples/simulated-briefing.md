<!--
  SIMULATED RUN — no wallet, no network, no money.
  Produced by `npm run demo:simulate` against the recorded PAYMENT-REQUIRED
  example payloads in test/fixtures. The transaction hashes below are
  placeholders; a real run writes real Base settlement hashes.
-->
# Blockchain IQ Signal Desk

_Thu, 17 Dec 2026 08:50:18 GMT · deterministic composer · source [blockchainiq.co](https://www.blockchainiq.co/api/x402/v1)_

> Market data and analysis, not investment advice. Every figure below carries the endpoint it came from.

## The read

**Regime — distribution.** Price down without a growing dollar base.

No divergence fired this run: the bought datasets agree with the price. 2 informational readings are below.

## Tape

| | 24h | 7d | 30d | Rank |
|---|---:|---:|---:|---:|
| **BTC** $82655 | +0.21% | -4.10% | -8.70% | 1 |

Source: [brief](https://www.blockchainiq.co/api/x402/v1/brief) · $0.01 · fetched 2026-12-17T08:50:18Z · BIQ Price, 2026-10-10T07:10:24.000Z

## Signals

### 🔵 info — Inflation re-accelerating: CPI inflation (y/y) at 3.4%

CPI inflation (y/y) rose 0.10pt to 3.4% (prior 3.3%, as of 2026-08-01). A rising print keeps the policy rate higher for longer, which caps how much multiple expansion crypto can borrow from the rates market.

- `macro.CPI inflation (y/y).value` = **3.4% (prior 3.3%)** ([source](https://www.blockchainiq.co/api/x402/v1/macro))

_Confidence: high._

### 🔵 info — 11 stablecoin blacklist actions in 30 days

Circle control events are a compliance thermometer: they rise when law-enforcement or sanctions pressure rises, and they are the main non-market risk for anyone holding USDC in a hot wallet.

- `stablecoins.blacklist.adds30d (summed)` = **11** ([source](https://www.blockchainiq.co/api/x402/v1/stablecoins))

_Confidence: high._

## Macro backdrop

| Indicator | Latest | Change | As of |
|---|---:|---:|---|
| CPI inflation (y/y) | 3.4% | +0.1 | 2026-08-01 |

Source: [macro](https://www.blockchainiq.co/api/x402/v1/macro) · $0.05 · fetched 2026-12-17T08:50:18Z

**Free dashboard — Macro and Rates** (Sources: Federal Reserve Bank of New York; Board of Governors of the Federal Reserve System (H.15, H.4.1); U.S. Bureau of Labor Statistics; U.S. Bureau of Economic Analysis; U.S. E…)

- **Policy rate corridor** — Target range, upper bound: 4.25% · Target range, lower bound: 4% · Effective federal funds rate: 4.14% (2026-12-15)
- **Yield curve spreads** — 10-year minus 2-year: 0.14% · 10-year minus 3-month: 0.47% (2026-12-14)
- **Inflation, year on year** — CPI, all items: 3.73% · CPI, excluding food and energy: 2.93% · PCE price index: 3.84% (2026-10-01)

Source: [freeDashboard](https://www.blockchainiq.co/api/x402/v1/free/dashboards/macro-and-rates) · free · fetched 2026-12-17T08:50:18Z — no payment required.

## Chain usage — Bitcoin network

| Metric | Latest | 7d |
|---|---:|---:|
| Transactions per week | 4.61M | -3.54% |
| Active addresses | 702.1K | +0.45% |

> **Transactions per week.** Weekly transactions have held between 4.5M and 5M since July; no sign of a demand shock either way.

Source: [network](https://www.blockchainiq.co/api/x402/v1/network/btc) · $0.03 · fetched 2026-12-17T08:50:18Z · refreshed 2026-10-09T20:13:21.316Z

## Dollar plumbing

| Chain | Token | Supply | 1d | 7d | 30d |
|---|---|---:|---:|---:|---:|
| base | USDC | $4.40B | +$12.78M | -$1.64M | +$165.95M |

7-day net issuance (base): cctpV1 +$106.10M · cctpV2 +$51.94M · gateway +$17.62M · unlabelled -$177.30M

Source: [stablecoins](https://www.blockchainiq.co/api/x402/v1/stablecoins) · $0.02 · fetched 2026-12-17T08:50:18Z

## Event risk

| Date | Time (ET) | Event | Category | Importance |
|---|---|---|---|---:|
| 2026-10-14 | 08:30 | Consumer Price Index (CPI) | Macro | ★★★ |

Source: [eventRisk](https://www.blockchainiq.co/api/x402/v1/event-risk?days=7&minImportance=2) · $0.05 · fetched 2026-12-17T08:50:18Z

## What this run cost

| # | Endpoint | Paid | Settlement |
|---|---|---:|---|
| pay_1 | `brief` | $0.01 | `0xsimulated00000000000000000000000000000000000000000000000000000001` |
| pay_2 | `stablecoins` | $0.02 | `0xsimulated00000000000000000000000000000000000000000000000000000002` |
| pay_3 | `network` | $0.03 | `0xsimulated00000000000000000000000000000000000000000000000000000003` |
| pay_4 | `macro` | $0.05 | `0xsimulated00000000000000000000000000000000000000000000000000000004` |
| pay_5 | `eventRisk` | $0.05 | `0xsimulated00000000000000000000000000000000000000000000000000000005` |

Total **$0.16** of a $0.20 budget · $0.04 unspent.

_Next call the budget skipped: **BTC research brief** at $0.05 — only $0.04 of the budget is left._

## What would change this view

- **Inflation re-accelerating: CPI inflation (y/y) at 3.4%** — The next print cooling by more than 0.2pt would flip this to a tailwind.
- **11 stablecoin blacklist actions in 30 days** — A quiet month (zero adds) would normalise this.

## Method

- Each paid call is a real x402 request: the desk reads the `PAYMENT-REQUIRED` header, checks it against its own spend caps, signs a USDC authorization, and retries with `PAYMENT-SIGNATURE`. The settlement hash in the table above is the on-chain receipt.
- Rules pair two independent datasets and only fire when both are present; missing data is reported, never filled in.
- No figure in this report is model-generated. The narrative layer may only describe the numbers in these tables.

> https://www.blockchainiq.co/api/x402/v1 · Market data and analysis, not investment advice.
