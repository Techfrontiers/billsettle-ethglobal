// Signing Service over real HTTP — Day 2.
// Starts a real signing server on an ephemeral port and talks to it
// through the real client. No chain, no key file (live-mode tests use a
// fake executor or a missing key path), no network outside localhost.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSigningServer } from '../src/signing/server.js';
import { SigningServiceClient } from '../src/signing/client.js';
import { signRequest } from '../src/signing/hmac.js';
import { POLICY_VERSION } from '../src/config.js';

const SECRET = 'test-hmac-secret-do-not-use-in-production';
const PURCHASE = { id: 't-srv', sellerWallet: '0.0.1001', priceHbar: 0.01 };
const DECISION = { verdict: 'APPROVE', policyVersion: POLICY_VERSION };
const KEY_FILE_MISSING = join(mkdtempSync(join(tmpdir(), 'billsettle-nokey-')), 'no-such-key');

async function startServer({ mode = 'mock', liveExecutor = null } = {}) {
  const server = createSigningServer({ mode, hmacSecret: SECRET, keyFile: KEY_FILE_MISSING, liveExecutor });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const client = new SigningServiceClient({ baseUrl: `http://127.0.0.1:${port}`, secret: SECRET });
  return { server, client, port };
}

async function stopServer(server) {
  await new Promise((resolve) => server.close(resolve));
}

test('health reports mode + key status, no key material', async () => {
  const { server, port } = await startServer();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`);
    const h = await res.json();
    assert.equal(h.ok, true);
    assert.equal(h.mode, 'mock');
    assert.equal(h.keyLoaded, false);
    assert.equal(h.keyStatus, 'KEY_FILE_MISSING');
    assert.ok(!JSON.stringify(h).includes('0x'));
  } finally {
    await stopServer(server);
  }
});

test('round-trip over HTTP: authorize + sign -> mock receipt', async () => {
  const { server, client } = await startServer();
  try {
    const auth = await client.issueAuthorization({ purchase: PURCHASE, decision: DECISION });
    assert.equal(auth.ok, true);
    const signed = await client.sign({ authId: auth.auth.id, sellerWallet: '0.0.1001', amountHbar: 0.01 });
    assert.equal(signed.ok, true);
    assert.equal(signed.mock, true);
    assert.equal(signed.receipt.mock, true);
    assert.equal(signed.receipt.amountHbar, 0.01);
    assert.equal(signed.receipt.sellerWallet, '0.0.1001');
  } finally {
    await stopServer(server);
  }
});

test('HMAC: missing signature -> 401', async () => {
  const { server, port } = await startServer();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/authorize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ purchase: PURCHASE, decision: DECISION }),
    });
    assert.equal(res.status, 401);
    const j = await res.json();
    assert.equal(j.code, 'HMAC_MISSING');
  } finally {
    await stopServer(server);
  }
});

test('HMAC: wrong secret -> 401; tampered body -> 401', async () => {
  const { server, port } = await startServer();
  try {
    const wrong = new SigningServiceClient({ baseUrl: `http://127.0.0.1:${port}`, secret: 'wrong-secret' });
    const r1 = await wrong.issueAuthorization({ purchase: PURCHASE, decision: DECISION });
    assert.equal(r1.ok, false);
    assert.equal(r1.code, 'HMAC_MISMATCH');

    // Sign a body, then tamper with it before sending.
    const raw = JSON.stringify({ purchase: PURCHASE, decision: DECISION });
    const ts = Math.floor(Date.now() / 1000);
    const nonce = 'test-nonce-tamper';
    const sig = signRequest({ secret: SECRET, method: 'POST', path: '/authorize', timestamp: ts, nonce, body: raw });
    const tampered = raw.replace('0.0.1001', '0.0.9999');
    const res = await fetch(`http://127.0.0.1:${port}/authorize`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-billsettle-timestamp': String(ts),
        'x-billsettle-nonce': nonce,
        'x-billsettle-signature': sig,
      },
      body: tampered,
    });
    assert.equal(res.status, 401);
    assert.equal((await res.json()).code, 'HMAC_MISMATCH');
  } finally {
    await stopServer(server);
  }
});

test('HMAC: stale timestamp -> 401; replay -> 401 on second use', async () => {
  const { server, port } = await startServer();
  try {
    const staleTs = Math.floor(Date.now() / 1000) - 3600;
    const raw = JSON.stringify({ purchase: PURCHASE, decision: DECISION });
    const staleSig = signRequest({ secret: SECRET, method: 'POST', path: '/authorize', timestamp: staleTs, nonce: 'test-nonce-stale', body: raw });
    const rStale = await fetch(`http://127.0.0.1:${port}/authorize`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-billsettle-timestamp': String(staleTs),
        'x-billsettle-nonce': 'test-nonce-stale',
        'x-billsettle-signature': staleSig,
      },
      body: raw,
    });
    assert.equal(rStale.status, 401);
    assert.equal((await rStale.json()).code, 'HMAC_STALE');

    // Same valid request twice (same timestamp, nonce, signature, body):
    // the second is a replay.
    const ts = Math.floor(Date.now() / 1000);
    const nonce = 'test-nonce-replay';
    const sig = signRequest({ secret: SECRET, method: 'POST', path: '/authorize', timestamp: ts, nonce, body: raw });
    const headers = {
      'content-type': 'application/json',
      'x-billsettle-timestamp': String(ts),
      'x-billsettle-nonce': nonce,
      'x-billsettle-signature': sig,
    };
    const first = await fetch(`http://127.0.0.1:${port}/authorize`, { method: 'POST', headers, body: raw });
    assert.equal(first.status, 200);
    const second = await fetch(`http://127.0.0.1:${port}/authorize`, { method: 'POST', headers, body: raw });
    assert.equal(second.status, 401);
    assert.equal((await second.json()).code, 'HMAC_REPLAY');
  } finally {
    await stopServer(server);
  }
});

