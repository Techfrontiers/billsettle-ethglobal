# Day 1 Plan — Direction A (x402 buyer agent)

**Date:** Dec 4, 2026 (Day 1 of ETHGlobal Agentic Markets; hacking opened 00:00, submission due Dec 7 00:00 Bangkok)
**Target outcome:** By end of Day 1, the agent can receive a seller's offer, evaluate it against enforceable rules, explain its decision, remember owner feedback, and produce a persistent decision trail. **No live chain transactions on Day 1.**

This plan adapts `DAY1-PLAN-v2.md` (bill-pay frame) to Direction A. The
invariants survived the pivot; only the domain changed.

## 0. What changed in the pivot (bill-pay → buyer agent)

| Bill-pay (superseded) | Buyer agent (A) |
| --- | --- |
| Bill arrives (image/message) | Seller offers goods (x402-style) |
| Payee on allowlist | Seller on allowlist |
| Amount in THB, per-bill limit 2,000 | Price in HBAR, per-purchase limit 0.05 |
| Daily limit 3,000 THB | Daily auto limit 0.5 HBAR |
| Due date in the past → reject | Goods not from today → reject (STALE_GOODS) |
| Amount/payee mismatch | Goods don't match the order → reject (GOODS_MISMATCH) |
| Payee wallet changed → reject + alert | Seller wallet changed → reject + alert |
| Owner approves a bill | Owner approves a purchase (adaptive rules only) |
| BillScope reads the bill | Seller endpoint offers the goods (Day 2) |

Kept unchanged: agent never holds the private key; Signing Service enforces
policy a second time with one-time authorizations; idempotency (same purchase
never pays twice, including after restart); atomic persistent store; decision
log as the basis of the Day 3 HCS audit trail; VERIFIED only on a real receipt
(mock receipts are explicitly marked `mock: true`).

## 1. Locked product decisions

- **Chain:** Hedera testnet only. HBAR only. No cross-chain routing.
- **Seller:** Day 1 uses mock sellers (DataHub trusted, QuickData untrusted).
  Day 2 connects a real seller endpoint; the offer shape stays the same.
- **Automatic daily spending limit:** **0.5 HBAR/day**.
- **Hard per-purchase limit:** **0.05 HBAR**. Over it → REJECT; ordinary owner
  feedback cannot override it.
- **Decision model:** DeepSeek v4-flash explains decisions (tested Dec 4:
  3/3 correct, 2–4 s, ~$0.00006/call). It never decides — the Policy Engine
  does. With no API key, the engine's own explanation is used.
- **Day 1:** mock offers only; no live signing, payment, seller endpoint, or
  HCS publishing.

## 2. Modules (all built on Day 1)

- `src/config.js` — limits, risk bands, timezone, operator account.
- `src/policy/engine.js` — `evaluate(purchase, context)` → verdict, risk
  score, reasons, explanation. 7 immutable rules + daily budget + price
  anomaly + risk bands + owner-feedback separation.
- `src/agent/loop.js` — state machine RECEIVED → ANALYSED → DECIDED →
  BLOCKED | PENDING_APPROVAL | AUTHORIZED → EXECUTING → VERIFIED | FAILED.
  Idempotency, budget reservation, owner approval (adaptive rules only),
  atomic persistent store (`data/state.json`).
- `src/seller/registry.js` — allowlist + verified wallets + baselines.
- `src/seller/mock.js` — mock sellers and the 3 demo offers.
- `src/signing/service.js` — one-time authorizations, refusal behaviour.
  No key loaded on Day 1.
- `src/chain/pay.js` — real payment module (written Dec 4, closing Work 1): builds the exact approved transfer, submits via the Signing Service's client, waits for the receipt, then verifies the transaction RECORD (right wallet, right amount, right direction). Live run is Day 2 — it has never submitted anything yet.
- `src/audit/log.js` + `src/audit/hcs.js` — JSONL decision log; HCS publish
  interface for Day 3.
- `src/decision/explain.js` — DeepSeek explainer with policy-text fallback.
- `src/server.js` — runs the 3 mock scenarios.

## 3. Required Day 1 tests (32: 25 mock + 7 chain build-only)

Policy Engine (9): over-limit reject; daily-limit hold; unknown seller
reject; invalid purchase reject; 5× price anomaly hold; wallet-change
reject; feedback cannot override the hard limit; reservation counts
against the daily budget; English descriptions (gold approves, crude oil
refuses).

Agent Loop (8): normal purchase approves end-to-end; duplicate is an
idempotent no-op; previously approved pattern may approve again; wallet
change after approval still rejects; two purchases cannot exceed the
daily limit together; restart keeps feedback and history; rejected
purchase is BLOCKED with zero signing calls; owner approval overrides
the daily limit but never a hard rule.

Signing Service (5): expired / reused / wallet-mismatch / amount-mismatch /
unknown authorization refused; non-APPROVE decision gets no authorization.

End-to-end scenarios (3): S1 good buy approves; S2 bad offer refuses with
zero transactions; S3 wrong-goods trap refuses.

Acceptance criteria:

- [ ] `npm test` passes all mock cases.
- [ ] Tests assert that blocked/rejected cases make zero signing calls.
- [ ] Tests assert no purchase can spend beyond the daily automatic limit
      without explicit owner approval.
- [ ] Decision log explains every verdict with stable reason codes.
- [ ] Restarting the app does not erase owner feedback or seller history.

## 4. Day 1 non-goals

- No live Hedera transaction or signing.
- No real seller endpoint (Day 2).
- No web upload or Telegram bot (Day 2).
- No HCS publishing (Day 3).
- No cross-chain, bridge, or chain-selection optimizer.
- No AI model training. Day 1 learning means persistent, bounded owner
  feedback and seller-baseline updates.
- No dashboard polish or demo video.

## 5. End-of-day Definition of Done

- [ ] Agent processes mock offers end-to-end and reaches correct terminal states.
- [ ] Policy Engine enforces immutable rules and the 0.5 HBAR daily limit.
- [ ] Seller baseline and owner feedback persist across restarts.
- [ ] Wallet-change fraud signal always blocks and alerts.
- [ ] Signing Service refuses any missing, expired, reused, or mismatched authorization.
- [ ] All tests pass; rejected paths produce zero signing calls and zero transactions.
- [ ] Decision log is ready to become the basis of the Day 3 HCS audit trail.
- [ ] Changes are committed and pushed to `main`.
