# BillSettle — Autonomous Payment Agent

**An Autonomous Financial Agent That Manages Payments From Detection to Settlement.**

Built from scratch for [ETHGlobal Agentic Markets 2026](https://ethglobal.com/events/agenticmarkets) (solo, Start from Scratch). Target prize: Hedera **Smartest DeFi Agent** ($7,000).

> Status: scaffolding. Hacking starts Dec 4, 2026; submission due Dec 7, 2026 00:00 Bangkok.

## The idea

Most crypto billing systems wait for a human: someone creates the invoice, someone clicks pay, someone checks the receipt. BillSettle flips that — the **agent** owns the whole payment workflow:

```
bill arrives → agent reads it → agent analyses it → agent decides → agent pays → agent verifies
```

The difference is not the UI, not the blockchain, not a chatbot. It is **who initiates and who owns the decision**.

## Architecture

- **BillScope** (existing concept): reads a bill image/message, extracts amount, due date, payee.
- **BillSettle** (existing concept): on-chain payment execution and transaction verification.
- **Agent Loop** (new): receive → analyse → decide → execute → verify.
- **Policy Engine** (new): spending limits, allowlist, daily limits, risk rules.
- **Signing Service** (new): the agent **never holds the private key**. Signing goes through a separate service that enforces policy a second time.

## Demo scenarios

- **A — Normal payment (AUTO EXECUTE):** bill 1,250 THB, within limit, payee on allowlist → agent pays on-chain, verifies the transaction, issues a receipt with tx hash.
- **B — Abnormal payment (BLOCKED):** bill 8,900 THB, over the 2,000 THB limit → policy engine refuses, **no transaction occurs**, owner is notified with the reason.

Proving the agent knows when to *stop* matters as much as proving it can act alone.

## Chain

Hedera testnet (single chain, no cross-chain routing — a 3-day build is not the place for a bridge aggregator). Audit trail of decisions published on HCS.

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
