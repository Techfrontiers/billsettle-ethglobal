// HCS audit client — Day 2.
//
// The Agent Loop sends each decision to the Signing Service's /audit
// endpoint (same host as the signing API, same HMAC auth). The Signing
// Service is the only process that holds the operator key, so it is the
// only one that can pay the HCS fee and submit. The client never logs
// the secret and never touches a key.

import { randomUUID } from 'node:crypto';
import { signRequest } from '../signing/hmac.js';

export class HcsAuditClient {
  constructor({ baseUrl, secret, fetchImpl = fetch } = {}) {
    if (!baseUrl) throw new Error('HCS_CLIENT_NO_URL');
    if (!secret) throw new Error('HCS_CLIENT_NO_SECRET');
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.secret = secret;
    this.fetch = fetchImpl;
  }

  async publish(record) {
    const raw = JSON.stringify(record);
    const timestamp = Math.floor(Date.now() / 1000);
    const nonce = randomUUID();
    const signature = signRequest({ secret: this.secret, method: 'POST', path: '/audit', timestamp, nonce, body: raw });
    const res = await this.fetch(this.baseUrl + '/audit', {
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
    try {
      return JSON.parse(text);
    } catch {
      return { ok: false, code: 'AUDIT_BAD_RESPONSE', detail: `HTTP ${res.status}: ${text.slice(0, 200)}` };
    }
  }
}
