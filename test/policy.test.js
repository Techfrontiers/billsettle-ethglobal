// Policy Engine tests — Direction A (x402 buyer agent).
// Mirrors DAY1-PLAN-v2 §4 tests 2, 3, 4, 5, 7, 8, 11, translated from
// THB bills to HBAR purchases (per-purchase limit 0.05, daily 0.5).

import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../src/policy/engine.js';
import { MOCK_SELLERS, buildPurchase } from '../src/seller/mock.js';

const TODAY = '2026-12-04';
const ORDER = { goodsType: 'gold-price-report', maxPriceHbar: 0.05 };
const BASELINE = { medianHbar: 0.01, observations: 12, confidence: 0.8 };

function ctx(overrides = {}) {
  return { today: TODAY, sellerBaseline: BASELINE, ...overrides };
}

function purchase(overrides = {}) {
  return buildPurchase({
    id: 't-policy',
    order: ORDER,
    offer: MOCK_SELLERS.datahub.goodOffer,
    seller: MOCK_SELLERS.datahub,
    ...overrides,
  });
}

test('T2: 0.08 HBAR over the 0.05 per-purchase limit -> REJECT OVER_LIMIT', () => {
  const p = purchase();
  p.priceHbar = 0.08;
  const d = evaluate(p, ctx());
  assert.equal(d.verdict, 'REJECT');
  assert.ok(d.reasons.includes('OVER_LIMIT'));
});

test('T3: spent 0.48 + 0.05 would exceed the 0.5 daily limit -> NEEDS_APPROVAL', () => {
  const p = purchase();
  p.priceHbar = 0.05;
  const d = evaluate(p, ctx({ spentTodayHbar: 0.48 }));
  assert.equal(d.verdict, 'NEEDS_APPROVAL');
  assert.ok(d.reasons.includes('DAILY_LIMIT'));
});

test('T4: unknown seller (not on allowlist) -> REJECT NOT_IN_ALLOWLIST', () => {
  const p = buildPurchase({
    id: 't-unknown',
    order: ORDER,
    offer: {
      goodsType: 'gold-price-report',
      goodsDate: TODAY,
      goodsDescription: 'รายงานราคาทองคำประจำวันที่ 4 ธ.ค. 2026',
      priceHbar: 0.01,
    },
    seller: MOCK_SELLERS.quickdata,
  });
  const d = evaluate(p, ctx({ sellerBaseline: null }));
  assert.equal(d.verdict, 'REJECT');
  assert.ok(d.reasons.includes('NOT_IN_ALLOWLIST'));
});

test('T5: missing price / missing wallet -> REJECT INVALID_PURCHASE', () => {
  const noPrice = purchase();
  delete noPrice.priceHbar;
  assert.equal(evaluate(noPrice, ctx()).verdict, 'REJECT');
  assert.ok(evaluate(noPrice, ctx()).reasons.includes('INVALID_PURCHASE'));

  const noWallet = purchase();
  delete noWallet.sellerWallet;
  assert.equal(evaluate(noWallet, ctx()).verdict, 'REJECT');
  assert.ok(evaluate(noWallet, ctx()).reasons.includes('INVALID_PURCHASE'));
});

test('T7: price 5x the seller median but under the limit -> NEEDS_APPROVAL', () => {
  const p = purchase();
  p.priceHbar = 0.05; // 5x the 0.01 median, exactly at the hard limit
  const d = evaluate(p, ctx());
  assert.equal(d.verdict, 'NEEDS_APPROVAL');
  assert.ok(d.reasons.includes('PRICE_ANOMALY'));
});

test('T8: same seller, changed wallet -> REJECT WALLET_CHANGED', () => {
  const p = purchase();
  p.sellerWallet = '0.0.1999';
  const d = evaluate(p, ctx());
  assert.equal(d.verdict, 'REJECT');
  assert.ok(d.reasons.includes('WALLET_CHANGED'));
});

test('T11: owner feedback cannot override the 0.05 hard limit', () => {
  const p = purchase();
  p.priceHbar = 0.08;
  const d = evaluate(p, ctx({
    feedback: {
      approvedPatterns: [{
        sellerId: 'datahub',
        sellerWallet: '0.0.1001',
        goodsType: 'gold-price-report',
        priceHbar: 0.08,
      }],
    },
  }));
  assert.equal(d.verdict, 'REJECT');
  assert.ok(d.reasons.includes('OVER_LIMIT'));
});

test('English descriptions work too: gold approves, crude oil refuses', () => {
  const gold = purchase();
  gold.goodsDescription = 'Gold price report for Dec 4, 2026';
  const dGold = evaluate(gold, ctx());
  assert.equal(dGold.verdict, 'APPROVE');

  const oil = purchase();
  oil.goodsDescription = 'Crude oil price report for Dec 4, 2026';
  const dOil = evaluate(oil, ctx());
  assert.equal(dOil.verdict, 'REJECT');
  assert.ok(dOil.reasons.includes('GOODS_MISMATCH'));
});

test('T13-engine: a reservation counts against the daily budget', () => {
  const p = purchase();
  p.priceHbar = 0.05;
  const d = evaluate(p, ctx({ spentTodayHbar: 0.46, reservedHbar: 0.05 }));
  assert.equal(d.verdict, 'NEEDS_APPROVAL');
  assert.ok(d.reasons.includes('DAILY_LIMIT'));
});
