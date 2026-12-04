// Signing Service tests — Direction A. Mirrors DAY1-PLAN-v2 §4 test 12:
// expired, reused, or mismatched authorization must be refused, and
// nothing is ever signed without a valid APPROVE decision.

import test from 'node:test';
import assert from 'node:assert/strict';
import { SigningService } from '../src/signing/service.js';
import { POLICY_VERSION } from '../src/config.js';

const PURCHASE = { id: 't-sign', sellerWallet: '0.0.1001', priceHbar: 0.01 };
const DECISION = { verdict: 'APPROVE', policyVersion: POLICY_VERSION };

function authorizedService() {
  const s = new SigningService({ mode: 'mock' });
  const { auth } = s.issueAuthorization({ purchase: PURCHASE, decision: DECISION });
  return { s, auth };
}

test('T12a: expired authorization -> refused', () => {
  const { s, auth } = authorizedService();
  s.authorizations.get(auth.id).expiresAt = Date.now() - 1;
  const r = s.sign({ authId: auth.id, sellerWallet: '0.0.1001', amountHbar: 0.01 });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'AUTHORIZATION_EXPIRED');
});

test('T12b: reused authorization -> refused', () => {
  const { s, auth } = authorizedService();
  const first = s.sign({ authId: auth.id, sellerWallet: '0.0.1001', amountHbar: 0.01 });
  assert.equal(first.ok, true);
  const second = s.sign({ authId: auth.id, sellerWallet: '0.0.1001', amountHbar: 0.01 });
  assert.equal(second.ok, false);
  assert.equal(second.code, 'AUTHORIZATION_REUSED');
});

test('T12c: wallet mismatch -> refused', () => {
  const { s, auth } = authorizedService();
  const r = s.sign({ authId: auth.id, sellerWallet: '0.0.9999', amountHbar: 0.01 });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'WALLET_MISMATCH');
});

test('T12d: amount mismatch -> refused', () => {
  const { s, auth } = authorizedService();
  const r = s.sign({ authId: auth.id, sellerWallet: '0.0.1001', amountHbar: 0.02 });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'AMOUNT_MISMATCH');
});

test('T12e: unknown authorization + non-APPROVE decision -> refused', () => {
  const s = new SigningService({ mode: 'mock' });
  const unknown = s.sign({ authId: 'no-such-id', sellerWallet: '0.0.1001', amountHbar: 0.01 });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.code, 'UNKNOWN_AUTHORIZATION');

  const refused = s.issueAuthorization({
    purchase: PURCHASE,
    decision: { verdict: 'REJECT', policyVersion: POLICY_VERSION },
  });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'NOT_APPROVED');
});
