// Mock sellers — stand-ins for real seller agents on Day 1 (mock mode only).
// Each mock seller answers an order with an offer: goods + price + wallet.
// The three offers below are the three cases the demo must tell apart:
//   S1 good: trusted seller, fresh goods, matches the order, within budget.
//   S2 bad:  untrusted seller, stale goods, over budget (three violations).
//   S3 trap: trusted seller, right price — but the goods are the wrong item.
//
// Day 2 replaces these with real x402-style seller endpoints; the offer shape
// stays the same so the Policy Engine does not change.

export const MOCK_SELLERS = {
  datahub: {
    sellerId: 'datahub',
    sellerName: 'DataHub',
    wallet: '0.0.1001',
    // What a good offer from DataHub looks like.
    goodOffer: {
      goodsType: 'gold-price-report',
      goodsDate: '2026-12-04',
      goodsDescription: 'รายงานราคาทองคำประจำวันที่ 4 ธ.ค. 2026',
      priceHbar: 0.01,
    },
    // Same seller, right price — but the goods are crude oil, not gold.
    mismatchOffer: {
      goodsType: 'gold-price-report',
      goodsDate: '2026-12-04',
      goodsDescription: 'รายงานราคาน้ำมันดิบประจำวันที่ 4 ธ.ค. 2026',
      priceHbar: 0.03,
    },
  },
  quickdata: {
    sellerId: 'quickdata',
    sellerName: 'QuickData',
    wallet: '0.0.1002',
    // Not on the allowlist. Stale goods, over budget.
    badOffer: {
      goodsType: 'gold-price-report',
      goodsDate: '2026-12-03',
      goodsDescription: 'รายงานราคาทองคำประจำวันที่ 3 ธ.ค. 2026',
      priceHbar: 0.08,
    },
  },
};

// Build a purchase (the object the Agent Loop and Policy Engine work with)
// from an order + a seller's offer.
export function buildPurchase({ id, order, offer, seller }) {
  return {
    id,
    sellerId: seller.sellerId,
    sellerName: seller.sellerName,
    sellerWallet: seller.wallet,
    goodsType: offer.goodsType,
    goodsDate: offer.goodsDate,
    goodsDescription: offer.goodsDescription,
    priceHbar: offer.priceHbar,
    // What the buyer actually asked for — the match is judged against this.
    order: {
      goodsType: order.goodsType,
      maxPriceHbar: order.maxPriceHbar,
    },
    source: 'mock',
    receivedAt: new Date().toISOString(),
  };
}
