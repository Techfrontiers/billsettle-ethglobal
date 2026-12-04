// Seller endpoint over real HTTP — Day 2.
// Starts real seller servers (DataHub + QuickData) and a real signing
// server on ephemeral ports, then runs the agent against them. No chain,
// no key — the signing server runs in mock mode.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSellerServer } from '../src/seller/server.js';
import { createSigningServer } from '../src/signing/server.js';
import { SigningServiceClient } from '../src/signing/client.js';
import { fetchOffer, fetchGoods, buildPurchaseFromOffer, verifyDelivery } from '../src/seller/client.js';
import { AgentLoop } from '../src/agent/loop.js';
import { evaluate, todayIn } from '../src/policy/engine.js';

const SECRET = 'test-hmac-secret-do-not-use-in-production';
const TODAY = todayIn('Asia/Bangkok');
const ORDER = { goodsType: 'gold-price-report', maxPriceHbar: 0.05 };
const KEY_FILE_MISSING = join(mkdtempSync(join(tmpdir(), 'billsettle-nokey-')), 'no-such-key');

async function startSeller(options) {
  const server = createSellerServer(options);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

async function startSigner() {
  const server = createSigningServer({ mode: 'mock', hmacSecret: SECRET, keyFile: KEY_FILE_MISSING });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const client = new SigningServiceClient({ baseUrl: `http://127.0.0.1:${server.address().port}`, secret: SECRET });
  return { server, client };
}

async function stop(server) {
  await new Promise((resolve) => server.close(resolve));
}

test('DataHub /offer: allowlisted wallet, today, 0.01 HBAR, x402 payment block', async () => {
  const { server, url } = await startSeller({});
  try {
    const offer = await fetchOffer({ baseUrl: url });
    assert.equal(offer.sellerId, 'datahub');
    assert.equal(offer.sellerWallet, '0.0.1001');
    assert.equal(offer.goodsType, 'gold-price-report');
    assert.equal(offer.goodsDate, TODAY);
    assert.equal(offer.priceHbar, 0.01);
    assert.equal(offer.payment.scheme, 'x402');
    assert.equal(offer.payment.network, 'hedera-testnet');
    assert.equal(offer.payment.currency, 'HBAR');
    assert.equal(offer.payment.payTo, '0.0.1001');
    const health = await (await fetch(`${url}/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.sellerWallet, '0.0.1001');
  } finally {
    await stop(server);
  }
});

test('offer -> purchase -> policy APPROVE (same shape as mock offers)', async () => {
  const { server, url } = await startSeller({});
  try {
    const offer = await fetchOffer({ baseUrl: url });
    const purchase = buildPurchaseFromOffer({ id: 't-http-s1', order: ORDER, offer });
    assert.equal(purchase.source, 'x402');
    const d = evaluate(purchase, {
      today: TODAY,
      spentTodayHbar: 0,
      reservedHbar: 0,
      seenPurchaseIds: new Set(),
      feedback: { approvedPatterns: [], rejectedPatterns: [] },
      sellerBaseline: { medianHbar: 0.01, observations: 12, confidence: 0.8 },
    });
    assert.equal(d.verdict, 'APPROVE');
  } finally {
    await stop(server);
  }
});

test('variants: mismatch / stale / overlimit are all REJECTed by the policy', async () => {
  const { server, url } = await startSeller({});
  try {
    const cases = [
      ['mismatch', 'GOODS_MISMATCH'],
      ['stale', 'STALE_GOODS'],
      ['overlimit', 'OVER_LIMIT'],
    ];
    for (const [variant, code] of cases) {
      const offer = await fetchOffer({ baseUrl: url, variant });
      const purchase = buildPurchaseFromOffer({ id: `t-http-${variant}`, order: ORDER, offer });
      const d = evaluate(purchase, {
        today: TODAY,
        spentTodayHbar: 0,
        reservedHbar: 0,
        seenPurchaseIds: new Set(),
        feedback: { approvedPatterns: [], rejectedPatterns: [] },
        sellerBaseline: { medianHbar: 0.01, observations: 12, confidence: 0.8 },
      });
      assert.equal(d.verdict, 'REJECT', variant);
      assert.ok(d.reasons.includes(code), `${variant}: ${d.reasons}`);
    }
  } finally {
    await stop(server);
  }
});

test('QuickData endpoint: offer is real HTTP, but the seller is NOT on the allowlist', async () => {
  const { server, url } = await startSeller({
    sellerId: 'quickdata',
    sellerName: 'QuickData',
    sellerWallet: '0.0.1002',
    priceHbar: 0.08,
    dateOffsetDays: -1,
  });
  try {
    const offer = await fetchOffer({ baseUrl: url });
    assert.equal(offer.sellerId, 'quickdata');
    assert.equal(offer.sellerWallet, '0.0.1002');
    const purchase = buildPurchaseFromOffer({ id: 't-http-s2', order: ORDER, offer });
    const d = evaluate(purchase, {
      today: TODAY,
      spentTodayHbar: 0,
      reservedHbar: 0,
      seenPurchaseIds: new Set(),
      feedback: { approvedPatterns: [], rejectedPatterns: [] },
      sellerBaseline: null,
    });
    assert.equal(d.verdict, 'REJECT');
    assert.ok(d.reasons.includes('NOT_IN_ALLOWLIST'));
  } finally {
    await stop(server);
  }
});

test('end-to-end over HTTP: S1 APPROVE + VERIFIED + delivery verified; S2/S3 REJECT, zero signing', async () => {
  const datahub = await startSeller({});
  const quickdata = await startSeller({
    sellerId: 'quickdata',
    sellerName: 'QuickData',
    sellerWallet: '0.0.1002',
    priceHbar: 0.08,
    dateOffsetDays: -1,
  });
  const signer = await startSigner();
  try {
    const dir = mkdtempSync(join(tmpdir(), 'billsettle-e2e-'));
    const loop = new AgentLoop({
      dataDir: dir,
      mode: 'mock',
      today: TODAY,
      signing: signer.client,
      seller: { fetchGoods: (purchaseId) => fetchGoods({ baseUrl: datahub.url, purchaseId }) },
    });

    // S1: good offer over HTTP.
    const goodOffer = await fetchOffer({ baseUrl: datahub.url });
    const p1 = buildPurchaseFromOffer({ id: 'e2e-s1', order: ORDER, offer: goodOffer });
    const r1 = await loop.processPurchase(p1);
    assert.equal(r1.verdict, 'APPROVE');
    assert.equal(r1.state, 'VERIFIED');
    assert.equal(r1.receipt.mock, true);
    assert.equal(r1.delivery.ok, true);
    assert.equal(loop.signingCalls, 1);

    // S2: untrusted seller over HTTP.
    const badOffer = await fetchOffer({ baseUrl: quickdata.url });
    const p2 = buildPurchaseFromOffer({ id: 'e2e-s2', order: ORDER, offer: badOffer });
    const r2 = await loop.processPurchase(p2);
    assert.equal(r2.verdict, 'REJECT');
    assert.equal(r2.state, 'BLOCKED');
    assert.equal(loop.signingCalls, 1);

    // S3: trusted seller, wrong goods, over HTTP.
    const trapOffer = await fetchOffer({ baseUrl: datahub.url, variant: 'mismatch' });
    const p3 = buildPurchaseFromOffer({ id: 'e2e-s3', order: ORDER, offer: trapOffer });
    const r3 = await loop.processPurchase(p3);
    assert.equal(r3.verdict, 'REJECT');
    assert.equal(r3.state, 'BLOCKED');
    assert.ok(r3.decision.reasons.includes('GOODS_MISMATCH'));
    assert.equal(loop.signingCalls, 1);
  } finally {
    await stop(datahub.server);
    await stop(quickdata.server);
    await stop(signer.server);
  }
});

test('/goods returns the goods; verifyDelivery passes on a match, fails on tampering', async () => {
  const { server, url } = await startSeller({});
  try {
    const offer = await fetchOffer({ baseUrl: url });
    const purchase = buildPurchaseFromOffer({ id: 't-goods', order: ORDER, offer });
    const goods = await fetchGoods({ baseUrl: url, purchaseId: purchase.id });
    assert.equal(goods.purchaseId, purchase.id);
    assert.equal(verifyDelivery({ purchase, goods }).ok, true);
    assert.equal(verifyDelivery({ purchase, goods: { ...goods, goodsType: 'oil-price-report' } }).ok, false);
    assert.equal(verifyDelivery({ purchase, goods: { ...goods, goodsDate: '2020-01-01' } }).ok, false);
  } finally {
    await stop(server);
  }
});
