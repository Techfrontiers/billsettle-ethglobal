// Signing Service — standalone server (Day 2).
//
// Runs as its OWN process under its OWN OS user (billsettle-signer) on
// localhost only (127.0.0.1:28081). The Agent Loop never loads the key and
// never signs in-process: it calls this server over HTTP with an HMAC
// signature, and the server enforces the one-time authorization rules a
// second time before anything is signed.
//
// Endpoints:
//   GET  /health     — { ok, mode, keyLoaded, authorizations, refusals }.
//                      No key material is ever reported.
//   POST /authorize  — { purchase, decision } -> { ok, auth } | refusal.
//   POST /sign       — { authId, sellerWallet, amountHbar } ->
//                      mock mode: { ok, mock:true, receipt (mock) }.
//                      live mode: executes the real Hedera transfer with
//                      the operator key (loaded lazily from the key file)
//                      and returns the verified receipt.
//   POST /audit      — { purchaseId, verdict, state, ..., txId, receiptStatus }
//                      -> publishes the decision + payment proof to the
//                      HCS topic (the signer pays the fee from the
//                      operator key). A failed publish is reported, never
//                      thrown: the purchase already happened.
//
// Live mode without a key file: the server still starts and answers
// /health and /authorize, but /sign refuses with KEY_NOT_AVAILABLE —
// a clear error, no crash-loop, no retry storm. Place the key file and
// the next sign works without a restart (the key is loaded lazily).
//
// The key is NEVER printed or logged. Refusals carry codes, not values.
//
// Usage:
//   BILLSETTLE_MODE=mock|live BILLSETTLE_SIGNING_PORT=28081 \
//   BILLSETTLE_HMAC_SECRET_FILE=/opt/billsettle-ethglobal/.secrets/hmac-secret \
//   BILLSETTLE_KEY_FILE=/opt/billsettle-ethglobal/.secrets/hedera-operator-key \
//   node src/signing/server.js

import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SigningService } from './service.js';
import { verifyRequest } from './hmac.js';
import { loadOperatorKey } from './keyfile.js';
import { executePayment } from '../chain/pay.js';
import { HcsAudit } from '../audit/hcs.js';
import {
  OPERATOR_ACCOUNT_ID,
  OPERATOR_EVM_ADDRESS,
  SIGNING_PORT,
  KEY_FILE,
  HMAC_SECRET_FILE,
  HCS_TOPIC_FILE,
} from '../config.js';

// Build a Hedera client from the key file, lazily, at sign time.
// Tries ECDSA first and verifies it against the operator account's EVM
// address, then ED25519. NEVER use bare PrivateKey.fromString() on a raw
// 64-hex string: in this SDK version it defaults to ED25519, "succeeds",
// and yields the WRONG key for an ECDSA operator account, so every
// signature fails with INVALID_SIGNATURE (that is what broke the first
// live demo run). A key that parses as ECDSA but whose EVM address does
// not match the operator account is refused outright.
async function buildClient(keyFile) {
  const loaded = loadOperatorKey(keyFile);
  if (!loaded.ok) {
    return { ok: false, code: loaded.code === 'KEY_FILE_MISSING' ? 'KEY_NOT_AVAILABLE' : 'KEY_INVALID', detail: loaded.detail };
  }
  const { Client, PrivateKey } = await import('@hashgraph/sdk');
  let privateKey;
  try {
    const ecdsa = PrivateKey.fromStringECDSA(loaded.keyHex);
    const evm = '0x' + ecdsa.publicKey.toEvmAddress().toLowerCase();
    if (evm === OPERATOR_EVM_ADDRESS.toLowerCase()) {
      privateKey = ecdsa;
    } else {
      return { ok: false, code: 'KEY_INVALID', detail: 'operator key does not match the operator account (EVM address mismatch)' };
    }
  } catch (err) {
    // Not usable as ECDSA — try ED25519 (accounts without an EVM address).
    try {
      privateKey = PrivateKey.fromStringED25519(loaded.keyHex);
    } catch (err2) {
      return { ok: false, code: 'KEY_INVALID', detail: `key file parses as neither ECDSA nor ED25519: ${err2 ? err2.message : 'unknown'}` };
    }
  }
  const client = Client.forTestnet().setOperator(OPERATOR_ACCOUNT_ID, privateKey);
  return { ok: true, client };
}

