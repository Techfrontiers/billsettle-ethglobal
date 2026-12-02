# Implementation Plan — Day 1 (from DAY1-PLAN-v2.md, the Source of Truth)

**Repo:** `Techfrontiers/billsettle-ethglobal`, branch `main`
**HEAD audited:** `e1efd15` (GPT's v2 commit)
**Plan status:** audit + plan only. No implementation code written yet — hacking opens Dec 4, 2026 00:00 Bangkok.

---

## 1. Repository Audit

### What exists (verified live on `main` @ `e1efd15`)

| Path | State |
| --- | --- |
| `DAY1-PLAN-v2.md` (12,120 bytes) | The Source of Truth. Complete: locked decisions, immutable rules, daily limit, baselines, risk score, feedback, signing boundary, 15 tests, schedule, non-goals. |
| `DAY1-PLAN.md` | v1 plan (my Dec 3 update: 3,000 THB/day, web + Telegram intake, LINE out). **Superseded by v2** — kept for history, do not build from it. |
| `README.md` | Architecture updated Dec 3 (intake + smart policy). Demo scenarios A/B unchanged and still valid. |
| `package.json` | `@hashgraph/sdk ^2.81.0` only dep. `start`: `node --env-file=.env src/server.js`. `test`: `node --test test/`. Node ESM (`"type": "module"`). |
| `src/server.js` | Skeleton only (two `console.log` lines). Needs wiring to the loop. |
| `src/agent/loop.js` | Doc comments only. States listed: `RECEIVED → ANALYSED → DECIDED → EXECUTED / REJECTED → VERIFIED`. |
| `src/policy/engine.js` | Doc comments only. Interface sketched as `evaluate() → { verdict, reason }`. |
| `src/signing/service.js` | Doc comments only. Correct boundary description (agent never holds key, refuse unless exact APPROVE match). |
| `src/billscope/extract.js`, `src/billsettle/pay.js`, `src/audit/hcs.js` | Doc comments only. Day 2 / Day 3 — do not touch on Day 1. |
| `.env.example` | `HEDERA_OPERATOR_ID=0.0.11628718`, `POLICY_MAX_BILL_THB=2000`, `POLICY_DAILY_LIMIT_THB=` (empty), `POLICY_ALLOWLIST=` (empty). No timezone variable. |
| `demo/scenario-a.md`, `demo/scenario-b.md` | Demo scripts, unchanged. |

### What is missing (nothing below exists yet)

- `test/` directory — **the `npm test` script points at a directory that does not exist.** `npm test` fails today.
- Any persistence: no state store, no decision log, no feedback store, no merchant-baseline store.
- Any idempotency / concurrency mechanism.
- Any real implementation behind the six stub files (all comments, zero executable logic except `server.js`'s logs).

### Conflicts between docs and code (found by the audit — fix, don't ignore)

1. **`src/policy/engine.js` comment is stale:** it still says *"Daily limit: decided on Day 1 (propose 5,000 THB/day)"*. The locked decision is **3,000 THB/day** (v2 §0, §2.2). The comment must be replaced when the file is implemented — a reader trusting the comment would build the wrong limit.
2. **Loop states don't match v2:** the stub lists `EXECUTED / REJECTED` as terminal states. v2 §1.1 requires `RECEIVED → ANALYSED → DECIDED → PENDING_APPROVAL | BLOCKED | AUTHORIZED → EXECUTING → VERIFIED | FAILED`. In particular: `BLOCKED` (policy refusal, zero signing calls) and `PENDING_APPROVAL` (held for owner) do not exist in the stub, and `VERIFIED` must never label a blocked bill.
3. **Engine return shape doesn't match v2:** the stub returns `{ verdict, reason }`. v2 §2 requires `{ verdict, riskScore, confidence, reasons, explanation, policyVersion }`.
4. **`DAY1-PLAN.md` (v1) vs `DAY1-PLAN-v2.md`:** v1 says owner feedback lets the engine "decide on its own" next time. v2 §2.5 bounds this: feedback never overrides immutable rules (v2 tests 10–11: wallet change after approval → still REJECT; feedback attempting to override the 2,000 hard limit → still REJECT). **v2 wins everywhere they differ.**
5. **`.env.example` gaps:** `POLICY_DAILY_LIMIT_THB` is empty though the value is locked (3,000); there is no timezone variable though v2 §2.2 requires the accounting timezone to be explicit (Asia/Bangkok for the demo).

No other conflicts found. v2 is consistent with the locked product decisions (Hedera testnet only, web primary, Telegram secondary, no LINE, agent never holds the key).

---

## 2. Implementation Plan (Day 1, in small steps)

Work in this order. Each step ends with its tests passing before the next starts.

### Step 0 — Setup (morning, before code)
- [ ] Pick the build machine (still open: his Windows / Prized box "orange" / NexNodo). The testnet key file lives on Windows — if the build runs elsewhere, copy it securely, never in chat.
- [ ] Clone, `npm install`.
- [ ] Read-only Hedera check: query operator `0.0.11628718` balance. Zero transactions.
- [ ] Confirm `npm test` fails today (missing `test/`) so the first green run is meaningful.

### Step 1 — Config + persistence foundation (no policy logic yet)
- [ ] `.env.example`: set `POLICY_DAILY_LIMIT_THB=3000`, add `POLICY_TIMEZONE=Asia/Bangkok`.
- [ ] `src/policy/config.js` (new): load limits from env with locked defaults (2,000 / 3,000), freeze them at startup. Policy constants are code, not user input.
- [ ] `src/state/store.js` (new): tiny JSON-file store under `data/` (gitignored) — `merchants.json` (baselines + trusted wallets), `feedback.json` (owner approve/reject with provenance), `spend.json` (daily totals + reservations). Synchronous read/write on the Day 1 path (no async interleaving around money).
- [ ] `src/audit/log.js` (new): append-only JSONL decision log — timestamp, bill ID, policy version, verdict, risk score, reason codes, actor. Never log secrets.

### Step 2 — Policy Engine (`src/policy/engine.js`)
- [ ] Implement `evaluate(bill, context)` → `{ verdict, riskScore, confidence, reasons, explanation, policyVersion }`. Deterministic, no LLM in the decision path.
- [ ] Immutable rules FIRST, in this order (§2.1): per-bill hard limit → wallet change → invalid bill → past due date → duplicate. Any hit = `REJECT` (+ owner alert on wallet change). Feedback is not consulted here.
- [ ] Daily budget (§2.2): `spentToday + amount > 3000` → `NEEDS_APPROVAL`. Reserve capacity synchronously for an APPROVE so two concurrent bills can't both pass on the same remaining budget. Day boundary = midnight Asia/Bangkok. Explicit owner approval of a daily-limit exception is recorded with owner identity + reason — and still cannot override any immutable rule.
- [ ] Baselines (§2.3): per-payee median amount, range, usual day-of-month, frequency, observation count, trusted wallet, baseline confidence. Cold start: unknown payee → `NEEDS_APPROVAL`, never invent a baseline; <5 observations → low confidence, no auto-approve on learned behaviour. ≥5× normal amount → `NEEDS_APPROVAL` (or `REJECT` if a hard rule also fires). Baselines update only from verified/owner-confirmed history.
- [ ] Risk score (§2.4): weighted signals (familiarity, amount deviation, timing/frequency, duplicates, extraction confidence, budget pressure) → 0–100. Bands: 0–29 auto-approve-eligible (only if all hard rules pass + trusted payee + budget available); 30–69 `NEEDS_APPROVAL`; 70–100 `REJECT`. Score is advisory — it never overrides immutable rules. Every verdict lists the signals + stable reason codes that drove it.

### Step 3 — Owner Feedback (`src/policy/feedback.js`)
- [ ] `recordFeedback({ owner, billPattern, action, reason, at })` persisted to `feedback.json` — survives restarts (v2 test 14).
- [ ] Feedback is scoped to a stable payee identity + pattern (payeeId, wallet, amount range). It must never silently authorize a different wallet.
- [ ] A previously approved matching pattern may auto-approve next time ONLY if wallet, payee, amount range all still match AND all hard rules pass (v2 test 9).
- [ ] A rejection is remembered as a negative preference for similar patterns.
- [ ] Feedback is evidence, not permission — it never mutates an immutable rule (v2 tests 10–11).

### Step 4 — Agent Loop (`src/agent/loop.js`)
- [ ] Bill model per v2 §1.1: `{ id, amountThb, dueDate, payeeId, payeeName, payeeWallet, source, extractionConfidence, receivedAt }`, `source ∈ 'web' | 'telegram' | 'mock'`.
- [ ] Validate + normalize before policy evaluation (bad input → `REJECT` with reason, never a crash).
- [ ] States: `RECEIVED → ANALYSED → DECIDED → PENDING_APPROVAL | BLOCKED | AUTHORIZED → EXECUTING → VERIFIED | FAILED`. `BLOCKED` = policy refusal, zero signing calls. `VERIFIED` only for a checked on-chain receipt (Day 1: unreachable in mock mode — the loop ends at `AUTHORIZED` for approvals, `BLOCKED`/`PENDING_APPROVAL` otherwise).
- [ ] Idempotency: a `processedBillIds` set (persisted) — re-delivery of the same bill/event is a no-op returning the original decision, never a second payment attempt.
- [ ] Every transition → append to the JSONL decision log. Rejection notifies the owner with the human-readable explanation (Day 1: log the notification; live Telegram notify is Day 2).

### Step 5 — Signing Service boundary (`src/signing/service.js`)
- [ ] Day 1 = interface + refusal tests only. No live signing, no real key loaded in tests.
- [ ] Authorization object: `{ authId, billId, payeeWallet, amountThb, policyVersion, expiresAt, nonce, used }` — one-time, bound to the exact bill.
- [ ] `sign(auth)` refuses when: no authorization, expired, already used, or any field mismatches the approved decision. It re-checks payee + amount itself — never trusts a client-supplied `APPROVE` string.
- [ ] The agent process never loads, receives, or logs the key. Day 1 tests prove refusal without a real key. (True separate-process split lands Day 2; the auth shape is fixed now so the split needs no rewrite.)

### Step 6 — Wire up + verify
- [ ] `src/server.js`: wire loop + engine + stores; `npm start` runs clean and prints the loop status.
- [ ] `npm test` — all 15 v2 tests pass (§4 table below).
- [ ] Assert in tests: blocked/rejected paths make **zero signing calls** (mock signing service counts invocations).
- [ ] Assert: no path spends beyond the daily automatic limit without explicit owner approval.
- [ ] Commit + push to `main`.

---

## 3. Files to create / edit

| File | Action |
| --- | --- |
| `src/policy/config.js` | CREATE — locked limits (2,000 / 3,000), timezone Asia/Bangkok, risk-score weights (versioned with policyVersion) |
| `src/state/store.js` | CREATE — JSON persistence (merchants, feedback, daily spend) with **atomic write (tmp + fsync + rename) + write queue + lockfile** (§7.1) |
| `src/audit/log.js` | CREATE — append-only JSONL decision log |
| `src/policy/feedback.js` | CREATE — persistent owner feedback, bounded by §2.5 |
| `src/policy/risk.js` | CREATE — pure deterministic risk-score formula with named signals + weights (§7.3); no LLM anywhere in scoring |
| `src/policy/approval.js` | CREATE — owner approval tokens: authenticate approver (owner id), authorize exact bill, one-time use, expiry (§7.4) |
| `src/policy/engine.js` | REWRITE (was comments only) — immutable rules → budget+reservation → baseline → risk score |
| `src/agent/loop.js` | REWRITE (was comments only) — v2 states, validation, idempotency, logging |
| `src/signing/service.js` | REWRITE (was comments only) — auth object + refusal logic, no live signing |
| `src/server.js` | EDIT — wire loop + engine + stores |
| `test/policy.test.js` | CREATE — engine tests (rules, budget, baseline, risk bands, feedback bounds) |
| `test/loop.test.js` | CREATE — state machine, idempotency, BLOCKED zero-signing-calls |
| `test/signing.test.js` | CREATE — auth expiry / reuse / mismatch refusals |
| `test/feedback.test.js` | CREATE — persistence across restart (re-instantiate store, feedback still there) |
| `test/fixtures.js` | CREATE — mock bills + mock merchant history (seeded baselines for the demo) |
| `.env.example` | EDIT — `POLICY_DAILY_LIMIT_THB=3000`, add `POLICY_TIMEZONE=Asia/Bangkok` |
| `.gitignore` | CHECK — `data/` (runtime state) and `.env` must be ignored |
| `src/billscope/extract.js`, `src/billsettle/pay.js`, `src/audit/hcs.js` | DO NOT TOUCH (Day 2 / Day 3) |
| `DAY1-PLAN.md` | DO NOT BUILD FROM (superseded by v2; keep for history) |

## 4. Test plan (v2 §4 — all 15, mock data only, zero chain transactions)

1. Trusted merchant, normal 1,250 THB, budget available → `APPROVE`, full mock loop.
2. 8,900 THB bill → `REJECT` (per-bill hard limit), zero transactions.
3. Third 1,250 THB bill after 2,500 spent → `NEEDS_APPROVAL`, daily cap explained.
4. Unknown payee → `NEEDS_APPROVAL`.
5. Missing/invalid amount or wallet → `REJECT` with reason.
6. Duplicate of paid or in-flight bill → `REJECT` / idempotent no-op.
7. Bill 5× normal merchant amount, under 2,000 → `NEEDS_APPROVAL`.
8. Same payee, changed wallet → immediate `REJECT` + owner alert.
9. Owner previously approved a matching pattern → next matching pattern may `APPROVE` (all hard rules pass).
10. Wallet changes after owner approved a prior pattern → `REJECT` (feedback cannot override).
11. Owner feedback attempts to override the 2,000 hard limit → `REJECT`.
12. Authorization expired / reused / fields mismatch → Signing Service refuses.
13. Two concurrent bills compete for remaining budget → reservation prevents overspending.
14. Restart after recording feedback → feedback + decision history persist.
15. Rejected bill traverses the loop → `BLOCKED`, zero signing calls, zero transactions.
16. Crash during a state write → store file is intact (old version) or new version, never half-written JSON.
17. Duplicate intake of the same bill (same idempotency key) → identical decision returned, no second authorization, no second payment attempt.
18. Restart between `AUTHORIZED` and `EXECUTING` → recovery finds the in-flight bill, does not create a second authorization or payment attempt.
19. Risk score recomputed by hand from the logged signal breakdown equals the verdict's `riskScore` (formula is deterministic and auditable).
20. Approval from a non-owner Telegram user id → rejected, logged as a security event, owner alerted; approval token for bill A cannot approve bill B.
21. Mock "submitted but failed receipt" → state `FAILED`, never `VERIFIED`; budget reservation released; owner notified.

## 5. Technical risks

1. **Concurrency vs the daily budget (v2 test 13).** Node is single-threaded, but async interleaving can still let two bills pass the same remaining budget. Mitigation: reserve budget synchronously inside `evaluate()` before any `await`; never check-then-act across an await boundary.
2. **Timezone day boundary.** The daily budget resets at midnight Asia/Bangkok, not UTC. Use `Intl.DateTimeFormat` with `timeZone: 'Asia/Bangkok'` (Node 22 built-in, no new dependency). A UTC-midnight bug would silently grant a second daily budget or cut one short.
3. **Cold-start demo stall.** With zero merchant history every new payee is `NEEDS_APPROVAL` — correct, but the demo needs seeded mock history (`test/fixtures.js` + a `data/seed` for the Day 1 run) or Scenario A cannot auto-approve.
4. **Feedback vs security is the hardest invariant.** The natural bug is letting an owner approval widen a rule (especially the wallet-change check). Tests 10–11 exist precisely for this; run them first, not last.
5. **Idempotency across restarts.** An in-memory dedupe set dies with the process; a Telegram retry after a restart could double-pay on Day 2. The processed-bill set must be persisted from Day 1 (same store as feedback).
6. **Signing boundary is in-process on Day 1.** The separate-process split lands Day 2. Risk: Day 1 code accidentally reaching for the key. Guard: the agent module must have no import path to any key material; the signing module's tests run with no key in env and must still pass.
7. **`npm test` is broken today** (missing `test/`). First green run only counts after the test files land — don't report "tests pass" from an empty run.
8. **Build machine still undecided** (Windows / Prized "orange" / NexNodo). It blocks Step 0, not the design — but it must be picked before hacking starts, because the testnet key file lives on Windows.

9. **Crash mid-write corrupts state.** A direct overwrite of `merchants.json`/`feedback.json` that is interrupted leaves half-written JSON and the agent loses its memory. Mitigation: atomic write only (§7.1), tested by killing the process mid-write (test 16).
10. **Restart mid-transaction double-pays.** If the process dies after signing/submitting but before recording, the restart can pay twice. Mitigation: persist the state transition BEFORE the external action, and reconcile in-flight states on startup by checking Hedera (§7.2, §7.5; tests 17–18, 21).
11. **Approval spoofing via Telegram.** Anyone who finds the bot could try to approve payments. Mitigation: owner-id authentication + bill-bound one-time approval tokens (§7.4, test 20); unknown-id approval attempts are security events, logged and alerted.

## 6. What this plan deliberately does NOT do (v2 §6)

No live Hedera transaction or signing · no BillScope extraction · no web upload / live Telegram bot · no HCS · no cross-chain · no model training (Day 1 "learning" = persistent bounded feedback + baseline updates only) · no dashboard / video.

---

## 7. Additional requirements (added Dec 3, before hacking — same authority as v2)

These five requirements are part of the Day 1 plan. v2 remains the Source of Truth; nothing here contradicts it — each item tightens a mechanism v2 already requires.

### 7.1 Persistent Store: atomic writes + no concurrent modification

- **Atomic write, always.** Every state write goes: write temp file → `fsync` → atomic `rename` over the live file. Never write directly over the live file. A crash at any point leaves either the old complete file or the new complete file — never half-written JSON.
- **Single-writer discipline.** All state mutations go through one store module with a serialized write queue (no two writes interleave). A lockfile (exclusive create, `wx` flag) refuses a second process owning the same store; the second process exits with a clear error instead of corrupting state.
- **Read-modify-write is one unit.** Load → mutate → atomic write happens under the same lock; no gap where another writer can slip in between.
- **Test:** kill the process mid-write (test 16) — the store must load cleanly afterwards.

### 7.2 Idempotency: intake → execution, including restart mid-transaction

- **One idempotency key per bill**, derived from stable bill identity (`source + bill id + payeeId + amountThb + dueDate`). The same bill arriving twice (Telegram retry, web double-submit, re-delivery after restart) maps to the same key.
- **Coverage is end-to-end:**
  - Intake: duplicate delivery returns the original decision — no second evaluation side effects.
  - Evaluation: the same key returns the cached verdict from the decision log.
  - Authorization: one authorization per bill; re-request returns the existing auth, never a second one.
  - Execution: at most one payment attempt per bill, ever.
- **Write-ahead state.** Persist the state transition BEFORE the external action: persist `AUTHORIZED` + budget reservation before calling the Signing Service; persist `EXECUTING` before submitting a transaction. The record of intent exists before the money moves.
- **Restart recovery.** On startup, scan for in-flight states (`AUTHORIZED` with an unused auth, `EXECUTING` with no receipt). Day 1 (mock): mark them `FAILED`, release the budget reservation, log the recovery. Day 2 (live): reconcile each one against Hedera first — if the tx landed, mark `VERIFIED` with the receipt; if not, `FAILED` + release. Never re-send blindly.
- **Tests:** 17 (duplicate intake), 18 (restart between `AUTHORIZED` and `EXECUTING`).

### 7.3 Risk Score: a formula, not a feeling

- **Fixed, documented, versioned formula.** The score is a weighted sum of named signals with fixed weights that sum to 100, stored in config next to `policyVersion`:
  - payee familiarity + baseline confidence (weight 25)
  - amount deviation from the payee median (weight 25)
  - unusual timing / frequency (weight 15)
  - duplicate indicators (weight 15)
  - extraction / format confidence (weight 10)
  - daily budget pressure (weight 10)
  - Each signal is scored 0–100 by a stated rule (e.g. amount deviation: 0 inside the normal band, scaling to 100 at 5× the median; unknown payee: familiarity = 100 by rule, not by judgment).
- **Every verdict carries its signal breakdown** (`signals: [{ name, value, weight, contribution }]`) so anyone can recompute the score by hand from the bill + store state. Test 19 asserts recomputation equality.
- **No LLM in scoring, ever.** The engine is pure functions. An LLM may only rewrite the human-readable `explanation` — it can never change the score or the verdict. Bands stay as v2 §2.4 (0–29 / 30–69 / 70–100).

### 7.4 Owner Approval: authentication + authorization (especially Telegram)

- **Authenticate the approver.** Telegram: the sender's `user.id`/`chat.id` must equal the configured owner id (`TELEGRAM_OWNER_ID` in env). Web (Day 2): a logged-in session. Day 1 implements the check with mock sender ids in tests — the logic exists before the live bot does.
- **Authorize the exact action.** An approval is a one-time token bound to `{ billId, payeeWallet, amountThb, policyVersion, expiresAt, nonce }`. It approves that bill and nothing else. A token for bill A cannot approve bill B (test 20). Expired or reused tokens are refused.
- **Approval attempts from unknown ids are security events:** logged, counted, owner alerted. Rate-limit approval attempts.
- **Approval is recorded** with owner identity, timestamp, bill, channel, and token id in the audit log.

### 7.5 Never call a transaction successful until Hedera says so

- **`VERIFIED` requires a real receipt:** a Hedera transaction receipt with status `SUCCESS`, plus matching transfer details — amount and recipient address equal the approved bill's. A submitted transaction id alone proves nothing (a submitted tx can fail on chain).
- **Until then the state is `EXECUTING`** (or `FAILED` on error/receipt failure). No success notification, no receipt, no "paid" marking before verification.
- **Day 1 consequence:** in mock mode the loop ends approvals at `AUTHORIZED` — `VERIFIED` is unreachable without chain verification, and the code path that sets `VERIFIED` must require the receipt object. Day 2 implements the receipt check in `pay.js` (query receipt → compare amount + recipient → then `VERIFIED`).
- **Test 21:** mock "submitted but failed receipt" → `FAILED`, never `VERIFIED`; budget reservation released; owner notified.

