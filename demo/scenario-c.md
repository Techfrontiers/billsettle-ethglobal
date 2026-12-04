# Demo Scenario C — Trap: right price, wrong goods (BLOCKED)

Offer: DataHub (trusted seller) offers a report for 0.03 HBAR — within budget, from a trusted seller. But the goods are a **crude-oil report**, not the gold report the agent ordered.

## Script (what to show on camera)
1. The agent places an order: gold price report, today, max 0.05 HBAR.
2. Seller agent DataHub answers: 0.03 HBAR — and the description says "crude oil report".
3. Agent reads what it is actually buying, not just the price tag.
4. Policy Engine refuses: "ordered gold, offered crude oil" → REJECT (GOODS_MISMATCH).
5. **No transaction is created.** The trusted seller's name did not save a wrong item.
6. Owner is notified with the reason.

## What it proves
The agent checks the goods, not just the seller and the price. A trusted name is not a blank cheque — this is the subtle case that separates a rule engine from a real buyer, and it is the case a live model test (Dec 4) showed every model must catch.
