# Blockchain IQ Signal Desk

_Thu, 17 Dec 2026 08:47:44 GMT · deterministic composer · source [blockchainiq.co](https://www.blockchainiq.co/api/x402/v1)_

> Market data and analysis, not investment advice. Every figure below carries the endpoint it came from.

## The read

**Regime — unclassified.** Not enough data bought this run to name a regime.

Only free endpoints were used this run. No paid dataset was bought, so no cross-dataset rule could fire — this report is context, not a call.

## Signals

### 🔵 info — Not bought this run: market brief (price moves and 48h flags), stablecoin supply, chain usage, macro indicators, scheduled events

Each missing dataset is a rule that could not fire. Raise --budget to close the gap; the plan in the header shows the next cheapest call.

_Confidence: high._

## Macro backdrop

**Free dashboard — Macro and Rates** (Sources: Federal Reserve Bank of New York; Board of Governors of the Federal Reserve System (H.15, H.4.1); U.S. Bureau of Labor Statistics; U.S. Bureau of Economic Analysis; U.S. E…)

- **Policy rate corridor** — Target range, upper bound: 4.25% · Target range, lower bound: 4% · Effective federal funds rate: 4.14% (2026-12-15)
- **Treasury yield curve now and earlier** — 1-month Treasury: 4.29% · 3-month Treasury: 4.39% · 2-year Treasury: 4.72% (2026-12-14)
- **Yield curve spreads** — 10-year minus 2-year: 0.14% · 10-year minus 3-month: 0.47% (2026-12-14)
- **Inflation, year on year** — CPI, all items: 3.73% · CPI, excluding food and energy: 2.93% · PCE price index: 3.84% (2026-10-01)
- **Unemployment rate** — Unemployment rate: 4% (2026-11-01)
- **Federal debt outstanding** — Total public debt outstanding: $40.81T · Held by the public: $33.04T · Intragovernmental holdings: $7.77T (2026-12-14)

Source: [freeDashboard](https://www.blockchainiq.co/api/x402/v1/free/dashboards/macro-and-rates) · free · fetched 2026-12-17T08:47:42Z — no payment required.

## Bitcoin network (free sample)

2026-12-15: 575.5K transactions, 697.4K active addresses, 3.14696911 BTC in fees.

Source: [sample](https://www.blockchainiq.co/api/x402/v1/sample) · free · fetched 2026-12-17T08:47:43Z · no payment required

## What this run cost

No payment was made: this run used free endpoints only.

_Next call the budget skipped: **Market brief** at $0.01 — no wallet configured._

## What would change this view

- **Not bought this run: market brief (price moves and 48h flags), stablecoin supply, chain usage, macro indicators, scheduled events** — Buying the missing endpoints and re-running removes this line.

## Method

- Each paid call is a real x402 request: the desk reads the `PAYMENT-REQUIRED` header, checks it against its own spend caps, signs a USDC authorization, and retries with `PAYMENT-SIGNATURE`. The settlement hash in the table above is the on-chain receipt.
- Rules pair two independent datasets and only fire when both are present; missing data is reported, never filled in.
- No figure in this report is model-generated. The narrative layer may only describe the numbers in these tables.

> https://www.blockchainiq.co/api/x402/v1 · Market data and analysis, not investment advice.
