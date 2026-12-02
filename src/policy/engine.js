// Policy Engine (Day 1, Dec 4).
// Pure rules — no chain access, no keys. evaluate() takes an analysed bill and
// returns { verdict, reason } where verdict is one of:
//   APPROVE | REJECT | NEEDS_APPROVAL
//
// Locked rules (from the project scope):
// - Per-bill spending limit: 2,000 THB. Over it → REJECT, no transaction.
// - Allowlist: payee must be on the list. Unknown payee → NEEDS_APPROVAL.
// - Daily limit: decided on Day 1 (propose 5,000 THB/day), over it → NEEDS_APPROVAL.
// - Risk rules: missing amount, missing payee, due date in the past,
//   duplicate of an already-paid bill → REJECT or NEEDS_APPROVAL with a reason.
//
// The Signing Service re-checks the same verdict before signing (Day 2).
// A rejection must always carry a human-readable reason — that reason is what
// the owner sees in the notification and what the demo shows for Scenario B.
