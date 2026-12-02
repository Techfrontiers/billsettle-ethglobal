# Day 1 Plan v2 — Agent Loop + Adaptive Policy Engine

**Project:** BillSettle — Autonomous Payment Agent  
**Date:** Dec 4, 2026  
**Target outcome:** By end of Day 1, the agent can receive mock bills, evaluate them against enforceable security rules and merchant behaviour, explain its decision, remember owner feedback, and produce a persistent decision trail. **No live chain transactions on Day 1.**

This is the implementation-ready revision of `DAY1-PLAN.md`. It preserves the agreed product scope while tightening policy boundaries, signing isolation, state handling, and test coverage.

## 0. Locked product decisions

- **Chain:** Hedera testnet only. No cross-chain routing.
- **Intake:** web upload is primary; Telegram bot is secondary for bill images and owner notifications. Use a bot token only. No personal Telegram-account access. No LINE intake.
- **Automatic daily spending limit:** **3,000 THB/day**.
- **Hard per-bill limit:** **2,000 THB/bill**. A bill above this limit is rejected; ordinary owner feedback cannot override it.
- **Merchant payment:** pay to the merchant's on-chain wallet address. A successful chain transaction proves transfer to that address, not that an external utility/provider has credited an account.
- **Security boundary:** the agent never receives or reads the private key. A separate Signing Service enforces authorization again before signing.
- **Day 1:** mock bills only; no live signing, payment, intake integrations, or HCS publishing.

## 1. Day 1 priorities

### Morning setup

- [ ] Choose one build environment and use it for the day.
- [ ] Clone `Techfrontiers/billsettle-ethglobal` and run `npm install`.
- [ ] Copy `.env.example` to `.env` only if needed for local configuration. Never commit secrets or paste private keys into chat.
- [ ] Perform a read-only Hedera testnet account/balance query to confirm SDK connectivity. Send zero transactions.
- [ ] Confirm the existing test command and repository scripts before adding new ones.

### 1.1 Bill model and Agent Loop — `src/agent/loop.js`

Use a normalized bill object:

```js
{
  id,
  amountThb,
  dueDate,
  payeeId,
  payeeName,
  payeeWallet,
  source,       // 'web' | 'telegram' | 'mock'
  extractionConfidence,
  receivedAt
}
```

Requirements:

- [ ] Validate and normalize bill data before policy evaluation.
- [ ] Implement explicit states:
  `RECEIVED → ANALYSED → DECIDED → PENDING_APPROVAL | BLOCKED | AUTHORIZED → EXECUTING → VERIFIED | FAILED`.
- [ ] `BLOCKED` means policy/security refusal; no signing request or transaction may be created.
- [ ] `PENDING_APPROVAL` means the bill is held until an authenticated owner decision is received.
- [ ] `VERIFIED` is reserved for a transaction whose on-chain receipt/status and transfer details have been checked. It must never represent a blocked bill.
- [ ] `FAILED` records execution or verification failure; do not report payment success.
- [ ] Make processing idempotent: repeated delivery of the same bill/event must not create a second payment attempt.
- [ ] Persist every state transition and decision to a local append-only JSONL decision log. Include timestamps, bill ID, policy version, verdict, risk score, reason codes, and actor. Never log secrets.
- [ ] A rejection must create no transaction and must notify the owner with a human-readable reason.

## 2. Policy Engine — `src/policy/engine.js`

Public interface:

```js
evaluate(bill, context) => {
  verdict,       // APPROVE | REJECT | NEEDS_APPROVAL
  riskScore,     // 0–100
  confidence,    // 0–1
  reasons,       // stable reason codes
  explanation,   // human-readable summary
  policyVersion
}
```

The engine must be deterministic and testable. An LLM may help explain a decision, but it must not be able to bypass or modify hard policy rules.

### 2.1 Immutable security rules

These rules run before adaptive scoring and cannot be weakened by owner feedback:

