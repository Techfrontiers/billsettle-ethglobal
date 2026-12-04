# BillSettle — x402 Buyer Agent

**Software buys software. The agent is the customer.**

Built from scratch for [ETHGlobal Agentic Markets 2026](https://ethglobal.com/events/agenticmarkets) (solo, Start from Scratch). Target prize: Hedera **Smartest DeFi Agent** ($7,000).

> Status: **LIVE on Hedera testnet (Dec 4)** — the agent paid a real 0.01 HBAR and verified the receipt + the delivered goods (see Live demo below). Day 2 complete: Signing Service is a real separate process (own OS user `billsettle-signer`, HMAC-signed requests, one-time auth) + real seller agents over HTTP (DataHub on 28082, QuickData on 28083) + HCS audit trail on topic `0.0.11723178` (every decision + payment proof published) + 55 tests. Hacking opened Dec 4, 2026; submission due Dec 7, 2026 00:00 Bangkok.

## Live demo — verified Dec 4, 2026 (Hedera testnet)

Run `node src/server.js` (live mode; the Signing Service must be up). Real money, real receipts — no mocks.

- **S1 DataHub 0.01 HBAR → APPROVE / VERIFIED.** Paid 0.01 HBAR to DataHub (`0.0.1001`), receipt verified against the on-chain record, delivery verified (gold-price-report, 2026-12-04). Tx: `0.0.11628718@1796359123.253169082` — [HashScan](https://hashscan.io/testnet/transaction/0.0.11628718@1796359123.253169082). HCS audit seq 4.
- **S2 QuickData 0.08 HBAR → REJECT / BLOCKED** (OVER_LIMIT, NOT_IN_ALLOWLIST, STALE_GOODS). Zero transactions. HCS audit seq 5.
- **S3 DataHub 0.03 HBAR → REJECT / BLOCKED** (GOODS_MISMATCH). Zero transactions. HCS audit seq 6.

HCS audit topic: `0.0.11723178` (6 messages: the failed first live attempt + this verified run). Operator account: `0.0.11628718`. Tests: **55/55 pass**.

## The idea

Every crypto payment agent still waits for a human to be the customer. BillSettle flips that — the **agent itself buys**: it finds a seller agent, checks the offer against hard rules, pays in HBAR on Hedera testnet (x402-style pay-per-use), and verifies what it got. No human clicks buy.

```
order → agent finds seller → agent checks offer → agent decides
      → agent pays → agent verifies the goods
```

The difference is not the UI, not the blockchain, not a chatbot. It is **who the customer is** — and who can change the rules. The money sits in an account the code controls, the rules are written down and cannot be changed mid-flight, and every decision has a public receipt anyone can check. A trustworthy middleman anyone can build, without building a company.

## What the agent decides

The Policy Engine (`src/policy/engine.js`) is pure rules — no network, no keys. An LLM (DeepSeek v4-flash) may **explain** a decision afterwards; it can never change one.

Hard rules (REJECT, no appeal, no override — not even by the owner):

| Rule | Example |
| --- | --- |
| Per-purchase limit 0.05 HBAR | 0.08 HBAR offer → REJECT |
| Seller must be on the allowlist | QuickData (unlisted) → REJECT |
| Seller wallet must match the allowlist record | wallet changed → REJECT + owner alert |
| Goods must be from today | report dated yesterday → REJECT |
| Goods must match the order | ordered gold, offered crude oil → REJECT |
| Duplicate purchase | same id twice → idempotent no-op |

Adaptive rules (NEEDS_APPROVAL — a human decides):

- Daily automatic budget (0.5 HBAR) would be exceeded — an explicit owner
  approval overrides the adaptive rules for that one purchase, never a
  hard rule.
- Price ≥ 5× the seller's normal price.
- Risk score 30–69 (70–100 rejects).

The agent **never holds the private key**. Signing goes through a separate Signing Service that enforces the policy a second time, with one-time authorizations bound to the exact purchase.

## Demo scenarios

- **A — Good buy (AUTO EXECUTE):** DataHub (trusted) offers today's gold report for 0.01 HBAR → agent buys, pays on testnet, verifies, receipt with tx hash.
- **B — Bad offer (BLOCKED):** QuickData (unlisted) offers a stale report for 0.08 HBAR → policy refuses, **no transaction occurs**, owner is notified with the reason.
- **C — Trap (BLOCKED):** DataHub offers the right price — but the goods are a crude-oil report, not gold → refused. The agent reads what it is actually buying.

Proving the agent knows when to *stop* matters as much as proving it can act alone.

## Chain

Hedera testnet (single chain, no cross-chain routing — a 3-day build is not the place for a bridge aggregator). Audit trail of decisions published on HCS (topic `0.0.11723178`, wired Day 2).

## Testnet

- Operator account: `0.0.11628718` — [HashScan testnet](https://hashscan.io/testnet/account/0.0.11628718)
- Balance at setup: 1,000 test HBAR (Dec 2, 2026)
- EVM address: `0x751c6fcad7989312ae63a233cb49ce818a710d7e`
- The operator private key lives in `.secrets/hedera-operator-key` on the
  box (mode 600, owner `billsettle-signer`), placed by hand. It is never
  committed, never pasted in chat, never in this repo, never logged.

## Setup

```bash
npm install
npm test               # 55 tests, all passing — policy 9, loop 9, signing 5, scenarios 3, chain 8, signing-server 9, seller-endpoint 6, hcs 6 (no key, no network)
```

Requires Node.js 22+. No `.env` file is used anymore: the Signing Service
reads its secrets from files under `.secrets/` (see below).

## Day 2 architecture — separate processes, separate users

The agent never holds the private key. Signing runs in its own process
under its own OS user; the sellers are their own processes too. All
three talk HTTP on localhost only — nothing is exposed publicly.

| Process | User | Port | What it does |
| --- | --- | --- | --- |
| Signing Service (`src/signing/server.js`) | `billsettle-signer` | 28081 | One-time auth + HMAC check + (live) real Hedera transfer |
| Seller — DataHub (`src/seller/server.js`) | `billsettle-seller` | 28082 | x402 offer + delivery of the gold report (allowlisted) |
| Seller — QuickData (`src/seller/server.js`) | `billsettle-seller` | 28083 | x402 offer, stale + over budget (NOT allowlisted) |

One-time setup on the box (as root):

```bash
sudo bash scripts/setup-day2.sh   # users + .secrets + HMAC secret + systemd units + start
```

Secrets (never in git — `.secrets/` is gitignored):

- `.secrets/hmac-secret` — shared HMAC secret between the agent and the
  Signing Service, generated once by the setup script (mode 600, owner
  `billsettle-signer`). Every agent→signer request is HMAC-SHA256 signed
  (method + path + timestamp + nonce + body); the server rejects missing,
  stale (>5 min), tampered, or replayed requests with 401.
- `.secrets/hedera-operator-key` — the operator private key for
  `0.0.11628718`, placed **by hand** (mode 600, owner `billsettle-signer`).
  The loader accepts a `0x` prefix, surrounding whitespace, and extra
  lines — it takes the first line that looks like a 64-hex key. **If the
  file is missing, the signer still starts** and answers `/health`, but
  `/sign` refuses with `KEY_NOT_AVAILABLE` — no crash-loop, no fake
  success. The key value is never printed or logged anywhere.

Run the demo (needs the three services up):

```bash
npm start              # live HTTP mode: S1 buy / S2 blocked / S3 trap, over real HTTP
npm run start:mock     # Day 1 in-process mock mode (no services needed)
```

In mock mode the Signing Service returns a mock receipt (`mock: true`).
In live mode (systemd unit, `BILLSETTLE_MODE=live`) `/sign` submits a
real Hedera testnet transfer and returns the verified receipt with txId
and HashScan link. Live payment verified Dec 4, 2026 — S1 paid a real
0.01 HBAR (tx `0.0.11628718@1796359123.253169082`, HCS audit seq 4);
see Live demo above.

## HCS audit trail

Every terminal decision (APPROVE / REJECT / NEEDS_APPROVAL, with reason
codes) and every payment result is published to Hedera Consensus Service
topic `0.0.11723178` via the Signing Service's `POST /audit` endpoint
(HMAC-gated, same as signing). The topic id is read at runtime from
`.secrets/hcs-topic-id` — never hardcoded. The audit message is compact
(< 1024 bytes, the HCS limit) and carries the decision, the tx hash,
and the receipt status. A failed publish is logged and never changes
the purchase outcome. In mock mode the audit is recorded locally only.

## Project layout

```
src/
  server.js            # entrypoint — runs the live demo (mock with --mock)
  config.js            # demo parameters: limits, risk bands, timezone
  agent/loop.js        # Agent Loop: receive → analyse → decide → execute → verify
  policy/engine.js     # Policy Engine: hard rules + adaptive rules + risk score
  seller/registry.js   # Allowlist: trusted sellers + verified wallets + baselines
  seller/mock.js       # Mock seller agents + the 3 demo offers (Day 1)
  signing/service.js   # Signing Service: one-time auth, refusal behaviour (in-process core)
  signing/server.js    # Signing Service as a separate process: HTTP + HMAC + live executor
  signing/client.js    # Signing Service client (HMAC-signed requests, same interface)
  signing/hmac.js      # HMAC-SHA256 request signing + replay protection
  signing/keyfile.js   # Operator key file loader (0x prefix, whitespace, extra lines)
  seller/server.js     # Seller agent as a separate process: x402 offer + /goods delivery
  seller/client.js     # Seller client: fetch offer/goods + build purchase + verify delivery
  chain/pay.js         # Real HBAR transfer + record verification (live run Day 2)
  audit/log.js         # Append-only JSONL decision log
  audit/hcs.js         # HCS audit trail (live publish via the Signing Service)
  audit/client.js      # HCS audit client (HMAC-signed POST to the signer /audit)
  decision/explain.js  # LLM explainer (DeepSeek v4-flash), fallback to policy text
deploy/systemd/        # billsettle-signer + two seller units (installed by scripts/setup-day2.sh)
scripts/setup-day2.sh  # box setup: OS users + .secrets + HMAC secret + systemd units
test/
  policy.test.js       # Policy Engine rules (9 tests)
  loop.test.js         # Agent Loop, idempotency, owner approval, persistence (9 tests)
  signing.test.js      # Signing refusals (5 tests)
  scenarios.test.js    # End-to-end mock scenarios S1/S2/S3 (3 tests)
  chain.test.js        # Real payment module + record verification (8 tests)
  signing-server.test.js # Signing over real HTTP: HMAC, replay, one-time auth, live-no-key (9 tests)
  seller-endpoint.test.js # Seller over real HTTP: offers, variants, end-to-end (6 tests)
  hcs.test.js          # HCS audit: message format, topic file, /audit endpoint, loop audit (6 tests)
demo/
  scenario-a.md        # good buy — demo script
  scenario-b.md        # bad offer blocked — demo script
  scenario-c.md        # trap (wrong goods) blocked — demo script
docs/DAY1-PLAN-A.md    # Day 1 plan, adapted from bill-pay to buyer agent
DAY1-PLAN-v2.md        # superseded bill-pay plan (kept for history)
```

## Plan

| Day | Work | Outcome |
| --- | --- | --- |
| Day 1 (Dec 4) | Agent Loop + Policy Engine (buyer agent) | It can decide |
| Day 2 (Dec 4) | Separate Signing Service + HMAC + real seller endpoints | It can buy for real — live payment verified (0.01 HBAR, tx 0.0.11628718@1796359123.253169082) |
| Day 3 (Dec 6) | Demo video + submit (scenarios + HCS audit already verified live Dec 4) | Demo ready to present |

## Pivot note (Dec 4)

This repo started as a bill-payment agent (pay a shop's bills in stablecoin). On Dec 4 the direction changed to **A: x402 buyer agent** — the agent buys data/services itself — because that is the direction where the world actually looks different after it (the customer stops being human). The bill-pay plan (`DAY1-PLAN-v2.md`) and its skeleton modules were superseded; its invariants survived the pivot (hard limits, allowlist, wallet-change fraud check, agent never holds the key, idempotency, decision log) and were re-expressed in HBAR purchase terms in `docs/DAY1-PLAN-A.md`.

## Definition of done

- [x] Agent finds a seller and decides from the offer + policy (Day 2: real HTTP seller endpoint + Policy Engine)
- [x] Real on-chain HBAR payment to a seller wallet on testnet — S1 paid 0.01 HBAR to DataHub (0.0.1001), tx 0.0.11628718@1796359123.253169082, receipt VERIFIED
- [x] Bad offer refused with zero transactions — S2 (QuickData 0.08 HBAR) BLOCKED, 0.0.1002 balance unchanged, HCS seq 5
- [x] Wrong-goods trap refused with zero transactions — S3 (GOODS_MISMATCH) BLOCKED, no 0.03 HBAR transfer, HCS seq 6
- [x] Transaction hash + audit trail, verifiable afterwards — HashScan tx + HCS topic 0.0.11723178 seq 4–6
