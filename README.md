# BillSettle — x402 Buyer Agent

**Software buys software. The agent is the customer.**

Built from scratch for [ETHGlobal Agentic Markets 2026](https://ethglobal.com/events/agenticmarkets) (solo, Start from Scratch). Target prize: Hedera **Smartest DeFi Agent** ($7,000).

> Status: Day 1 structure complete (Dec 4) — Agent Loop + Policy Engine + Signing boundary + mock sellers + 25 mock tests. Real payment module (`src/chain/pay.js`) written Dec 4, verified build-only (7 chain tests, no key, no network) — live run pending Day 2 (needs the operator key on the box). Hacking opened Dec 4, 2026; submission due Dec 7, 2026 00:00 Bangkok.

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

Hedera testnet (single chain, no cross-chain routing — a 3-day build is not the place for a bridge aggregator). Audit trail of decisions published on HCS (Day 3).

## Testnet

- Operator account: `0.0.11628718` — [HashScan testnet](https://hashscan.io/testnet/account/0.0.11628718)
- Balance at setup: 1,000 test HBAR (Dec 2, 2026)
- EVM address: `0x751c6fcad7989312ae63a233cb49ce818a710d7e`
- The operator private key lives in a file on the builder's own machine only. It is never committed, never pasted in chat, never in this repo.

## Setup

```bash
npm install
cp .env.example .env   # fill in HEDERA_OPERATOR_KEY from the key file on your machine (Day 2)
npm start              # runs the 3 mock scenarios (Day 1)
npm test               # 32 tests: 25 mock + 7 chain (build-only, no key, no network)
```

Requires Node.js 22+. Environment variables are loaded with Node's built-in `--env-file` (no dotenv dependency).

## Project layout

```
src/
  server.js            # entrypoint — runs the mock demo scenarios
  config.js            # demo parameters: limits, risk bands, timezone
  agent/loop.js        # Agent Loop: receive → analyse → decide → execute → verify
  policy/engine.js     # Policy Engine: hard rules + adaptive rules + risk score
  seller/registry.js   # Allowlist: trusted sellers + verified wallets + baselines
  seller/mock.js       # Mock seller agents + the 3 demo offers (Day 1)
  signing/service.js   # Signing Service: one-time auth, refusal behaviour (Day 1 mock, Day 2 live)
  chain/pay.js         # Real HBAR transfer + record verification (written Dec 4, live run Day 2)
  audit/log.js         # Append-only JSONL decision log
  audit/hcs.js         # Decision audit trail on HCS (Day 3)
  decision/explain.js  # LLM explainer (DeepSeek v4-flash), fallback to policy text
test/
  policy.test.js       # Policy Engine rules (8 tests)
  loop.test.js         # Agent Loop, idempotency, owner approval, persistence (8 tests)
  signing.test.js      # Signing refusals (5 tests)
  scenarios.test.js    # End-to-end mock scenarios S1/S2/S3 (3 tests)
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
| Day 2 (Dec 5) | Real seller endpoint + live HBAR payment on testnet | It can buy for real |
| Day 3 (Dec 6) | 3 scenarios + HCS audit + demo video | Demo ready to present |

## Pivot note (Dec 4)

This repo started as a bill-payment agent (pay a shop's bills in stablecoin). On Dec 4 the direction changed to **A: x402 buyer agent** — the agent buys data/services itself — because that is the direction where the world actually looks different after it (the customer stops being human). The bill-pay plan (`DAY1-PLAN-v2.md`) and its skeleton modules were superseded; its invariants survived the pivot (hard limits, allowlist, wallet-change fraud check, agent never holds the key, idempotency, decision log) and were re-expressed in HBAR purchase terms in `docs/DAY1-PLAN-A.md`.

## Definition of done

- [ ] Agent finds a seller and decides from the offer + policy
- [ ] Real on-chain HBAR payment to a seller wallet on testnet
- [ ] Bad offer refused with zero transactions
- [ ] Wrong-goods trap refused with zero transactions
- [ ] Transaction hash + audit trail, verifiable afterwards
