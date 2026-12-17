# x402 wire notes — Blockchain IQ, observed 2026-12-17

Everything here was observed directly from `https://www.blockchainiq.co` on
2026-12-17 (KST). It is recorded because the client's behaviour depends on these
details, and because the catalog is the only place they are documented.

## 1. The catalog

`GET /api/x402/v1` → `200`, JSON:

```json
{
  "x402Version": 2,
  "network": "eip155:8453",
  "networkName": "base",
  "asset": "USDC",
  "paymentRails": [
    { "network": "eip155:8453", "networkName": "base",    "payTo": "0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e" },
    { "network": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", "networkName": "solana", "assetAddress": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "payTo": "HJF8qQWbgwHM3yzVSnsGDupTaZ2mfpjwwyzUfgqwvZUu" },
    { "network": "eip155:137",  "networkName": "polygon", "assetAddress": "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", "payTo": "0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e" }
  ],
  "priceClasses": { "P3": "$0.01", "P2": "$0.02", "P6": "$0.03", "P5": "$0.05", … },
  "data": [ { "id": "brief", "method": "GET", "path": "/api/x402/v1/brief", "price": "$0.01", … }, … ]
}
```

- **74 resources**, 9 of them free: catalog, `sample`, `free/dashboards`,
  `free/dashboards/{slug}`, `oracle/keys`, `oracle/log/{day}`, `research`,
  `reports`, `dispatch`.
- Base and Polygon share one `payTo`; Solana has its own (plus a `feePayer` in
  each payment requirement's `extra`).
- Prices range $0.01–$990.00. The desk's plan stays in the $0.01–$0.05 band.

## 2. The paywall

`GET /api/x402/v1/brief` without payment → `402`, body:

```json
{ "error": "Payment required. Pay the PAYMENT-REQUIRED header with an x402 client and retry.",
  "catalog": "https://www.blockchainiq.co/api/x402/v1", "price": "$0.01" }
```

and the `PAYMENT-REQUIRED` response header, base64 of:

```json
{
  "x402Version": 2,
  "error": "Payment required",
  "resource": {
    "url": "https://www.blockchainiq.co/api/x402/v1/brief",
    "description": "Market brief in one parameter-free call … $0.01 per call. Blockchain IQ.",
    "mimeType": "application/json",
    "serviceName": "Crypto Market Brief for Agents",
    "tags": ["crypto", "market-brief", "event-risk", "macro", "trading"]
  },
  "accepts": [
    { "scheme": "exact", "network": "eip155:8453", "amount": "10000",
      "asset": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      "payTo": "0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e",
      "maxTimeoutSeconds": 300, "extra": { "name": "USD Coin", "version": "2" } },
    { "scheme": "exact", "network": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", "amount": "10000",
      "asset": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      "payTo": "HJF8qQWbgwHM3yzVSnsGDupTaZ2mfpjwwyzUfgqwvZUu",
      "maxTimeoutSeconds": 300, "extra": { "feePayer": "BENrLoUbndxoNMUS5JXApGMtNykLjFXXixMtpDwDR9SP" } },
    { "scheme": "exact", "network": "eip155:137", "amount": "10000",
      "asset": "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359",
      "payTo": "0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e",
      "maxTimeoutSeconds": 300, "extra": { "name": "USD Coin", "version": "2" } }
  ],
  "extensions": { "bazaar": { "info": { "input": {…}, "output": { "type": "json", "example": {…} } }, "schema": {…} } }
}
```

Notes that shaped the implementation:

- `amount` is an **integer string in atomic units** (USDC has 6 decimals, so
  `10000` = $0.01). The desk converts via `BigInt` and does all budget maths in
  integer micro-USD.
- `PAYMENT-REQUIRED` is exposed through CORS (`access-control-expose-headers`),
  so browser-based x402 clients can read it too.
- `cache-control: no-store` on 402 responses: never cache a quote.
- The response also advertises the accepted request header names:
  `Content-Type, PAYMENT-SIGNATURE, X-PAYMENT, X-BIQ-Partner`.
- The `bazaar` extension publishes an **example payload** for every paid
  endpoint. The desk's fixtures are these examples — which is why the renderer
  and signal engine are tested against the real shapes without a single payment.

## 3. Payment-gated before validation

`GET /api/x402/v1/event-risk?days=500` (invalid) and
`GET /api/x402/v1/network/notachain` (invalid) both answer **402**, not 400.
Parameter validation happens after payment. Consequence, and the reason
`src/biq/registry.ts` exists: the client validates every parameter with zod
against the catalog's documented ranges *before* it pays. `?days=1..90`,
`minImportance=1|2|3`, free dashboard slugs, `chain` symbol shape, `coin` slug
shape.

## 4. Free endpoints and "not charged"

- `GET /api/x402/v1/sample` → `200`, Bitcoin's latest UTC day
  (`transactions`, `activeAddresses`, `fees` each `{ value, unit, basis }`),
  refreshed hourly; a `503` means the figures are missing or more than 3 days old.
- `GET /api/x402/v1/free/dashboards` → 3 dashboards: `macro-and-rates`,
  `sanctions-and-freezes`, `stablecoin-peg-and-rlusd`.
- `GET /api/x402/v1/free/dashboards/macro-and-rates` → 13 panels (~170 KB):
  policy-rate corridor, Treasury curve, curve spreads, real/nominal 10y,
  inflation, unemployment, payrolls, claims, federal debt, deficit, Fed
  operations, repo volumes, Fed balance sheet — each with `analyst_read`.
- Unknown slug → `404` with a human sentence
  (`"No free dashboard with slug 'nope'. …"`).
- Several paid endpoints document a **503 without charge** when the underlying
  snapshot is stale (`stablecoins`: >36h; `market-cap`; `analyst-pack`). The
  client reports this as `data_unavailable` and explicitly says "You were not
  charged."

## 5. Settlement

After a request carrying `PAYMENT-SIGNATURE`, a successful answer returns
`PAYMENT-RESPONSE` (base64 JSON): `{ success, transaction, network, payer, amount }`.
The desk records that hash as the receipt and prints it in the briefing's cost
ledger. A refused payment returns `402` again with `PAYMENT-REQUIRED.error`
carrying the reason — observed: `insufficient_funds: contract call failed:
unable to call contract: execution reverted` for an unfunded wallet. No transfer
is submitted in that case.

## 6. What this client does not do

- Solana rails: advertised, parsed, displayed, but not signed (no SPL signer dependency).
- `upto`, `permit2`, `batch-settlement`, `auth-capture` schemes: the desk uses `exact` (EIP-3009) only.
- Endpoints above `BIQ_MAX_USD_PER_CALL` ($0.25 by default): quoted and listed, never bought.