// Execute a live payment for an already-authorized purchase. The auth is
// consumed before this runs: a failed payment needs a fresh authorization
// (never reuse an auth after a failed attempt — that is how a double-spend
// would start).
async function executeLive({ auth, sellerWallet, amountHbar, keyFile }) {
  const built = await buildClient(keyFile);
  if (!built.ok) return built;
  const { client } = built;
  try {
    const receipt = await executePayment({
      client,
      operatorId: OPERATOR_ACCOUNT_ID,
      purchase: { id: auth.purchaseId, sellerWallet, priceHbar: amountHbar },
      authId: auth.id,
    });
    return { ok: true, receipt };
  } catch (err) {
    return { ok: false, code: 'PAYMENT_FAILED', detail: String(err && err.message ? err.message : err) };
  } finally {
    try {
      client.close();
    } catch {
      // closing a client must never mask the payment result
    }
  }
}

// Submit one audit message to the HCS topic. Builds a throwaway client
// from the key file (lazy, same as payments) and closes it afterwards.
// Throws on any failure — the caller turns it into a clear error.
async function submitToHcs(message, topicId, keyFile) {
  const built = await buildClient(keyFile);
  if (!built.ok) throw new Error(`${built.code}: ${built.detail}`);
  const { TopicMessageSubmitTransaction } = await import('@hashgraph/sdk');
  const { client } = built;
  try {
    const tx = await new TopicMessageSubmitTransaction().setTopicId(topicId).setMessage(message).execute(client);
    const receipt = await tx.getReceipt(client);
    return {
      sequenceNumber: receipt.topicSequenceNumber ? receipt.topicSequenceNumber.toString() : null,
    };
  } finally {
    try {
      client.close();
    } catch {
      // closing a client must never mask the publish result
    }
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

// Options: { mode, hmacSecret, keyFile, topicIdFile, liveExecutor, auditPublisher }.
// liveExecutor (tests only) replaces the real Hedera execution:
//   ({ auth, sellerWallet, amountHbar }) => Promise<{ ok, receipt } | { ok:false, code, detail }>
// auditPublisher (tests only) replaces the real HCS publish:
//   (record) => Promise<{ ok, ... }>
export function createSigningServer({ mode = 'mock', hmacSecret, keyFile, topicIdFile = HCS_TOPIC_FILE, liveExecutor = null, auditPublisher = null } = {}) {
  if (!hmacSecret) throw new Error('SIGNING_SERVER_NO_SECRET');
  const service = new SigningService({ mode });
  const seenSignatures = new Set(); // HMAC replay protection (5-min window)
  const executor =
    liveExecutor || (({ auth, sellerWallet, amountHbar }) => executeLive({ auth, sellerWallet, amountHbar, keyFile }));
  const audit = new HcsAudit({
    mode,
    topicIdFile,
    submit: (message, topicId) => submitToHcs(message, topicId, keyFile),
  });
  const publishAudit = auditPublisher || ((record) => audit.publish(record));

  // HMAC gate for POST endpoints. GET /health is unauthenticated (it
  // reports only counts and booleans, never secrets) so an operator can
  // check the service is up without the secret.
  function hmacGate(req, rawBody) {
    return verifyRequest({
      secret: hmacSecret,
      method: req.method,
      path: req.url.split('?')[0],
      timestamp: req.headers['x-billsettle-timestamp'],
      nonce: req.headers['x-billsettle-nonce'],
      body: rawBody,
      signature: req.headers['x-billsettle-signature'],
      seen: seenSignatures,
    });
  }

  const server = createServer(async (req, res) => {
    const path = req.url.split('?')[0];
    try {
      if (req.method === 'GET' && path === '/health') {
        const keyState = loadOperatorKey(keyFile);
        return send(res, 200, {
          ok: true,
          service: 'billsettle-signing',
          mode,
          keyLoaded: keyState.ok,
          keyStatus: keyState.ok ? 'loaded' : keyState.code,
          hcsTopicLoaded: audit.readTopicId().ok,
          authorizations: service.authorizations.size,
          refusals: service.refusals.length,
        });
      }
      if (req.method === 'POST' && (path === '/authorize' || path === '/sign' || path === '/audit')) {
        const rawBody = await readBody(req);
        const gate = hmacGate(req, rawBody);
        if (!gate.ok) return send(res, 401, { ok: false, code: gate.code, detail: gate.detail });
        let body;
        try {
          body = JSON.parse(rawBody || '{}');
        } catch {
          return send(res, 400, { ok: false, code: 'BAD_JSON', detail: 'request body is not valid JSON' });
        }
        if (path === '/audit') {
          // Audit trail: the decision + payment proof go to HCS. A failed
          // publish is reported, never thrown — the purchase already
          // happened; the audit must not rewrite its outcome.
          const result = await publishAudit(body);
          return send(res, result.ok ? 200 : 502, result);
        }
        if (path === '/authorize') {
          const result = service.issueAuthorization(body);
          return send(res, result.ok ? 200 : 403, result);
        }
        // /sign
        const result = service.sign(body);
        if (!result.ok) return send(res, 403, result);
        if (mode === 'mock') return send(res, 200, result);
        // live: the auth is consumed; execute the real transfer now.
        const auth = service.authorizations.get(result.authId);
        const executed = await executor({ auth, sellerWallet: body.sellerWallet, amountHbar: body.amountHbar });
        if (!executed.ok) {
          return send(res, 502, { ok: false, code: executed.code, detail: executed.detail, authId: result.authId });
        }
        return send(res, 200, { ok: true, mock: false, authId: result.authId, receipt: executed.receipt });
      }
      return send(res, 404, { ok: false, code: 'NOT_FOUND', detail: `${req.method} ${path}` });
    } catch (err) {
      console.error(`[signer] ${req.method} ${path} failed:`, err.message);
      return send(res, 500, { ok: false, code: 'INTERNAL', detail: String(err.message) });
    }
  });
  server.service = service; // tests inspect authorizations/refusals
  return server;
}

// Run as a script: node src/signing/server.js
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const mode = process.env.BILLSETTLE_MODE === 'live' ? 'live' : 'mock';
  const port = Number(process.env.BILLSETTLE_SIGNING_PORT || SIGNING_PORT);
  const hmacSecretFile = process.env.BILLSETTLE_HMAC_SECRET_FILE || HMAC_SECRET_FILE;
  const keyFile = process.env.BILLSETTLE_KEY_FILE || KEY_FILE;
  let hmacSecret;
  try {
    hmacSecret = readFileSync(hmacSecretFile, 'utf8').trim();
  } catch (err) {
    console.error(`[signer] cannot read HMAC secret file ${hmacSecretFile}: ${err.message}`);
    console.error('[signer] refusing to start without a shared secret (generate one with scripts/setup-day2.sh)');
    process.exit(1);
  }
  if (!hmacSecret) {
    console.error('[signer] HMAC secret file is empty — refusing to start');
    process.exit(1);
  }
  const server = createSigningServer({ mode, hmacSecret, keyFile });
  server.listen(port, '127.0.0.1', () => {
    console.log(`[signer] listening on 127.0.0.1:${port} mode=${mode}`);
    console.log(`[signer] key file: ${keyFile} (${loadOperatorKey(keyFile).ok ? 'present' : 'NOT PRESENT — sign will refuse until placed'})`);
  });
}
