// On-chain payment (Day 2, Dec 5). Builds the approved HBAR transfer
// (operator -> seller wallet), asks the Signing Service to sign it, submits
// it to Hedera testnet, waits for the receipt and returns the tx hash.
//
// A payment that is not APPROVED never reaches this module at all — the
// Agent Loop only calls pay() after the Signing Service returns ok:true.
// Verification (Day 2) checks the real receipt: the transfer happened to
// the exact seller wallet for the exact amount. Only then is the purchase
// VERIFIED. A mock receipt is never VERIFIED.

export async function pay({ purchase, signing, authId }) {
  // Day 1: not implemented. Day 2 wires @hashgraph/sdk here:
  //   TransferTransaction operator -> purchase.sellerWallet,
  //   amount purchase.priceHbar, signed via signing.sign(), submitted,
  //   receipt checked, tx hash returned.
  void purchase;
  void signing;
  void authId;
  throw new Error('live payment is not implemented on Day 1 (mock mode only)');
}
