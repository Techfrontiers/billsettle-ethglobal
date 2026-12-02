# Day 1 Plan — Dec 4, 2026 (Agent Loop + Policy Engine)

Goal of the day: **the agent can decide.** By end of day, the Agent Loop runs
end-to-end on mock bills with correct decisions — no real chain transactions yet.

## Morning decisions (before coding)
- [ ] Build machine: his Windows / Prized box "orange" / NexNodo — pick one.
  The testnet private key file is on his Windows machine
  (`C:\Users\SYDEAR\KK\hedera-testnet-0.0.11628718-private-key.txt`).
  If the build runs elsewhere, copy the key file there securely — never in chat.
- [x] Daily limit: **3,000 THB/day** (decided Dec 3 — the 5,000 proposal was judged
  too generous for a small shop; 3,000 = two normal 1,250 THB bills/day, the
  third needs owner approval).
- [x] Intake channels (decided Dec 3): **web upload is primary** (worldwide —
  LINE is Thailand/Japan-only and cannot be the main channel for a global
  product) + **Telegram bot is secondary**. The Telegram bot does BOTH:
  receive bill images AND notify the owner (paid / blocked / needs approval).
  Bot token only — never access to the owner's personal Telegram account.

## Setup
- [ ] Clone `Techfrontiers/billsettle-ethglobal`, `npm install`
- [ ] Copy `.env.example` → `.env`, fill `HEDERA_OPERATOR_KEY` from the key file
- [ ] Read-only Hedera check: query the operator balance (0.0.11628718) — proves
  the SDK + key + testnet connection work, with zero transactions sent

## 1. Bill model + Agent Loop (`src/agent/loop.js`)
- [ ] Bill object: `{ id, amountThb, dueDate, payee, payeeWallet, source }`
  (`source`: `'web' | 'telegram'`; `payeeWallet` is the merchant wallet address
  on the bill — needed for the wallet-change fraud check)
- [ ] Loop states: RECEIVED → ANALYSED → DECIDED → EXECUTED / REJECTED → VERIFIED
- [ ] Every state change written to a decision log (in-memory + file);
  this log becomes the HCS audit trail on Day 3
- [ ] REJECT path creates no transaction and notifies the owner with the reason

## 2. Policy Engine (`src/policy/engine.js`)
- [ ] `evaluate(bill)` → `{ verdict, reason, riskScore }`
  - APPROVE / REJECT / NEEDS_APPROVAL
- [ ] Hard rules (locked):
  - per-bill limit 2,000 THB → over it is REJECT
  - daily limit 3,000 THB → over it is NEEDS_APPROVAL
  - missing amount / missing payee / due date in the past / duplicate of a
    paid bill → REJECT or NEEDS_APPROVAL with a reason
- [ ] Smart decisions (decided Dec 3 — the engine must be smarter than fixed
  rules; a pure allowlist + thresholds is a script, not an agent):
  - behavioral baseline per payee: typical amount, usual day-of-month,
    frequency. A bill 5x the payee's normal amount is anomalous even inside
    the limits → NEEDS_APPROVAL or REJECT
  - wallet-address change: same payee, different wallet address than history
    = invoice-fraud signal → hard REJECT + alert the owner immediately
  - risk score: combine signals (payee familiarity, amount deviation, timing,
    duplicate risk, format confidence) into a score; the verdict explains
    WHICH signals drove it (judges must see the reasoning, not just a verdict)
  - learning from the owner: every owner approve/reject is remembered; next
    time a similar bill arrives the engine decides on its own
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
- [ ] Bill 5x the payee's normal amount (inside the 2,000 limit) → NEEDS_APPROVAL (anomaly)
- [ ] Same payee, changed wallet address → REJECT + owner alert (fraud signal)
- [ ] Owner feedback remembered: approve a pattern once, same pattern next time → APPROVE on its own
- [ ] Run: `npm test` — all mock cases pass

## End-of-day check
- [ ] Loop + policy pass all mock cases
- [ ] `npm start` runs clean; decision log shows the full trail
- [ ] Commit + push to `main`

## Non-goals for Day 1
- No real chain transactions (Day 2)
- No BillScope AI extraction wired in (Day 2 — mock bills only)
- No live Telegram bot / web upload yet (Day 2 — mock bills only; channels decided: web primary, Telegram secondary)
- No LINE intake, ever (decided Dec 3: worldwide product, LINE is regional)
- No HCS publishing (Day 3)
- No demo video (Day 3)
