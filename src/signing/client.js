// Signing Service client — Day 2.
//
// The Agent Loop talks to the Signing Service over HTTP (localhost only),
// never in-process. The client mirrors the in-process SigningService
// interface (issueAuthorization / sign) so the loop does not care which
// one it is talking to — both return the same { ok, ... } shapes.
//
// Every request is HMAC-signed (see hmac.js). The secret is read from the
// shared secret file (.secrets/hmac-secret) by the caller and passed in
// here; the client never logs it.

import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { signRequest } from './hmac.js';

export class SigningServiceClient {
  constructor({ baseUrl, secret, fetchImpl = fetch } = {}) {
    if (!baseUrl) throw new Error('SIGNING_CLIENT_NO_URL');
    if (!secret) throw new Error('SIGNING_CLIENT_NO_SECRET');
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.secret = secret;
    this.fetch = fetchImpl;
  }

  async request(path, body) {
    const raw = JSON.stringify(body);
    const timestamp = Math.floor(Date.now() / 1000);
    const nonce = randomUUID(); // fresh per request — identical bodies in the same second must not look like replays
    const signature = signRequest({ secret: this.secret, method: 'POST', path, timestamp, nonce, body: raw });
    const res = await this.fetch(this.baseUrl + path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-billsettle-timestamp': String(timestamp),
        'x-billsettle-nonce': nonce,
        'x-billsettle-signature': signature,
      },
      body: raw,
    });
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      return { ok: false, code: 'SIGNING_BAD_RESPONSE', detail: `HTTP ${res.status}: ${text.slice(0, 200)}` };
    }
    return json;
  }

  // Same shape as SigningService.issueAuthorization.
  issueAuthorization({ purchase, decision }) {
    return this.request('/authorize', { purchase, decision });
  }

  // Same shape as SigningService.sign (plus the receipt the server attaches).
  sign({ authId, sellerWallet, amountHbar }) {
    return this.request('/sign', { authId, sellerWallet, amountHbar });
  }

  async health() {
    const res = await this.fetch(this.baseUrl + '/health');
    return res.json();
  }
}

// Read the shared HMAC secret from its file (root and the signer user can
// read it; it is never logged). Returns the trimmed secret string.
export function readHmacSecret(filePath) {
  return readFileSync(filePath, 'utf8').trim();
}
