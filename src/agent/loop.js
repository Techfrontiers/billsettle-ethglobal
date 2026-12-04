// Agent Loop — Direction A (x402 buyer agent).
//
// Owns the whole purchase workflow as a state machine:
//
//   RECEIVED → ANALYSED → DECIDED
//     → BLOCKED            (REJECT: no signing request, no transaction, ever)
//     → PENDING_APPROVAL   (NEEDS_APPROVAL: waits for an authenticated owner)
//     → AUTHORIZED → EXECUTING → VERIFIED | FAILED   (APPROVE only)
//
// Rules the loop enforces on top of the Policy Engine:
// - Idempotency: a purchase id seen before returns its recorded outcome and
//   never creates a second payment attempt (also after a process restart).
// - Budget reservation: an APPROVED purchase reserves its amount against the
//   daily budget until it settles, so two concurrent purchases cannot both
//   pass against the same remaining budget.
// - Owner approval overrides the adaptive rules (daily limit, price
//   anomaly, risk bands) for that one purchase. It can never override
//   a hard rule: the purchase is re-evaluated before approval takes effect,
//   and a hard REJECT stays rejected.
// - VERIFIED in mock mode means "mock receipt recorded, mock:true". A mock
//   receipt is never a real VERIFIED. Day 2 replaces the mock executor with
//   chain/pay.js, which verifies the real Hedera receipt.
// - Every state transition is written to the decision log.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TIMEZONE } from '../config.js';
import { evaluate, todayIn } from '../policy/engine.js';
import { findSeller } from '../seller/registry.js';
import { SigningService } from '../signing/service.js';
import { verifyDelivery } from '../seller/client.js';
import { DecisionLog } from '../audit/log.js';

