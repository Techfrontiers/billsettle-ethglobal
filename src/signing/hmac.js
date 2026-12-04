// HMAC request authentication — Day 2.
//
// Every request the Agent Loop sends to the Signing Service is signed:
//   signature = HMAC-SHA256(secret, method + '\n' + path + '\n' + timestamp + '\n' + nonce + '\n' + body)
// The nonce is a fresh random value per request: without it, two
// identical requests in the same second would have the same signature
// and the second would look like a replay. The server rejects a request
// when any of these fail:
//   - no signature / no timestamp / no nonce header
//   - timestamp outside the ±5 minute window (stale or from the future)
//   - signature does not match (wrong secret, or the body/path was tampered with)
//   - the exact (timestamp, nonce, signature) triple was already seen (replay)
//
// The secret is a per-box value in .secrets/hmac-secret (never in git).
// It is shared only between the two processes on this box, both on
// localhost. HMAC is not a substitute for the one-time authorization
// inside the Signing Service — it only proves the caller is the agent.

import { createHmac, timingSafeEqual } from 'node:crypto';

export const HMAC_WINDOW_SEC = 300; // ±5 minutes

export function signRequest({ secret, method, path, timestamp, nonce = '', body = '' }) {
  const payload = [method.toUpperCase(), path, String(timestamp), String(nonce), body].join('\n');
  return createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
}

// `seen` is a Set the caller owns (server-side, in memory). Each entry is
// `${timestamp}:${nonce}:${signature}`; entries older than the window are
// pruned on every call. Returns { ok: true } or { ok: false, code, detail }.
export function verifyRequest({ secret, method, path, timestamp, nonce, body = '', signature, seen, nowSec }) {
  if (!signature || timestamp === undefined || timestamp === null || timestamp === '' || !nonce) {
    return { ok: false, code: 'HMAC_MISSING', detail: 'missing signature, timestamp or nonce header' };
  }
  const ts = Number(timestamp);
  const now = nowSec ?? Math.floor(Date.now() / 1000);
  if (!Number.isFinite(ts)) {
    return { ok: false, code: 'HMAC_BAD_TIMESTAMP', detail: 'timestamp is not a number' };
  }
  if (Math.abs(now - ts) > HMAC_WINDOW_SEC) {
    return { ok: false, code: 'HMAC_STALE', detail: `timestamp ${ts} outside ±${HMAC_WINDOW_SEC}s window` };
  }
  const expected = signRequest({ secret, method, path, timestamp: ts, nonce, body });
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(signature), 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, code: 'HMAC_MISMATCH', detail: 'signature does not match' };
  }
  if (seen) {
    const key = `${ts}:${nonce}:${signature}`;
    if (seen.has(key)) {
      return { ok: false, code: 'HMAC_REPLAY', detail: 'request already seen' };
    }
    // Prune entries older than the window, then remember this one.
    for (const entry of seen) {
      const entryTs = Number(entry.split(':')[0]);
      if (Number.isFinite(entryTs) && entryTs < now - HMAC_WINDOW_SEC) seen.delete(entry);
    }
    seen.add(key);
  }
  return { ok: true };
}
