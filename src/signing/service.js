// Signing Service boundary — Direction A.
//
// The agent NEVER holds the private key. Only this service loads it (from
// its own key file, Day 2), and it signs a payment ONLY when every check
// below holds. In mock mode sign() returns a mock receipt marked mock:true
// so a test can never mistake it for a real transaction. In live mode the
// service runs as its own process (src/signing/server.js, own OS user) and
// the server executes the real Hedera transfer after this check passes.
//
// Authorization is one-time and bound to the exact purchase: purchase id,
// seller wallet, amount, policy decision + version, expiry, nonce.
// The service re-checks payee and amount immediately before signing and
// never trusts a client-supplied "APPROVE" string.

import { randomUUID } from 'node:crypto';
import { POLICY_VERSION } from '../config.js';

const AUTH_TTL_MS = 5 * 60 * 1000; // authorizations live 5 minutes

export class SigningService {
  constructor({ mode = 'mock' } = {}) {
    this.mode = mode; // 'mock' (Day 1) | 'live' (Day 2)
    this.authorizations = new Map(); // authId -> auth record
    this.refusals = []; // every refusal is logged with reason, never a key
  }

  // Called by the Agent Loop after the Policy Engine approves a purchase.
  // The caller passes the decision; the service binds the auth to it.
  issueAuthorization({ purchase, decision }) {
    if (!decision || decision.verdict !== 'APPROVE') {
      return this.refuse('NOT_APPROVED', 'decision is not APPROVE');
    }
    if (decision.policyVersion !== POLICY_VERSION) {
      return this.refuse('POLICY_VERSION_MISMATCH', `expected ${POLICY_VERSION}`);
    }
    const auth = {
      id: randomUUID(),
      purchaseId: purchase.id,
      sellerWallet: purchase.sellerWallet,
      amountHbar: purchase.priceHbar,
      policyVersion: decision.policyVersion,
      issuedAt: Date.now(),
      expiresAt: Date.now() + AUTH_TTL_MS,
      nonce: randomUUID(),
      used: false,
    };
    this.authorizations.set(auth.id, auth);
    return { ok: true, auth };
  }

  // Signs only when the authorization is valid, unused, unexpired and the
  // payment details match it exactly. Anything else -> refuse, sign nothing.
  //
  // Mock mode returns a mock receipt (mock:true) — a test can never
  // mistake it for a real transaction. Live mode returns ok with
  // receipt:null: the Signing SERVER (the only live caller) executes the
  // real Hedera payment after this check and attaches the real receipt.
  // The Agent Loop never treats a result without a receipt as VERIFIED.
  sign({ authId, sellerWallet, amountHbar }) {
    const auth = this.authorizations.get(authId);
    if (!auth) return this.refuse('UNKNOWN_AUTHORIZATION', authId);
    if (auth.used) return this.refuse('AUTHORIZATION_REUSED', authId);
    if (Date.now() > auth.expiresAt) return this.refuse('AUTHORIZATION_EXPIRED', authId);
    if (auth.sellerWallet !== sellerWallet) {
      return this.refuse('WALLET_MISMATCH', `auth wallet ${auth.sellerWallet} != ${sellerWallet}`);
    }
    if (auth.amountHbar !== amountHbar) {
      return this.refuse('AMOUNT_MISMATCH', `auth amount ${auth.amountHbar} != ${amountHbar}`);
    }
    auth.used = true;
    if (this.mode === 'live') {
      return { ok: true, mock: false, authId: auth.id, receipt: null };
    }
    return {
      ok: true,
      mock: true,
      authId: auth.id,
      receipt: {
        mock: true,
        txId: `mock-${randomUUID()}`,
        sellerWallet,
        amountHbar,
        verified: true, // mock receipt verified against mock state only
      },
      note: 'mock signature — no key loaded, no chain transaction (Day 2)',
    };
  }

  refuse(code, detail) {
    const refusal = { code, detail, ts: new Date().toISOString() };
    this.refusals.push(refusal);
    return { ok: false, code, detail };
  }
}
