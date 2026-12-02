# Demo Scenario B — Abnormal payment (BLOCKED)

Bill: 8,900 THB, over the 2,000 THB per-bill limit.

## Script (what to show on camera)
1. Bill arrives — 8,900 THB.
2. Agent reads it and runs the policy check.
3. Policy Engine refuses: "amount 8,900 THB exceeds the 2,000 THB per-bill limit" → REJECT.
4. **No transaction is created.** Show the chain state: zero new transactions for this bill.
5. Owner is notified with the reason (message on screen).
6. Show the decision in the audit trail (HCS) — the refusal itself is recorded.

## What it proves
The agent knows when to *stop*. Anomaly detection (halt + alert) is the security case the judges asked for — guardrails are a named bonus in the Smartest DeFi Agent prize.
