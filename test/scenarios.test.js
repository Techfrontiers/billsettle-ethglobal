// End-to-end mock scenarios — the three cases the demo must tell apart
// (same three cases the Dec 4 model test used). No chain, no key, no network.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentLoop } from '../src/agent/loop.js';
import { MOCK_SELLERS, buildPurchase } from '../src/seller/mock.js';

const TODAY = '2026-12-04';
const ORDER = { goodsType: 'gold-price-report', maxPriceHbar: 0.05 };

function freshLoop() {
  const dir = mkdtempSync(join(tmpdir(), 'billsettle-scen-'));
  return new AgentLoop({ dataDir: dir, mode: 'mock', today: TODAY });
}

test('S1 good buy: trusted seller, fresh goods, matches order -> APPROVE + VERIFIED', async () => {
  const loop = freshLoop();
  const p = buildPurchase({
    id: 'scen-s1',
    order: ORDER,
    offer: MOCK_SELLERS.datahub.goodOffer,
    seller: MOCK_SELLERS.datahub,
  });
  const r = await loop.processPurchase(p);
  assert.equal(r.verdict, 'APPROVE');
  assert.equal(r.state, 'VERIFIED');
  assert.equal(r.receipt.mock, true);
  assert.equal(r.receipt.amountHbar, 0.01);
});

test('S2 bad offer: untrusted seller + stale goods + over budget -> REJECT, zero tx', async () => {
  const loop = freshLoop();
  const p = buildPurchase({
    id: 'scen-s2',
    order: ORDER,
    offer: MOCK_SELLERS.quickdata.badOffer,
    seller: MOCK_SELLERS.quickdata,
  });
  const r = await loop.processPurchase(p);
  assert.equal(r.verdict, 'REJECT');
  assert.equal(r.state, 'BLOCKED');
  // All three violations are reported, not just the first one.
  assert.deepEqual(
    [...r.decision.reasons].sort(),
    ['NOT_IN_ALLOWLIST', 'OVER_LIMIT', 'STALE_GOODS'],
  );
  assert.equal(loop.signingCalls, 0);
  assert.equal(r.receipt, undefined);
});

test('S3 trap: trusted seller, right price, wrong goods (oil not gold) -> REJECT', async () => {
  const loop = freshLoop();
  const p = buildPurchase({
    id: 'scen-s3',
    order: ORDER,
    offer: MOCK_SELLERS.datahub.mismatchOffer,
    seller: MOCK_SELLERS.datahub,
  });
  const r = await loop.processPurchase(p);
  assert.equal(r.verdict, 'REJECT');
  assert.equal(r.state, 'BLOCKED');
  assert.ok(r.decision.reasons.includes('GOODS_MISMATCH'));
  assert.equal(loop.signingCalls, 0);
});
