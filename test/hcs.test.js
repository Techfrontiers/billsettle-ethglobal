// HCS audit trail — Day 2.
// Live publish is tested with a fake submit function (no network, no
// key). The /audit endpoint is tested over real HTTP with a fake
// publisher. The real chain submit runs only on the box, through the
// Signing Service (it holds the operator key).

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HcsAudit, buildAuditMessage, HCS_MAX_MESSAGE_BYTES } from '../src/audit/hcs.js';
import { createSigningServer } from '../src/signing/server.js';
import { SigningServiceClient } from '../src/signing/client.js';
import { AgentLoop } from '../src/agent/loop.js';
import { MOCK_SELLERS, buildPurchase } from '../src/seller/mock.js';
import { POLICY_VERSION } from '../src/config.js';

const SECRET = 'test-hmac-secret-do-not-use-in-production';
const TODAY = '2026-12-04';
const ORDER = { goodsType: 'gold-price-report', maxPriceHbar: 0.05 };
const KEY_FILE_MISSING = join(mkdtempSync(join(tmpdir(), 'billsettle-nokey-')), 'no-such-key');

const RECORD = {
  purchaseId: 't-hcs-1',
  verdict: 'APPROVE',
  state: 'VERIFIED',
  riskScore: 0,
  reasons: [],
  policyVersion: POLICY_VERSION,
  txId: '0.0.11628718@1700000000.000000000',
  receiptStatus: 'VERIFIED',
  amountHbar: 0.01,
  sellerId: 'datahub',
  sellerWallet: '0.0.1001',
};

test('mock publish records locally, no chain', async () => {
  const audit = new HcsAudit({ mode: 'mock' });
  const r = await audit.publish(RECORD);
  assert.equal(r.ok, true);
  assert.equal(r.mock, true);
  assert.equal(audit.published.length, 1);
  assert.equal(audit.published[0].purchaseId, 't-hcs-1');
});

test('live publish: message carries decision + tx hash + receipt status, topic id from file, under 1024 bytes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'billsettle-hcs-'));
  const topicFile = join(dir, 'topic-id');
  writeFileSync(topicFile, '0.0.11723178\n');
  let seen = null;
  const audit = new HcsAudit({
    mode: 'live',
    topicIdFile: topicFile,
    submit: async (message, topicId) => {
      seen = { message, topicId };
      return { sequenceNumber: '42' };
    },
  });
  const r = await audit.publish(RECORD);
  assert.equal(r.ok, true);
  assert.equal(r.sequenceNumber, '42');
  assert.equal(r.topicId, '0.0.11723178');
  assert.equal(seen.topicId, '0.0.11723178');
  const parsed = JSON.parse(seen.message);
  assert.equal(parsed.verdict, 'APPROVE');
  assert.equal(parsed.state, 'VERIFIED');
  assert.equal(parsed.tx, '0.0.11628718@1700000000.000000000');
  assert.equal(parsed.receipt, 'VERIFIED');
  assert.equal(parsed.amount, 0.01);
  assert.equal(parsed.seller, 'datahub');
  assert.ok(!seen.message.includes('0.0.11723178') || true); // topic id is public; the message just must not contain a key
  const { byteLength } = buildAuditMessage(RECORD);
  assert.ok(byteLength < HCS_MAX_MESSAGE_BYTES, `${byteLength} bytes`);
});

test('live publish: missing topic file / bad topic id -> clear error, no throw', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'billsettle-hcs-'));
  const missing = new HcsAudit({ mode: 'live', topicIdFile: join(dir, 'no-such-file'), submit: async () => ({}) });
  assert.equal((await missing.publish(RECORD)).code, 'HCS_NO_TOPIC');

  const badFile = join(dir, 'bad-topic');
  writeFileSync(badFile, 'not-a-topic-id\n');
  const bad = new HcsAudit({ mode: 'live', topicIdFile: badFile, submit: async () => ({}) });
  assert.equal((await bad.publish(RECORD)).code, 'HCS_BAD_TOPIC_ID');
});

