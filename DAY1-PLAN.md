# Day 1 Plan — Dec 4, 2026 (Agent Loop + Policy Engine)

Goal of the day: **the agent can decide.** By end of day, the Agent Loop runs
end-to-end on mock bills with correct decisions — no real chain transactions yet.

## Morning decisions (before coding)
- [ ] Build machine: his Windows / Prized box "orange" / NexNodo — pick one.
  The testnet private key file is on his Windows machine
  (`C:\Users\SYDEAR\KK\hedera-testnet-0.0.11628718-private-key.txt`).
  If the build runs elsewhere, copy the key file there securely — never in chat.
- [ ] Confirm the daily limit number (proposal: 5,000 THB/day).

## Setup
- [ ] Clone `Techfrontiers/billsettle-ethglobal`, `npm install`
- [ ] Copy `.env.example` → `.env`, fill `HEDERA_OPERATOR_KEY` from the key file
- [ ] Read-only Hedera check: query the operator balance (0.0.11628718) — proves
  the SDK + key + testnet connection work, with zero transactions sent

## 1. Bill model + Agent Loop (`src/agent/loop.js`)
- [ ] Bill object: `{ id, amountThb, dueDate, payee, source }`
- [ ] Loop states: RECEIVED → ANALYSED → DECIDED → EXECUTED / REJECTED → VERIFIED
- [ ] Every state change written to a decision log (in-memory + file);
  this log becomes the HCS audit trail on Day 3
- [ ] REJECT path creates no transaction and notifies the owner with the reason

## 2. Policy Engine (`src/policy/engine.js`)
- [ ] `evaluate(bill)` → `{ verdict, reason }`
  - APPROVE / REJECT / NEEDS_APPROVAL
- [ ] Rules (locked):
  - per-bill limit 2,000 THB → over it is REJECT
  - payee allowlist → unknown payee is NEEDS_APPROVAL
  - daily limit (number decided in the morning) → over it is NEEDS_APPROVAL
  - missing amount / missing payee / due date in the past / duplicate of a
    paid bill → REJECT or NEEDS_APPROVAL with a reason
- [ ] Every verdict carries a human-readable reason

## 3. Signing Service interface (`src/signing/service.js`)
- [ ] `sign()` refuses unless the Policy Engine verdict is APPROVE for this
  exact bill, with matching payee + amount — otherwise refuse + log, sign nothing
- [ ] Key loaded from env only, never logged, never in the agent process
- [ ] Day 1 = interface + refusal behaviour; live signing lands on Day 2

## 4. Tests (mock bills, no chain)
- [ ] Normal bill 1,250 THB, allowlisted payee → APPROVE, full loop runs
- [ ] Abnormal bill 8,900 THB, over limit → REJECT, zero transactions
- [ ] Unknown payee → NEEDS_APPROVAL
- [ ] Missing amount → REJECT with reason
- [ ] Duplicate of a paid bill → REJECT with reason
- [ ] Run: `npm test` — all mock cases pass

## End-of-day check
- [ ] Loop + policy pass all mock cases
- [ ] `npm start` runs clean; decision log shows the full trail
- [ ] Commit + push to `main`

## Non-goals for Day 1
- No real chain transactions (Day 2)
- No BillScope AI extraction wired in (Day 2 — mock bills only)
- No HCS publishing (Day 3)
- No demo video (Day 3)
