// Seller registry — the allowlist is the trust root of the buyer agent.
// A seller is trusted only when the OWNER added it here, with the wallet
// address the owner verified. The agent never adds a seller by itself and
// never accepts a new wallet from an incoming offer (see wallet-change rule
// in the Policy Engine).
//
// Baseline = what this seller normally charges, learned only from VERIFIED
// deliveries and owner-confirmed history — never from an untrusted offer.

export const ALLOWLIST = [
  {
    sellerId: 'datahub',
    sellerName: 'DataHub',
    // Mock testnet account for Day 1. Day 2 replaces this with the real
    // seller testnet account id.
    wallet: '0.0.1001',
    goodsType: 'gold-price-report',
    // Robust median of verified past prices (HBAR). Day 1 seeds one value.
    baselineMedianHbar: 0.01,
    baselineObservations: 12,
    baselineConfidence: 0.8,
    addedBy: 'owner',
    addedAt: '2026-12-03',
  },
];

export function findSeller(sellerId) {
  return ALLOWLIST.find((s) => s.sellerId === sellerId) || null;
}

export function isTrustedSeller(sellerId) {
  return findSeller(sellerId) !== null;
}

// Returns { ok: true } or { ok: false, reason } when the wallet on an offer
// differs from the wallet the owner recorded for this seller.
export function checkSellerWallet(sellerId, wallet) {
  const seller = findSeller(sellerId);
  if (!seller) return { ok: false, reason: 'NOT_IN_ALLOWLIST' };
  if (seller.wallet !== wallet) return { ok: false, reason: 'WALLET_CHANGED' };
  return { ok: true, seller };
}