1. **Per-bill hard limit:** amount greater than 2,000 THB → `REJECT`.
2. **Merchant wallet change:** a known payee whose wallet differs from the trusted historical wallet → immediate `REJECT` and high-priority owner alert. Never auto-learn or accept the new wallet from a bill.
3. **Invalid bill:** missing/invalid amount, payee identity, or wallet → `REJECT`.
4. **Past due date:** reject or hold according to the explicit product rule; for Day 1 use `REJECT` with `DUE_DATE_PASSED`.
5. **Duplicate:** a bill already paid, or an identical bill/payment intent already executing → `REJECT` / idempotent no-op. Do not create another payment.
6. **Signing authorization:** no valid, unexpired, one-time authorization for this exact bill → Signing Service refuses.

### 2.2 Daily automatic spending limit

- Automatic payments may not cause the day's total to exceed **3,000 THB**.
- Example: two 1,250 THB bills total 2,500 THB. A third 1,250 THB bill would bring the total to 3,750 THB and therefore returns `NEEDS_APPROVAL`.
- The owner may explicitly approve an over-daily-limit payment. Record the owner identity, timestamp, bill ID, amount, and override reason in the audit log.
- Owner approval of the daily-limit exception does **not** override the 2,000 THB per-bill hard limit, wallet-change rejection, duplicate protection, or other immutable security rules.
- Reserve spending capacity for an approved/in-flight payment so concurrent bills cannot both pass against the same remaining daily budget.
- Define the accounting timezone explicitly as the user's configured timezone; use Asia/Bangkok for the initial demo.

### 2.3 Merchant behavioural baseline

Track per trusted payee:

- typical amount (robust median preferred over a simple mean),
- amount range/deviation,
- usual day-of-month,
- payment frequency,
- number of observations,
- trusted wallet address,
- baseline confidence.

Cold-start rules:

- New/unknown payee → `NEEDS_APPROVAL`; do not invent a baseline.
- Too few observations → mark baseline as low confidence and do not auto-approve based on learned behaviour.
- A bill at least **5×** the merchant's normal amount is anomalous even if below the per-bill hard limit → `NEEDS_APPROVAL` (or `REJECT` if another hard rule fires).
- Baseline updates must use verified/owner-confirmed history, not untrusted incoming bill data alone.

### 2.4 Explainable risk score

Combine signals such as:

- payee familiarity and baseline confidence,
- amount deviation,
- unusual timing/frequency,
- duplicate indicators,
- extraction/format confidence,
- daily budget pressure.

Every verdict must list the actual signals and reason codes that drove it. Risk scoring is advisory to the verdict; it cannot override immutable rules.

Suggested initial bands for the mock implementation:

- 0–29: eligible for auto-approval only if all hard rules pass, the payee is trusted, and the daily limit remains available.
- 30–69: `NEEDS_APPROVAL`.
- 70–100: `REJECT`, unless a specific hard-rule reason already determines the verdict.

Tune these bands only with explicit tests and documented rationale.

### 2.5 Learning from owner feedback

- Persist owner approve/reject feedback across process restarts.
- Learn only adaptive merchant/pattern preferences; never mutate immutable security rules.
- Feedback must be scoped to a stable payee identity and pattern. It must not silently authorize a different wallet.
- A previously approved pattern may become eligible for auto-approval next time only when wallet, payee identity, amount range, and other relevant attributes still match.
- A rejection should be remembered as a negative preference for a similar pattern.
- Feedback is evidence for future decisions, not a blanket permission to pay.
- Record feedback provenance: owner, time, bill/pattern, action, and optional reason.

## 3. Signing Service boundary — `src/signing/service.js`

Day 1 implements the interface and refusal tests only. Live signing is Day 2.

