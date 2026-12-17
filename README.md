# Blockchain IQ Signal Desk

A crypto research desk that **buys its own data** from the [Blockchain IQ x402 API](https://www.blockchainiq.co/api/x402/v1) with USDC, then writes an evidence-backed briefing in which **every number carries the endpoint, the timestamp and the settlement receipt** it came from.

Built for the *Blockchain IQ Happy Holidays Build Contest* (Vercel AI SDK slot): a Vercel AI SDK tool-calling agent that plans purchases under a budget instead of calling everything, and a deterministic composer that runs the same tools with no LLM at all.

```
                       ┌──────────────────────────── free, no wallet ────────────────────────────┐
  plan ──► quote ──►   │ catalog · free dashboards (Fed, curve, CPI, jobs, debt, balance sheet)   │
                       │ BTC network sample                                                      │
                       └─────────────────────────────────────────────────────────────────────────┘
        │
        ├──► budget check ($0.20 default, $0.25 per call) ──► refuse before signing anything
        │
        ▼
  buy (x402)  402 + PAYMENT-REQUIRED ──► EIP-3009 authorization (USDC) ──► PAYMENT-SIGNATURE
        │                                              │
        │                                              └──► PAYMENT-RESPONSE = on-chain receipt
        ▼
  signal engine   price × stablecoin supply · price × chain usage · macro · event window · dispersion
        │
        ▼
  briefing.md     regime · tape · signals with evidence · macro · chain · dollar plumbing · events
                  · cost & provenance ledger (tx hashes) · falsifiers
```

---

## What makes it an entry, not a wrapper

**1. It prices its own research.** Every tool is a paid endpoint with a known cost, and the plan is ordered by information per dollar: $0.01 market brief → $0.02 stablecoin supply → $0.03 chain activity → $0.05 macro → $0.05 event risk → $0.05 deep research. The agent gets a budget in its system prompt and a `check_budget` tool; the deterministic path buys cheapest-first and stops. A run that cannot afford the research brief says so and names the call it skipped.

**2. It buys data that can contradict itself.** The signal engine pairs independent measurements — price against dollar supply, price against chain usage, inflation against the curve — and fires only when both sides were bought. Divergence, not description, is the product.

**3. It proves where every number came from.** The report ends with a settlement ledger: endpoint, price, and the Base transaction hash of the x402 payment. Every signal cites `endpoint.field = value` with the source URL. If a dataset was not bought, the report says "not bought" instead of filling the gap.

**4. It cannot overspend.** Caps are enforced twice — once in the ledger before a payload is signed, once inside the x402 SDK's spend controls — and a payment that would exceed either cap is never signed. A refused call costs nothing.

**5. It fails honestly.** An empty wallet, a stale dataset (HTTP 503, never charged), a rejected settlement (`insufficient_funds`), a timeout and a 404 each produce a different, typed error, and the CLI says whether money moved.

---

## Quick start (5 minutes, no wallet needed)

```bash
git clone <this-repo> biq-signal-desk
cd biq-signal-desk
npm install

# 1. Environment and reachability (free)
npm run doctor

# 2. The resource list and the live price of one call (free)
npm run biq -- catalog --search macro
npm run demo:quote          # reads PAYMENT-REQUIRED for /brief, pays nothing

# 3. Free data end to end (free)
npm run demo:free

# 4. The deterministic briefing from free data only (free, no key, no wallet)
npm run brief:local -- --out -

# 5. The full pipeline against recorded payloads: plan, purchases, signals, receipts
npm run demo:simulate       # writes examples/simulated-briefing.md

# 6. The whole suite: unit + live free endpoints + 402 header parsing
npm test
```

`npm run doctor` on an unconfigured checkout prints:

```
  node              v22.14.0
  api root          https://www.blockchainiq.co
  pay network       eip155:8453
  per-call cap      $0.25
  session budget    $0.20
  wallet            not configured (paid calls unavailable)
  llm key           not set (use --local)
  catalog           reachable · 74 resources
  free sample       reachable · 575.5K tx on 2026-12-15
  paywall (/brief)  x402 v2 · $0.01 · rails base, solana, polygon
```

---

## The judge path: one paid call

The contest requires a real paid call. This is the whole of it:

```bash
cp .env.example .env
# put a funded Base wallet key in .env:
#   EVM_PRIVATE_KEY=0x…          (a dedicated, low-balance wallet)
#   BIQ_PAY_NETWORK=eip155:8453

npm run demo:paid
```

`npm run demo:paid` is `tsx src/cli.ts call /brief --yes`: it quotes `/brief`, signs a **$0.01 USDC** authorization, retries with `PAYMENT-SIGNATURE`, prints the data and then the settlement:

```
$ paying $0.01 USDC on base for https://www.blockchainiq.co/api/x402/v1/brief
✓ settled 0x… (tx hash on Base)
$ settled $0.01 · tx 0x… · network eip155:8453
```

That `tx` is the transaction hash the contest asks for.

Without `--yes` the same command only quotes and exits with code `2` — nothing is ever signed without an explicit flag:

```bash
npm run biq -- call /brief
# Price: $0.01 (cheapest rail) … Nothing paid. Re-run with --yes to pay $0.01.
```

### Then the full desk

```bash
# $0.16 of data on a $0.20 budget; writes runs/<timestamp>-briefing.md
npm run brief

# or with a model in the loop (needs OPENAI_API_KEY), e.g. a specific question
npm run biq -- brief --yes --agent -q "Is the BTC bid backed by new dollars?"
```

Both paths produce the same tables, signals and receipts. The agent only adds the prose.

---

## Budget, caps and consent

| Control | Env | Default | Effect |
|---|---|---|---|
| Per call | `BIQ_MAX_USD_PER_CALL` | `0.25` | A single payment above this is refused before signing (the SDK also filters the rail). |
| Session | `BIQ_SESSION_BUDGET_USD` | `0.20` | Sum of settled payments in this process; the plan stops when the next call no longer fits. |
| Consent | `--yes` | off | Any command that would spend prints terms and exits `2` without it. |
| Network | `BIQ_PAY_NETWORK` | `eip155:8453` | Base, or `eip155:137` for Polygon. Solana rails are advertised but not signed by this client. |
| Timeout | `BIQ_TIMEOUT_MS` | `20000` | Per HTTP request. |
| Retries | `BIQ_RETRIES` | `2` | Free requests only — never a request that carries a payment. |

A typical `npm run brief` buys five datasets for **$0.16**: brief $0.01, stablecoins $0.02, network $0.03, macro $0.05, event risk $0.05. The $0.05 research brief is skipped and named in the report as the next call the budget did not cover.

---

## CLI

```
npm run biq -- doctor                 environment, reachability, paywall (free)
npm run biq -- catalog [--search x]   the 74-resource list (free)
npm run biq -- free                   free dashboards + BTC sample digest (free)
npm run biq -- quote /brief           the 402 terms, without paying (free)
npm run biq -- plan [--budget 0.20]   what the desk would buy, at live prices (free)
npm run biq -- brief [--yes]          run the desk, write runs/<ts>-briefing.md
npm run biq -- call <path> [--yes]    one call; --yes actually pays
```

Options: `--budget <usd>`, `--local`, `--agent`, `-q/--question`, `--model`, `--steps`, `--json`, `--out <path|->`, `-v/--verbose`.

`--json` on `brief` returns the machine-readable briefing (regime, signals, receipts) for piping into anything else.

---

## Tests

```bash
npm test                 # 94 tests: unit + live free endpoints + 402 parsing
BIQ_SKIP_LIVE=1 npm test # offline: unit tests only
npm run test:unit
npm run test:live
RUN_PAYWALL=1 npm run test:live   # opt-in: one real payment attempt with a random unfunded wallet
```

What the suite covers:

- **x402 wire format** — the committed real `PAYMENT-REQUIRED` header from `/brief` decodes to x402 v2 with three rails at 10000 atomic each; malformed base64, missing rails and non-integer amounts are rejected.
- **Live free endpoints** — catalog (74 resources, 9 free), BTC sample with a recent `asOf`, three free dashboards, a dashboard's analyst reads, 404 on a bad slug.
- **Live paywall** — `/brief` answers 402 with a parseable header; every planned endpoint quotes at its catalog price; quoted `payTo` and asset match the catalog's Base rail; `/event-risk?days=500` still answers 402 (payment is gated before validation, which is why the client validates locally).
- **Offline signing** — a payment payload is created with no network: EIP-3009 authorization `from`/`to`/`value` match the quote, signature is 65 bytes, and the SDK refuses to build a payload above the per-call cap.
- **Spend control** — per-call and session caps refuse before signing; settled-only accounting; cents add exactly.
- **End-to-end against a fake x402 server** — free calls never send a payment header; a paid call sends exactly one signed request; a rejected settlement is `payment_rejected` and charges nothing; the composer stops at the budget, names the skipped call, and never pays twice for the same endpoint.
- **Report integrity** — the rendered briefing quotes only numbers present in the payloads, names missing datasets, and prints the receipt ledger.

`RUN_PAYWALL=1` is the honest end-to-end proof: with an empty random wallet the facilitator answers `insufficient_funds`, no transfer is submitted, and the client reports `payment_rejected` + `charged: no`. It is opt-in so a normal test run never touches a third-party facilitator.

---

## How the x402 exchange is handled

1. **Probe (free).** `GET` the endpoint without payment. Free endpoints answer `200`; paid ones answer `402` with a `PAYMENT-REQUIRED` header (base64 JSON, x402 v2).
2. **Quote.** Decode and validate it with zod: `x402Version`, `resource`, and `accepts[]` with `scheme`, `network`, `asset`, integer atomic `amount`, `payTo`. Build a USD price, sort rails cheapest-first, and pick the rail for `BIQ_PAY_NETWORK`.
3. **Check caps.** `SpendLedger.assertCanSpend()` compares the price in integer micro-USD against both caps. Failure throws `SpendLimitError` — nothing is signed.
4. **Sign.** `@x402/fetch` + `@x402/evm`'s `ExactEvmScheme` build an EIP-3009 `TransferWithAuthorization` locally (no gas, no on-chain call).
5. **Retry.** The same URL is requested again with `PAYMENT-SIGNATURE`. The facilitator verifies and settles; the response carries `PAYMENT-RESPONSE` with `success`, `transaction`, `payer`.
6. **Record.** The receipt (endpoint, network, atomic amount, tx hash) goes into the ledger and into the report.

Failures are classified by what they mean for the wallet: `payment_rejected` (signed, refused, **not charged**), `data_unavailable` (503 — Blockchain IQ says the figures are missing/stale and **you were not charged**), `upstream`/`timeout`/`network` (transport, retried only on free requests), `not_found`, `protocol` (the 402 could not be parsed), `spend_limit` (local refusal), `config`.

Details observed on the wire — including the exact rails, prices and the `bazaar` extension that publishes each endpoint's example payload — are in [`docs/PROTOCOL-NOTES.md`](docs/PROTOCOL-NOTES.md).

---

## Layout

```
src/
  cli.ts                commands, consent gate, exit codes
  config.ts             env parsing, wallet derivation (never prints the key)
  x402/
    client.ts           probe → quote → cap → pay → parse (BiqClient)
    payment-required.ts PAYMENT-REQUIRED decode + quote model
    paying.ts           x402Client construction (spend controls, rail selection)
    ledger.ts           session budget + receipts
    errors.ts           typed error taxonomy, "charged or not"
    retry.ts            free-request retry with Retry-After
  biq/
    registry.ts         endpoint specs + zod parameter validation (before payment)
    summarize.ts        payload → compact typed summary (one shape for model and renderer)
  desk/
    session.ts          one session: dedupe, budget, citations
    signals.ts          cross-dataset rules, severity, falsifiers, regime
    composer.ts         plan → buy → assemble (no LLM)
    tools.ts            Vercel AI SDK tools (priced, described for planning)
    agent.ts            generateText tool loop + narrative
  report/render.ts      markdown briefing
scripts/
  refresh-fixtures.mjs  re-record fixtures from the live API (free endpoints + 402 metadata)
  demo-from-fixtures.ts regenerates examples/simulated-briefing.md offline
test/
  unit/  live/  fixtures/
examples/
  simulated-briefing.md full output from recorded payloads (no wallet, no money)
  free-briefing.md      real output from free endpoints only
```

---

## No secrets

- `.gitignore` excludes `.env`, `*.pem`, `*.key`, `runs/`, `node_modules/`.
- `.env.example` ships a zeroed placeholder; `loadConfig()` treats `0x000…0` as "not configured".
- The key is only ever passed to viem's `privateKeyToAccount`; the CLI prints the **address**, never the key. Error messages never include the key.
- Tests generate throwaway keys at runtime; fixtures contain only public paywall metadata.

---

## Troubleshooting

| Symptom | Meaning | Fix |
|---|---|---|
| `payment_rejected … insufficient_funds` | Wallet has no USDC on the chosen rail | Fund it with a few USDC on Base (or switch to `eip155:137`). Nothing was charged. |
| `SpendLimitError … per call exceeds` | Price above `BIQ_MAX_USD_PER_CALL` | Raise the cap, or buy a cheaper endpoint. |
| `DataUnavailableError … not charged` | Blockchain IQ answered 503 (figures missing or >36h stale) | Retry later; the call was free. |
| `ConfigError: No wallet configured` | Paid call without `EVM_PRIVATE_KEY` | Add a key, or use `biq free` / `--local` for the free path. |
| `Payment already attempted` | A request already carried a signature | The client refuses to pay twice for one call; re-run the command instead. |
| `biq quote /brief` answers 200 | Endpoint became free | Nothing to do; the client simply uses the data. |

---

## License

MIT — see [LICENSE](LICENSE).

Market data and analysis from Blockchain IQ, not investment advice. Every figure in a briefing is reproduced from the API response it cites.

---

## Verified paid call (contest submission)

This repository was submitted to the *Blockchain IQ Happy Holidays Build Contest* in the **Vercel AI SDK** slot with one real paid call, run exactly as documented above (`npm run demo:paid`):

| | |
|---|---|
| Endpoint | `GET /api/x402/v1/brief` |
| Rail | Base mainnet (`eip155:8453`), USDC |
| Amount | 10 000 atomic = **$0.01 USDC** |
| Settlement | x402 v2, EIP-3009 `transferWithAuthorization`, facilitator-submitted |
| Transaction | [`0x2b091632c0f77348168bcb2bb7d178a7f894b44b99dd1e8a8d16dd46fcb0223a`](https://basescan.org/tx/0x2b091632c0f77348168bcb2bb7d178a7f894b44b99dd1e8a8d16dd46fcb0223a) |
| Payee | `0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e` (Blockchain IQ, as advertised in `PAYMENT-REQUIRED`) |

The response was a live market brief (`asOf` 2026-12-17T08:57:12Z) and the client printed the settlement receipt. The private key used for the run was supplied at runtime through `.env` and never committed; `.env` is removed after the run.