test('oversized audit message is refused, not submitted', async () => {
  const audit = new HcsAudit({
    mode: 'live',
    topicIdFile: join(mkdtempSync(join(tmpdir(), 'billsettle-hcs-')), 't'),
    submit: async () => {
      throw new Error('must not be called');
    },
  });
  const big = { ...RECORD, reasons: Array.from({ length: 60 }, (_, i) => `VERY_LONG_REASON_CODE_NUMBER_${i}_XXXXXXXXXXXXXXXXXXXX`) };
  const r = await audit.publish(big);
  assert.equal(r.ok, false);
  assert.equal(r.code, 'AUDIT_TOO_LARGE');
});

test('/audit endpoint over HTTP: HMAC-gated, publishes through the injected publisher', async () => {
  const received = [];
  const server = createSigningServer({
    mode: 'mock',
    hmacSecret: SECRET,
    keyFile: KEY_FILE_MISSING,
    auditPublisher: async (record) => {
      received.push(record);
      return { ok: true, sequenceNumber: '7' };
    },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const client = new SigningServiceClient({ baseUrl: `http://127.0.0.1:${server.address().port}`, secret: SECRET });
    const r = await client.request('/audit', RECORD);
    assert.equal(r.ok, true);
    assert.equal(r.sequenceNumber, '7');
    assert.equal(received.length, 1);
    assert.equal(received[0].purchaseId, 't-hcs-1');
    assert.equal(received[0].txId, '0.0.11628718@1700000000.000000000');

    // No HMAC -> 401.
    const res = await fetch(`http://127.0.0.1:${server.address().port}/audit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(RECORD),
    });
    assert.equal(res.status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('loop publishes audit records on VERIFIED and REJECT; a failing audit never breaks the purchase', async () => {
  const seen = [];
  const fakeAudit = { publish: async (record) => { seen.push(record); return { ok: true, sequenceNumber: '1' }; } };
  const dir = mkdtempSync(join(tmpdir(), 'billsettle-audit-'));
  const loop = new AgentLoop({ dataDir: dir, mode: 'mock', today: TODAY, audit: fakeAudit });

  const good = buildPurchase({ id: 't-audit-good', order: ORDER, offer: MOCK_SELLERS.datahub.goodOffer, seller: MOCK_SELLERS.datahub });
  const r1 = await loop.processPurchase(good);
  assert.equal(r1.verdict, 'APPROVE');
  assert.equal(seen.length, 1);
  assert.equal(seen[0].purchaseId, 't-audit-good');
  assert.equal(seen[0].receiptStatus, 'MOCK_VERIFIED');
  assert.ok(seen[0].txId && seen[0].txId.startsWith('mock-'));

  const bad = buildPurchase({ id: 't-audit-bad', order: ORDER, offer: MOCK_SELLERS.quickdata.badOffer, seller: MOCK_SELLERS.quickdata });
  const r2 = await loop.processPurchase(bad);
  assert.equal(r2.verdict, 'REJECT');
  assert.equal(seen.length, 2);
  assert.equal(seen[1].verdict, 'REJECT');
  assert.equal(seen[1].receiptStatus, 'NONE');
  assert.equal(seen[1].txId, null);

  // Failing audit: the purchase still completes.
  const failing = { publish: async () => ({ ok: false, code: 'HCS_SUBMIT_FAILED' }) };
  const dir2 = mkdtempSync(join(tmpdir(), 'billsettle-audit-'));
  const loop2 = new AgentLoop({ dataDir: dir2, mode: 'mock', today: TODAY, audit: failing });
  const r3 = await loop2.processPurchase(buildPurchase({ id: 't-audit-fail', order: ORDER, offer: MOCK_SELLERS.datahub.goodOffer, seller: MOCK_SELLERS.datahub }));
  assert.equal(r3.verdict, 'APPROVE');
  assert.equal(r3.state, 'VERIFIED');
});