- [ ] Agent process must not load, receive, or log the private key.
- [ ] Signing Service runs as a separate process/service boundary and loads its key from its own protected environment/secret store.
- [ ] Signing Service independently validates a one-time authorization issued after Policy Engine approval.
- [ ] Authorization is bound to the exact `billId`, `payeeWallet`, `amountThb`, policy decision/version, expiry, and nonce.
- [ ] Reject expired, reused, malformed, or mismatched authorizations.
- [ ] Re-check payee and amount immediately before signing; never trust a client-supplied `APPROVE` string.
- [ ] Log refusal reason and authorization ID, never the private key or secret material.
- [ ] Day 1 tests prove refusal behaviour without loading a real signing key.

## 4. Required Day 1 tests

Use mock data only. No chain transaction should be submitted.

| # | Test | Expected result |
|---|---|---|
| 1 | Trusted merchant, normal 1,250 THB bill; daily budget available | `APPROVE`, full mock loop |
| 2 | 8,900 THB bill | `REJECT`, per-bill hard limit, zero transactions |
| 3 | Third 1,250 THB bill after 2,500 THB already spent that day | `NEEDS_APPROVAL`, daily cap explained |
| 4 | Unknown payee | `NEEDS_APPROVAL` |
| 5 | Missing/invalid amount or wallet | `REJECT` with reason |
| 6 | Duplicate of paid or in-flight bill | `REJECT` / idempotent no-op |
| 7 | Bill 5× normal merchant amount but under 2,000 THB | `NEEDS_APPROVAL` |
| 8 | Same payee, changed wallet address | immediate `REJECT` + owner alert |
| 9 | Owner previously approved a matching pattern | next matching pattern may `APPROVE` if all hard rules pass |
| 10 | Wallet changes after owner approved a prior pattern | `REJECT`; feedback cannot override |
| 11 | Owner feedback attempts to override 2,000 THB hard limit | `REJECT` |
| 12 | Authorization is expired, reused, or bill fields mismatch | Signing Service refuses |
| 13 | Two concurrent bills compete for remaining daily budget | reservation prevents overspending |
| 14 | Restart process after recording owner feedback | feedback and decision history persist |
| 15 | Rejected bill traverses the loop | `BLOCKED`; zero signing calls and zero transactions |

Acceptance criteria:

- [ ] `npm test` passes all mock cases.
- [ ] Tests assert that blocked/rejected cases make zero signing calls.
- [ ] Tests assert no bill can spend beyond the daily automatic limit without explicit owner approval.
- [ ] Decision log explains every verdict with stable reason codes.
- [ ] Restarting the app does not erase owner feedback or merchant history.

## 5. Day 1 schedule

| Work block | Deliverable |
|---|---|
| Setup | Environment selected, dependencies installed, read-only Hedera check |
| Agent Loop | Bill model, state machine, idempotency, persistent decision log |
| Policy Engine | Immutable rules, daily budget reservation, baseline, risk reasons |
| Owner Feedback | Persistent adaptive feedback with security-rule separation |
| Signing boundary | Separate-service interface and refusal tests |
| Final verification | Full mock test suite, clean startup, commit and push |

## 6. Day 1 non-goals

- No live Hedera transaction or signing.
- No BillScope extraction integration (Day 2).
- No web upload implementation or live Telegram bot (Day 2).
- No HCS publishing (Day 3).
- No cross-chain, bridge, or chain-selection optimizer.
- No AI model training. Day 1 learning means persistent, bounded owner feedback and merchant-baseline updates.
- No dashboard polish or demo video.

## 7. End-of-day Definition of Done

- [ ] Agent processes mock bills end-to-end and reaches correct terminal states.
- [ ] Policy Engine enforces immutable security rules and the 3,000 THB daily automatic limit.
- [ ] Merchant baseline and owner feedback persist across restarts.
- [ ] Wallet-change fraud signal always blocks and alerts.
- [ ] Signing Service refuses any missing, expired, reused, or mismatched authorization.
- [ ] All tests pass; rejected paths produce zero signing calls and zero transactions.
- [ ] Decision log is ready to become the basis of the Day 3 HCS audit trail.
- [ ] Changes are committed and pushed to `main`.
