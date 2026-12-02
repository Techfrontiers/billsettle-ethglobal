// BillSettle payment (Day 2, Dec 5).
// Executes the approved payment on Hedera testnet and verifies the transaction:
//   - builds the transfer (operator → merchant wallet),
//   - asks the Signing Service to sign it (policy already approved it),
//   - submits it, waits for the receipt, returns the tx hash.
// A payment that is not APPROVED never reaches this module at all.
