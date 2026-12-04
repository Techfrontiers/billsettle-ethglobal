// Seller agent — standalone server (Day 2).
//
// A real seller process on localhost (127.0.0.1:28082 for DataHub, 28083
// for QuickData). It serves a digital good with an x402-style offer and
// delivers the goods after payment. The identity is env-driven so the
// same code runs both seller agents:
//
//   SELLER_ID=quickdata SELLER_NAME=QuickData SELLER_WALLET=0.0.1002
//   PRICE_HBAR=0.08 GOODS_DATE_OFFSET_DAYS=-1 \
//   BILLSETTLE_SELLER_PORT=28083 node src/seller/server.js
//
// Endpoints:
//   GET /health — { ok, sellerId, wallet, priceHbar, goodsDate }.
//   GET /offer?variant=good|mismatch|stale|overlimit — the x402 offer:
//     seller + goods + price + payment instructions (scheme x402,
//     network hedera-testnet, currency HBAR, payTo = the seller wallet).
//     The wallet comes from this server's own config, never from a
//     request parameter — the buyer checks it against its allowlist.
//   GET /goods/:purchaseId — the delivered goods for a paid purchase.
//
// The offer's goodsDate is always "today" in Asia/Bangkok unless
// GOODS_DATE_OFFSET_DAYS moves it (QuickData serves yesterday's report:
// stale by design). Variants exist so the demo can show the agent
// refusing a bad offer from a trusted seller over real HTTP.
//
// Limitation (documented, Day 3 if time): the seller delivers without
// checking the chain for payment. The buyer's proof is its own verified
// receipt (chain/pay.js verifyRecord); seller-side chain verification
// is not part of Day 2.

import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { todayIn } from '../policy/engine.js';
import { SELLER_PORT } from '../config.js';

function goodsDate(offsetDays = 0) {
  const now = new Date(Date.now() + offsetDays * 86400_000);
  return todayIn('Asia/Bangkok', now);
}

// Options: { sellerId, sellerName, sellerWallet, goodsType, priceHbar,
// dateOffsetDays, goodsDescriptionTpl }. Defaults = DataHub.
export function createSellerServer(options = {}) {
  const sellerId = options.sellerId || process.env.SELLER_ID || 'datahub';
  const sellerName = options.sellerName || process.env.SELLER_NAME || 'DataHub';
  const sellerWallet = options.sellerWallet || process.env.SELLER_WALLET || '0.0.1001';
  const goodsType = options.goodsType || process.env.GOODS_TYPE || 'gold-price-report';
  const priceHbar = Number(options.priceHbar ?? process.env.PRICE_HBAR ?? 0.01);
  const dateOffsetDays = Number(options.dateOffsetDays ?? process.env.GOODS_DATE_OFFSET_DAYS ?? 0);
  const goodsDescriptionTpl =
    options.goodsDescriptionTpl || process.env.GOODS_DESCRIPTION || 'Gold price report for {date}';

  function describe(date) {
    return goodsDescriptionTpl.replace('{date}', date);
  }

  function buildOffer(variant = 'good') {
    const today = goodsDate(dateOffsetDays);
    const offer = {
      sellerId,
      sellerName,
      sellerWallet,
      goodsType,
      goodsDate: today,
      goodsDescription: describe(today),
      priceHbar,
      payment: {
        scheme: 'x402',
        network: 'hedera-testnet',
        currency: 'HBAR',
        amount: String(priceHbar),
        payTo: sellerWallet,
      },
      delivery: { method: 'GET', path: '/goods/:purchaseId' },
    };
    if (variant === 'mismatch') {
      // Trusted seller, right price band — but the goods are the wrong item.
      offer.goodsDescription = `Crude oil price report for ${today}`;
      offer.priceHbar = 0.03;
      offer.payment.amount = '0.03';
    } else if (variant === 'stale') {
      const yesterday = goodsDate(dateOffsetDays - 1);
      offer.goodsDate = yesterday;
      offer.goodsDescription = describe(yesterday);
    } else if (variant === 'overlimit') {
      offer.priceHbar = 0.08;
      offer.payment.amount = '0.08';
    } else if (variant !== 'good') {
      return null;
    }
    return offer;
  }

  function buildGoods(purchaseId) {
    const date = goodsDate(dateOffsetDays);
    return {
      purchaseId,
      sellerId,
      sellerName,
      goodsType,
      goodsDate: date,
      goodsDescription: describe(date),
      content: {
        report: `GOLD PRICE REPORT ${date}`,
        unit: 'THB per gram (96.5% gold)',
        // Demo payload — a real seller would return the report itself.
        note: 'Demo content: the agent verifies type + date + description match the order, not the market data.',
      },
      deliveredAt: new Date().toISOString(),
    };
  }

  function send(res, status, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
    res.end(body);
  }

  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const path = url.pathname;
    try {
      if (req.method === 'GET' && path === '/health') {
        return send(res, 200, {
          ok: true,
          service: 'billsettle-seller',
          sellerId,
          sellerName,
          sellerWallet,
          goodsType,
          priceHbar,
          goodsDate: goodsDate(dateOffsetDays),
        });
      }
      if (req.method === 'GET' && path === '/offer') {
        const offer = buildOffer(url.searchParams.get('variant') || 'good');
        if (!offer) return send(res, 400, { ok: false, code: 'BAD_VARIANT', detail: 'variant must be good|mismatch|stale|overlimit' });
        return send(res, 200, offer);
      }
      const goodsMatch = /^\/goods\/([A-Za-z0-9._-]+)$/.exec(path);
      if (req.method === 'GET' && goodsMatch) {
        return send(res, 200, buildGoods(goodsMatch[1]));
      }
      return send(res, 404, { ok: false, code: 'NOT_FOUND', detail: `${req.method} ${path}` });
    } catch (err) {
      console.error(`[seller:${sellerId}] ${req.method} ${path} failed:`, err.message);
      return send(res, 500, { ok: false, code: 'INTERNAL', detail: String(err.message) });
    }
  });
  server.sellerId = sellerId;
  return server;
}

// Run as a script: node src/seller/server.js
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const port = Number(process.env.BILLSETTLE_SELLER_PORT || SELLER_PORT);
  const server = createSellerServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`[seller:${server.sellerId}] listening on 127.0.0.1:${port}`);
  });
}