// Persistent state, written atomically (temp file + rename) so a crash
// mid-write can never leave a half-written ledger.
export class AgentStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.file = join(dataDir, 'state.json');
    mkdirSync(dataDir, { recursive: true });
    this.state = this.load();
  }

  load() {
    if (!existsSync(this.file)) {
      return this.fresh();
    }
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8'));
      return { ...this.fresh(), ...parsed };
    } catch {
      return this.fresh();
    }
  }

  fresh() {
    return {
      day: todayIn(TIMEZONE),
      spentTodayHbar: 0,
      reservations: {}, // purchaseId -> amount Hbar
      seen: {}, // purchaseId -> { verdict, state, ts }
      feedback: { approvedPatterns: [], rejectedPatterns: [] },
    };
  }

  save() {
    const tmp = `${this.file}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(this.state, null, 2));
    renameSync(tmp, this.file);
  }

  // A new day resets the daily budget and reservations.
  rolloverIfNeeded(today) {
    if (this.state.day !== today) {
      this.state.day = today;
      this.state.spentTodayHbar = 0;
      this.state.reservations = {};
      this.save();
    }
  }

  reservedTotal() {
    return Object.values(this.state.reservations).reduce((a, b) => a + b, 0);
  }
}

export class AgentLoop {
  // signing: a SigningService (in-process, Day 1 mock/tests) or a
  // SigningServiceClient (HTTP to the separate signing process, Day 2).
  // Both expose issueAuthorization/sign with the same { ok, ... } shapes;
  // the loop awaits them either way. seller: an object with
  // fetchGoods(purchaseId) (Day 2) — when set, the loop verifies the
  // delivered goods after payment; when absent, delivery is not checked.
  // audit: an object with publish(record) — HcsAudit (mock/local) or
  // HcsAuditClient (HTTP to the signing service's /audit, Day 2). Every
  // terminal decision is published to HCS through it. A failed publish
  // is logged and never changes the purchase outcome.
  constructor({ dataDir = './data', mode = 'mock', today = null, signing = null, seller = null, audit = null } = {}) {
    this.mode = mode;
    this.today = today || todayIn(TIMEZONE);
    this.store = new AgentStore(dataDir);
    this.store.rolloverIfNeeded(this.today);
    this.log = new DecisionLog(join(dataDir, 'decision-log.jsonl'));
    this.signing = signing || new SigningService({ mode });
    this.seller = seller;
    this.audit = audit;
    this.signingCalls = 0; // tests assert this stays 0 for rejected purchases
  }

  // Publish one decision + payment proof to the audit trail (HCS in live
  // mode, local log in mock mode). Best-effort by design: the purchase
  // already happened (or was refused) — an audit failure is recorded,
  // never thrown, never rewrites the outcome.
  async auditOutcome({ purchase, decision, receipt = null, state }) {
    if (!this.audit) return;
    const record = {
      purchaseId: purchase.id,
      verdict: decision.verdict,
      state,
      riskScore: decision.riskScore,
      reasons: decision.reasons,
      policyVersion: decision.policyVersion,
      txId: receipt ? receipt.txId || null : null,
      receiptStatus: receipt ? (receipt.mock ? 'MOCK_VERIFIED' : receipt.status || 'VERIFIED') : 'NONE',
      amountHbar: purchase.priceHbar,
      sellerId: purchase.sellerId,
      sellerWallet: purchase.sellerWallet,
    };
    try {
      const r = await this.audit.publish(record);
      if (r.ok) {
        this.log.record({
          event: 'AUDIT_PUBLISHED',
          purchaseId: purchase.id,
          ...(r.sequenceNumber ? { sequenceNumber: r.sequenceNumber } : {}),
        });
      } else {
        this.log.record({ event: 'AUDIT_FAILED', purchaseId: purchase.id, code: r.code });
      }
    } catch (err) {
      this.log.record({ event: 'AUDIT_FAILED', purchaseId: purchase.id, detail: String(err.message) });
    }
  }

  contextFor(purchase) {
    const seller = findSeller(purchase.sellerId);
    return {
      today: this.today,
      spentTodayHbar: this.store.state.spentTodayHbar,
      reservedHbar: this.store.reservedTotal(),
      seenPurchaseIds: new Set(Object.keys(this.store.state.seen)),
      feedback: this.store.state.feedback,
      sellerBaseline: seller
        ? {
            medianHbar: seller.baselineMedianHbar,
            observations: seller.baselineObservations,
            confidence: seller.baselineConfidence,
          }
        : null,
    };
  }

  // Runs one purchase end to end. Returns the terminal outcome.
  // ownerApproved is set only by approvePending() after an explicit owner
  // approval of THIS purchase: it overrides the adaptive rules, never a
  // hard rule.
  async processPurchase(purchase, { ownerApproved = false } = {}) {
    const log = (event, extra = {}) =>
      this.log.record({ event, purchaseId: purchase.id, ...extra });

    // Idempotency: never process the same purchase twice.
    const seen = this.store.state.seen[purchase.id];
    if (seen) {
      log('DUPLICATE_SKIPPED', { priorVerdict: seen.verdict, priorState: seen.state });
      return { ...seen, duplicate: true, signingCalls: this.signingCalls };
    }

    log('RECEIVED', { sellerId: purchase.sellerId, priceHbar: purchase.priceHbar });
    const decision = evaluate(purchase, {
      ...this.contextFor(purchase),
      ownerApproved,
    });
    log('DECIDED', {
      verdict: decision.verdict,
      riskScore: decision.riskScore,
      reasons: decision.reasons,
      policyVersion: decision.policyVersion,
    });

    if (decision.verdict === 'REJECT') {
      this.store.state.seen[purchase.id] = { verdict: 'REJECT', state: 'BLOCKED', ts: Date.now(), decision };
      this.store.save();
      log('BLOCKED', { reasons: decision.reasons });
      if (decision.reasons.includes('WALLET_CHANGED')) {
        log('OWNER_ALERT_HIGH', { reason: 'WALLET_CHANGED', sellerId: purchase.sellerId });
      }
      // A rejection creates no signing request and no transaction. The owner
      // is notified with the human-readable reason (the demo shows this).
      await this.auditOutcome({ purchase, decision, state: 'BLOCKED' });
      return { verdict: 'REJECT', state: 'BLOCKED', decision, signingCalls: this.signingCalls };
    }

    if (decision.verdict === 'NEEDS_APPROVAL') {
      this.store.state.seen[purchase.id] = {
        verdict: 'NEEDS_APPROVAL',
        state: 'PENDING_APPROVAL',
        ts: Date.now(),
        decision,
      };
      this.store.save();
      log('PENDING_APPROVAL', { reasons: decision.reasons });
      await this.auditOutcome({ purchase, decision, state: 'PENDING_APPROVAL' });
      return { verdict: 'NEEDS_APPROVAL', state: 'PENDING_APPROVAL', decision, signingCalls: this.signingCalls };
    }

    // APPROVE: reserve budget, authorize, sign, execute.
    // Signing happens in the separate Signing Service (over HTTP in Day 2,
    // in-process only in tests/mock). The loop never sees the key.
    this.store.state.reservations[purchase.id] = purchase.priceHbar;
    this.store.save();
    log('AUTHORIZED_PENDING', { reservedHbar: purchase.priceHbar });

    const auth = await this.signing.issueAuthorization({ purchase, decision });
    if (!auth.ok) {
      delete this.store.state.reservations[purchase.id];
      this.store.save();
      log('SIGNING_REFUSED', { code: auth.code });
      await this.auditOutcome({ purchase, decision, state: 'FAILED' });
      return { verdict: 'REJECT', state: 'FAILED', decision, signingRefusal: auth, signingCalls: this.signingCalls };
    }
    this.signingCalls += 1;
    const signed = await this.signing.sign({
      authId: auth.auth.id,
      sellerWallet: purchase.sellerWallet,
      amountHbar: purchase.priceHbar,
    });
    if (!signed.ok) {
      delete this.store.state.reservations[purchase.id];
      this.store.save();
      log('SIGNING_REFUSED', { code: signed.code });
      await this.auditOutcome({ purchase, decision, state: 'FAILED' });
      return { verdict: 'REJECT', state: 'FAILED', decision, signingRefusal: signed, signingCalls: this.signingCalls };
    }

    // The receipt comes from the Signing Service. A result without a
    // receipt is never VERIFIED — the money state is unknown, so the
    // purchase fails instead of claiming success.
    const receipt = signed.receipt;
    if (!receipt) {
      delete this.store.state.reservations[purchase.id];
      this.store.save();
      log('NO_RECEIPT', { authId: auth.auth.id });
      await this.auditOutcome({ purchase, decision, state: 'FAILED' });
      return { verdict: 'REJECT', state: 'FAILED', decision, signingRefusal: { ok: false, code: 'NO_RECEIPT' }, signingCalls: this.signingCalls };
    }
    delete this.store.state.reservations[purchase.id];
    this.store.state.spentTodayHbar += purchase.priceHbar;
    this.store.state.seen[purchase.id] = { verdict: 'APPROVE', state: 'VERIFIED', ts: Date.now(), decision };
    this.store.save();
    log(receipt.mock ? 'VERIFIED_MOCK' : 'VERIFIED', { txId: receipt.txId, amountHbar: purchase.priceHbar });

    // Day 2: verify what was actually delivered. The payment is already
    // verified (receipt); if the goods do not match the order, the money
    // has still left — this is a dispute, not a second payment.
    if (this.seller) {
      try {
        const goods = await this.seller.fetchGoods(purchase.id);
        const check = verifyDelivery({ purchase, goods });
        if (!check.ok) {
          log('DELIVERY_MISMATCH', { reason: check.reason });
          log('OWNER_ALERT_HIGH', { reason: 'DELIVERY_MISMATCH', sellerId: purchase.sellerId });
          await this.auditOutcome({ purchase, decision, receipt, state: 'FAILED' });
          return {
            verdict: 'APPROVE',
            state: 'FAILED',
            decision,
            receipt,
            delivery: { ok: false, reason: check.reason },
            signingCalls: this.signingCalls,
          };
        }
        log('DELIVERY_VERIFIED', { goodsType: goods.goodsType, goodsDate: goods.goodsDate });
        await this.auditOutcome({ purchase, decision, receipt, state: 'VERIFIED' });
        return {
          verdict: 'APPROVE',
          state: 'VERIFIED',
          decision,
          receipt,
          delivery: { ok: true },
          signingCalls: this.signingCalls,
        };
      } catch (err) {
        log('DELIVERY_CHECK_FAILED', { detail: String(err.message) });
        await this.auditOutcome({ purchase, decision, receipt, state: 'FAILED' });
        return {
          verdict: 'APPROVE',
          state: 'FAILED',
          decision,
          receipt,
          delivery: { ok: false, reason: 'DELIVERY_CHECK_FAILED', detail: String(err.message) },
          signingCalls: this.signingCalls,
        };
      }
    }
    await this.auditOutcome({ purchase, decision, receipt, state: 'VERIFIED' });
    return { verdict: 'APPROVE', state: 'VERIFIED', decision, receipt, signingCalls: this.signingCalls };
  }

  // Owner decision on a PENDING_APPROVAL purchase. The purchase is
  // re-evaluated first: approval can override the daily limit, never a hard
  // rule (over-limit, allowlist, wallet change, stale goods, mismatch).
  async approvePending(purchase, { ownerId, reason = '' } = {}) {
    const seen = this.store.state.seen[purchase.id];
    if (!seen || seen.state !== 'PENDING_APPROVAL') {
      return { ok: false, code: 'NOT_PENDING', detail: `purchase ${purchase.id} is not pending approval` };
    }
    // Re-run the policy as an owner-approved purchase: the adaptive rules
    // are skipped, every hard rule (over-limit, allowlist, wallet change,
    // stale goods, mismatch, duplicate) still applies and a hard REJECT
    // stays rejected.
    // The purchase's own id is excluded from the duplicate check: it is
    // PENDING, not executed — approving it must not trip on itself.
    const checkContext = {
      ...this.contextFor(purchase),
      ownerApproved: true,
    };
    checkContext.seenPurchaseIds = new Set(
      [...checkContext.seenPurchaseIds].filter((id) => id !== purchase.id),
    );
    const decision = evaluate(purchase, checkContext);
    if (decision.verdict === 'REJECT') {
      this.log.record({
        event: 'OWNER_APPROVAL_REFUSED',
        purchaseId: purchase.id,
        ownerId,
        reasons: decision.reasons,
      });
      return { ok: false, code: 'HARD_RULE', reasons: decision.reasons };
    }
    this.recordFeedback({ purchase, action: 'approve', ownerId, reason });
    // Mark as approved by owner and run it through the normal path, with
    // the owner approval carried through so it actually executes.
    delete this.store.state.seen[purchase.id];
    this.store.save();
    this.log.record({ event: 'OWNER_APPROVED', purchaseId: purchase.id, ownerId, reason });
    return { ok: true, ...(await this.processPurchase(purchase, { ownerApproved: true })) };
  }

  // Persistent owner feedback: learned patterns only, never a permission to
  // break a hard rule. Feedback survives restarts (it lives in state.json).
  recordFeedback({ purchase, action, ownerId, reason = '' }) {
    const pattern = {
      sellerId: purchase.sellerId,
      sellerWallet: purchase.sellerWallet,
      goodsType: purchase.goodsType,
      priceHbar: purchase.priceHbar,
    };
    const list =
      action === 'approve'
        ? this.store.state.feedback.approvedPatterns
        : this.store.state.feedback.rejectedPatterns;
    if (!list.some((p) => JSON.stringify(p) === JSON.stringify(pattern))) {
      list.push(pattern);
    }
    this.store.save();
    this.log.record({
      event: 'OWNER_FEEDBACK',
      purchaseId: purchase.id,
      ownerId,
      action,
      reason,
    });
  }
}
