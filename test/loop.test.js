// Agent Loop tests — Direction A. Mirrors DAY1-PLAN-v2 §4 tests 1, 6, 9,
// 10, 13, 14, 15. Every test uses its own temp data dir; nothing touches
// the chain.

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
  const dir = mkdtempSync(join(tmpdir(), 'billsettle-test-'));
  return new AgentLoop({ dataDir: dir, mode: 'mock', today: TODAY });
}

function goodPurchase(id = 't-loop-good') {
  return buildPurchase({ id, order: ORDER, offer: MOCK_SELLERS.datahub.goodOffer, seller: MOCK_SELLERS.datahub });
}

test('T1: trusted seller, normal 0.01 HBAR -> APPROVE, full mock loop', async () => {
  const loop = freshLoop();
  const r = await loop.processPurchase(goodPurchase());
  assert.equal(r.verdict, 'APPROVE');
  assert.equal(r.state, 'VERIFIED');
  assert.equal(r.receipt.mock, true);
  assert.equal(r.signingCalls, 1);
});

test('T6: duplicate of an executed purchase -> idempotent no-op, no second signing', async () => {
  const loop = freshLoop();
  const p = goodPurchase('t-dup');
  const first = await loop.processPurchase(p);
  assert.equal(first.verdict, 'APPROVE');
  const second = await loop.processPurchase(p);
  assert.equal(second.duplicate, true);
  assert.equal(second.verdict, 'APPROVE');
  assert.equal(loop.signingCalls, 1);
});

test('T9: owner approved this pattern before -> next matching purchase APPROVEs', async () => {
  const loop = freshLoop();
  const seed = goodPurchase('t-seed');
  loop.recordFeedback({ purchase: seed, action: 'approve', ownerId: 'owner-1' });
  const r = await loop.processPurchase(goodPurchase('t-next'));
  assert.equal(r.verdict, 'APPROVE');
});

test('T10: wallet changes after owner approved a prior pattern -> REJECT', async () => {
  const loop = freshLoop();
  const seed = goodPurchase('t-seed-2');
  loop.recordFeedback({ purchase: seed, action: 'approve', ownerId: 'owner-1' });
  const changed = goodPurchase('t-changed');
  changed.sellerWallet = '0.0.1999';
  const r = await loop.processPurchase(changed);
  assert.equal(r.verdict, 'REJECT');
  assert.equal(r.state, 'BLOCKED');
  assert.ok(r.decision.reasons.includes('WALLET_CHANGED'));
  assert.equal(loop.signingCalls, 0);
});

test('T13: two purchases together cannot exceed the daily limit', async () => {
  const loop = freshLoop();
  loop.store.state.spentTodayHbar = 0.49;
  loop.store.save();
  // Normal price (0.01 = the seller median): no anomaly, no risk points —
  // the daily budget is the only thing that can stop the second one.
  const a = goodPurchase('t-a');
  const b = goodPurchase('t-b');
  const [ra, rb] = await Promise.all([loop.processPurchase(a), loop.processPurchase(b)]);
  const verdicts = [ra.verdict, rb.verdict].sort();
  assert.deepEqual(verdicts, ['APPROVE', 'NEEDS_APPROVAL']);
  assert.ok(loop.store.state.spentTodayHbar <= 0.5);
});

test('T14: restart keeps owner feedback and decision history', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'billsettle-restart-'));
  const loop1 = new AgentLoop({ dataDir: dir, mode: 'mock', today: TODAY });
  const seed = goodPurchase('t-persist');
  loop1.recordFeedback({ purchase: seed, action: 'approve', ownerId: 'owner-1' });
  await loop1.processPurchase(seed);

  const loop2 = new AgentLoop({ dataDir: dir, mode: 'mock', today: TODAY });
  assert.equal(loop2.store.state.feedback.approvedPatterns.length, 1);
  assert.ok(loop2.store.state.seen['t-persist']);
  // Same purchase id on the restarted loop is still a duplicate, not a repay.
  const again = await loop2.processPurchase(goodPurchase('t-persist'));
  assert.equal(again.duplicate, true);
  assert.equal(loop2.signingCalls, 0);
});

test('T15: rejected purchase traverses the loop -> BLOCKED, zero signing calls', async () => {
  const loop = freshLoop();
  const bad = buildPurchase({
    id: 't-blocked',
    order: ORDER,
    offer: MOCK_SELLERS.quickdata.badOffer,
    seller: MOCK_SELLERS.quickdata,
  });
  const r = await loop.processPurchase(bad);
  assert.equal(r.verdict, 'REJECT');
  assert.equal(r.state, 'BLOCKED');
  assert.equal(loop.signingCalls, 0);
  assert.equal(r.receipt, undefined);
});

test('T6b: duplicate return carries the original decision (demo must not crash on re-run)', async () => {
  const loop = freshLoop();
  const p = goodPurchase('t-dup-decision');
  const first = await loop.processPurchase(p);
  assert.equal(first.verdict, 'APPROVE');
  const second = await loop.processPurchase(p);
  assert.equal(second.duplicate, true);
  assert.ok(second.decision, 'duplicate must include the original decision');
  assert.equal(second.decision.verdict, 'APPROVE');
  assert.equal(second.decision.policyVersion, 'a-1.0.0');
});

test('owner approval can override the daily limit but never a hard rule', async () => {
  const loop = freshLoop();
  loop.store.state.spentTodayHbar = 0.48;
  loop.store.save();
  const p = goodPurchase('t-pending');
  p.priceHbar = 0.05;
  const held = await loop.processPurchase(p);
  assert.equal(held.verdict, 'NEEDS_APPROVAL');
  assert.equal(held.state, 'PENDING_APPROVAL');

  const approved = await loop.approvePending(p, { ownerId: 'owner-1', reason: 'daily top-up' });
  assert.equal(approved.ok, true);
  assert.equal(approved.verdict, 'APPROVE');
  assert.equal(approved.state, 'VERIFIED');

  // The same trick on an over-limit purchase must fail: hard rule stands.
  const loop2 = freshLoop();
  const over = goodPurchase('t-over');
  over.priceHbar = 0.08;
  const heldOver = await loop2.processPurchase(over);
  assert.equal(heldOver.state, 'BLOCKED'); // hard REJECT, never PENDING
  const tryApprove = await loop2.approvePending(over, { ownerId: 'owner-1' });
  assert.equal(tryApprove.ok, false);
});
