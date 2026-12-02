# BillSettle — Autonomous Payment Agent

**An Autonomous Financial Agent That Manages Payments From Detection to Settlement.**

Built from scratch for [ETHGlobal Agentic Markets 2026](https://ethglobal.com/events/agenticmarkets) (solo, Start from Scratch). Target prize: Hedera **Smartest DeFi Agent** ($7,000).

> Status: skeleton + Day 1 plan ready (Dec 2). Hacking starts Dec 4, 2026; submission due Dec 7, 2026 00:00 Bangkok.

## The idea

Most crypto billing systems wait for a human: someone creates the invoice, someone clicks pay, someone checks the receipt. BillSettle flips that — the **agent** owns the whole payment workflow:

```
bill arrives → agent reads it → agent analyses it → agent decides → agent pays → agent verifies
```

The difference is not the UI, not the blockchain, not a chatbot. It is **who initiates and who owns the decision**.

## Architecture

- **Intake:** web upload (primary, worldwide) + Telegram bot (receives bill images,
  sends owner notifications: paid / blocked / needs approval). LINE is
  deliberately NOT used — regional only, this product is global.
- **BillScope** (existing concept): reads a bill image/message, extracts amount, due date, payee.
- **BillSettle** (existing concept): on-chain payment execution and transaction verification.
- **Agent Loop** (new): receive → analyse → decide → execute → verify.
- **Policy Engine** (new): hard limits (2,000 THB/bill, 3,000 THB/day) PLUS smart
  decisions — behavioral baselines per payee, wallet-address-change fraud
  detection, risk scoring with explainable reasons, learning from owner feedback.
- **Signing Service** (new): the agent **never holds the private key**. Signing goes through a separate service that enforces policy a second time.

## Demo scenarios

- **A — Normal payment (AUTO EXECUTE):** bill 1,250 THB, within limit, payee on allowlist → agent pays on-chain, verifies the transaction, issues a receipt with tx hash.
- **B — Abnormal payment (BLOCKED):** bill 8,900 THB, over the 2,000 THB limit → policy engine refuses, **no transaction occurs**, owner is notified with the reason.

Proving the agent knows when to *stop* matters as much as proving it can act alone.

## Chain

Hedera testnet (single chain, no cross-chain routing — a 3-day build is not the place for a bridge aggregator). Audit trail of decisions published on HCS.

## Testnet

- Operator account: `0.0.11628718` — [HashScan testnet](https://hashscan.io/testnet/account/0.0.11628718)
- Balance at setup: 1,000 test HBAR (Dec 2, 2026)
- EVM address: `0x751c6fcad7989312ae63a233cb49ce818a710d7e`
- The operator private key lives in a file on the builder's own machine only. It is never committed, never pasted in chat, never in this repo.

## Setup

```bash
npm install
cp .env.example .env   # fill in HEDERA_OPERATOR_KEY from the key file on your machine
npm start
```

Requires Node.js 22+. Environment variables are loaded with Node's built-in `--env-file` (no dotenv dependency).

## Project layout

```
src/
  server.js          # entrypoint — starts the agent loop
  agent/loop.js      # Agent Loop: receive → analyse → decide → execute → verify (Day 1)
  policy/engine.js   # Policy Engine: limits, allowlist, risk rules (Day 1)
  signing/service.js # Signing Service: holds the key, signs only policy-approved txs (Day 1 interface, Day 2 live)
  billscope/extract.js # Bill extraction: amount, due date, payee (Day 2)
  billsettle/pay.js    # On-chain payment + tx verification on Hedera testnet (Day 2)
  audit/hcs.js         # Decision audit trail on HCS + receipts (Day 3)
demo/
  scenario-a.md      # normal 1,250 THB auto-execute — demo script
  scenario-b.md      # abnormal 8,900 THB blocked, zero tx — demo script
DAY1-PLAN.md         # Day 1 (Dec 4) detailed plan
```

## Plan

| Day | Work | Outcome |
| --- | --- | --- |
| Day 1 (Dec 4) | Agent Loop + Policy Engine | It can decide |
| Day 2 (Dec 5) | Connect BillScope + BillSettle | Real payment on testnet |
| Day 3 (Dec 6) | 2 scenarios + audit + demo | Demo ready to present |

## Definition of done

- [ ] Bill received without manual entry
- [ ] Agent decides from data + policy
- [ ] Real on-chain payment to a merchant wallet on testnet
- [ ] Abnormal bill refused with zero transactions
- [ ] Transaction hash + audit trail, verifiable afterwards
