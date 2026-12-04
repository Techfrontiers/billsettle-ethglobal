// Seller client — Day 2.
//
// Fetches an x402 offer from a seller agent over HTTP and converts it
// into the purchase shape the Policy Engine and Agent Loop work with
// (the same shape mock.js buildPurchase produces, so the policy does
// not change). The seller's wallet comes from the offer itself — the
// Policy Engine then checks it against the allowlist, exactly as it
// did for mock offers.

export async function fetchOffer({ baseUrl, variant = 'good', fetchImpl = fetch } = {}) {
  const url = `${baseUrl.replace(/\/$/, '')}/offer?variant=${encodeURIComponent(variant)}`;
  const res = await fetchImpl(url);
  const offer = await res.json();
  if (!res.ok || offer.ok === false) {
    throw new Error(`SELLER_OFFER_FAILED: HTTP ${res.status} ${offer.code || ''} ${offer.detail || ''}`.trim());
  }
  return offer;
}

export async function fetchGoods({ baseUrl, purchaseId, fetchImpl = fetch } = {}) {
  const url = `${baseUrl.replace(/\/$/, '')}/goods/${encodeURIComponent(purchaseId)}`;
  const res = await fetchImpl(url);
  const goods = await res.json();
  if (!res.ok || goods.ok === false) {
    throw new Error(`SELLER_GOODS_FAILED: HTTP ${res.status} ${goods.code || ''} ${goods.detail || ''}`.trim());
  }
  return goods;
}

// Build a purchase from an order + a fetched offer. The buyer generates
// the purchase id before fetching, so the id is stable across retries.
export function buildPurchaseFromOffer({ id, order, offer }) {
  return {
    id,
    sellerId: offer.sellerId,
    sellerName: offer.sellerName,
    sellerWallet: offer.sellerWallet,
    goodsType: offer.goodsType,
    goodsDate: offer.goodsDate,
    goodsDescription: offer.goodsDescription,
    priceHbar: offer.priceHbar,
    order: {
      goodsType: order.goodsType,
      maxPriceHbar: order.maxPriceHbar,
    },
    source: 'x402',
    receivedAt: new Date().toISOString(),
  };
}

// Verify delivered goods match the purchase that was paid for.
// Returns { ok: true } or { ok: false, reason } — the loop turns a
// mismatch into a FAILED delivery (the money already left; this is a
// dispute, not a second payment).
export function verifyDelivery({ purchase, goods }) {
  if (!goods) return { ok: false, reason: 'DELIVERY_EMPTY' };
  if (goods.goodsType !== purchase.goodsType) return { ok: false, reason: 'DELIVERY_GOODS_MISMATCH' };
  if (goods.goodsDate !== purchase.goodsDate) return { ok: false, reason: 'DELIVERY_STALE' };
  if (goods.goodsDescription !== purchase.goodsDescription) {
    return { ok: false, reason: 'DELIVERY_DESCRIPTION_MISMATCH' };
  }
  return { ok: true };
}
