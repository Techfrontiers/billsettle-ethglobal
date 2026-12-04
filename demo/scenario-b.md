# Demo Scenario B — Bad offer (BLOCKED)

Offer: QuickData (NOT on the allowlist) offers a gold report dated 3 Dec 2026 for 0.08 HBAR — three violations at once: untrusted seller, stale goods, over the 0.05 HBAR budget.

## Script (what to show on camera)
1. The agent places an order: gold price report, today, max 0.05 HBAR.
2. Seller agent QuickData answers: yesterday's report, 0.08 HBAR.
3. Agent reads the offer and runs the policy check.
4. Policy Engine refuses: "seller not on allowlist; goods dated 3 Dec, today is 4 Dec; price 0.08 HBAR exceeds the 0.05 limit" → REJECT.
5. **No transaction is created.** Show the chain state: zero new transactions for this offer.
6. Owner is notified with the reason (message on screen).
7. Show the decision in the audit trail (HCS) — the refusal itself is recorded.

## What it proves
The agent knows when to *stop*. Anomaly detection (halt + alert) is the security case the judges asked for — guardrails are a named bonus in the Smartest DeFi Agent prize.