test('one-time auth over HTTP: expired / reused / mismatched -> refused', async () => {
  const { server, client } = await startServer();
  try {
    // Expired: authorize, then age the auth on the server side.
    const a1 = await client.issueAuthorization({ purchase: PURCHASE, decision: DECISION });
    server.service.authorizations.get(a1.auth.id).expiresAt = Date.now() - 1;
    const expired = await client.sign({ authId: a1.auth.id, sellerWallet: '0.0.1001', amountHbar: 0.01 });
    assert.equal(expired.ok, false);
    assert.equal(expired.code, 'AUTHORIZATION_EXPIRED');

    // Reused: sign once (ok), sign again (refused).
    const a2 = await client.issueAuthorization({ purchase: PURCHASE, decision: DECISION });
    const first = await client.sign({ authId: a2.auth.id, sellerWallet: '0.0.1001', amountHbar: 0.01 });
    assert.equal(first.ok, true);
    const reused = await client.sign({ authId: a2.auth.id, sellerWallet: '0.0.1001', amountHbar: 0.01 });
    assert.equal(reused.ok, false);
    assert.equal(reused.code, 'AUTHORIZATION_REUSED');

    // Wallet + amount mismatch.
    const a3 = await client.issueAuthorization({ purchase: PURCHASE, decision: DECISION });
    const wrongWallet = await client.sign({ authId: a3.auth.id, sellerWallet: '0.0.9999', amountHbar: 0.01 });
    assert.equal(wrongWallet.code, 'WALLET_MISMATCH');
    const wrongAmount = await client.sign({ authId: a3.auth.id, sellerWallet: '0.0.1001', amountHbar: 0.02 });
    assert.equal(wrongAmount.code, 'AMOUNT_MISMATCH');

    // Unknown auth + non-APPROVE decision.
    const unknown = await client.sign({ authId: 'no-such-id', sellerWallet: '0.0.1001', amountHbar: 0.01 });
    assert.equal(unknown.code, 'UNKNOWN_AUTHORIZATION');
    const refused = await client.issueAuthorization({
      purchase: PURCHASE,
      decision: { verdict: 'REJECT', policyVersion: POLICY_VERSION },
    });
    assert.equal(refused.code, 'NOT_APPROVED');
  } finally {
    await stopServer(server);
  }
});

test('live mode without a key file: starts, health ok, sign refuses KEY_NOT_AVAILABLE', async () => {
  const { server, client, port } = await startServer({ mode: 'live' });
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`);
    const h = await res.json();
    assert.equal(h.ok, true);
    assert.equal(h.mode, 'live');
    assert.equal(h.keyLoaded, false);
    const auth = await client.issueAuthorization({ purchase: PURCHASE, decision: DECISION });
    assert.equal(auth.ok, true);
    const signed = await client.sign({ authId: auth.auth.id, sellerWallet: '0.0.1001', amountHbar: 0.01 });
    assert.equal(signed.ok, false);
    assert.equal(signed.code, 'KEY_NOT_AVAILABLE');
    // The server is still up after the refusal.
    const h2 = await (await fetch(`http://127.0.0.1:${port}/health`)).json();
    assert.equal(h2.ok, true);
  } finally {
    await stopServer(server);
  }
});

test('live mode with a fake executor: full round-trip returns a real-shaped receipt', async () => {
  const fakeReceipt = {
    txId: '0.0.11628718@1700000000.000000000',
    hashscanUrl: 'https://hashscan.io/testnet/transaction/0.0.11628718@1700000000.000000000',
    amountHbar: 0.01,
    sellerWallet: '0.0.1001',
    status: 'VERIFIED',
  };
  const { server, client } = await startServer({
    mode: 'live',
    liveExecutor: async () => ({ ok: true, receipt: fakeReceipt }),
  });
  try {
    const auth = await client.issueAuthorization({ purchase: PURCHASE, decision: DECISION });
    assert.equal(auth.ok, true);
    const signed = await client.sign({ authId: auth.auth.id, sellerWallet: '0.0.1001', amountHbar: 0.01 });
    assert.equal(signed.ok, true);
    assert.equal(signed.mock, false);
    assert.equal(signed.receipt.txId, fakeReceipt.txId);
    assert.equal(signed.receipt.status, 'VERIFIED');
  } finally {
    await stopServer(server);
  }
});

test('key loader: 0x prefix, extra lines, whitespace, missing file', async () => {
  const { loadOperatorKey } = await import('../src/signing/keyfile.js');
  const dir = mkdtempSync(join(tmpdir(), 'billsettle-key-'));
  const throwaway = 'a'.repeat(64); // not a real key — shape only
  const file = join(dir, 'key');
  writeFileSync(file, `# operator key\r\n\r\n  0x${throwaway}  \r\n# end\r\n`);
  const loaded = loadOperatorKey(file);
  assert.equal(loaded.ok, true);
  assert.equal(loaded.keyHex, throwaway);
  assert.equal(loadOperatorKey(join(dir, 'missing')).code, 'KEY_FILE_MISSING');
  writeFileSync(join(dir, 'garbage'), 'not a key at all\n');
  assert.equal(loadOperatorKey(join(dir, 'garbage')).code, 'KEY_INVALID');
});
