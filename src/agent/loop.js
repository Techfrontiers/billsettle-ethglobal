// Agent Loop (Day 1, Dec 4).
// Owns the whole payment workflow as a state machine:
//
//   RECEIVED → ANALYSED → DECIDED → EXECUTED / REJECTED → VERIFIED
//
// - receive(bill): a bill arrives (image/message) — no manual entry.
// - analyse(bill): BillScope extracts amount, due date, payee.
// - decide(analysis): Policy Engine returns APPROVE / REJECT / NEEDS_APPROVAL + reason.
// - execute(decision): APPROVE only — hands the payment to the Signing Service,
//   then BillSettle pays on-chain and verifies the transaction.
// - REJECT path: no transaction is created, ever. Owner is notified with the reason.
// - Every state change is written to the decision log (Day 3: published to HCS).
//
// Day 1 scope: the loop + mock bills. No real chain transactions yet (Day 2).
