// HCS audit trail (Day 2, Dec 4 — wired early, was planned for Day 3).
//
// Every agent decision — APPROVE, REJECT, NEEDS_APPROVAL with reason
// codes — and every payment result is published to Hedera Consensus
// Service, so the full trail is verifiable afterwards. This is what the
// Smartest DeFi Agent prize explicitly rewards ("decision audit trail
// on HCS").
//
// The topic id is NEVER hardcoded: it is read at runtime from the topic
// file the builder placed (.secrets/hcs-topic-id). The audit message is
// compact (short keys, no explanation text) because an HCS message is
// at most 1024 bytes — publish() refuses anything larger instead of
// submitting a truncated message.
//
// The chain connection is injected as `submit(message, topicId)`:
// the Signing Service provides the real one (it holds the operator key
// and pays the HCS fee); tests provide a fake. This module never touches
// a key and never prints one.

import { readFileSync } from 'node:fs';

export const HCS_MAX_MESSAGE_BYTES = 1024;

// Compact audit message. Carries the decision + the payment proof:
// verdict/state/risk/reasons, the tx hash (tx), and the receipt status.
// Field names: v=format, pid=purchase id, tx=tx hash (null when no
// payment), receipt=VERIFIED | MOCK_VERIFIED | NONE | FAILED.
export function buildAuditMessage(record) {
  const message = {
    v: 1,
    pid: record.purchaseId,
    verdict: record.verdict,
    state: record.state,
    risk: record.riskScore ?? null,
    reasons: record.reasons || [],
    policy: record.policyVersion,
    tx: record.txId || null,
    receipt: record.receiptStatus || 'NONE',
    amount: record.amountHbar ?? null,
    seller: record.sellerId,
    wallet: record.sellerWallet,
    ts: new Date().toISOString(),
  };
  const text = JSON.stringify(message);
  return { message: text, byteLength: Buffer.byteLength(text, 'utf8') };
}

export class HcsAudit {
  // mode: 'mock' | 'live'. topicIdFile: path to the topic-id file.
  // submit: async (message, topicId) => ({ sequenceNumber, ... }) — the
  // real chain submit, provided by the Signing Service. log: DecisionLog
  // (local record, kept in both modes).
  constructor({ mode = 'mock', log = null, topicIdFile = null, submit = null } = {}) {
    this.mode = mode;
    this.log = log;
    this.topicIdFile = topicIdFile;
    this.submit = submit;
    this.published = [];
  }

  readTopicId() {
    if (!this.topicIdFile) return { ok: false, code: 'HCS_NO_TOPIC_FILE', detail: 'no topic id file configured' };
    let raw;
    try {
      raw = readFileSync(this.topicIdFile, 'utf8').trim();
    } catch (err) {
      return {
        ok: false,
        code: err && err.code === 'ENOENT' ? 'HCS_NO_TOPIC' : 'HCS_TOPIC_UNREADABLE',
        detail: `cannot read topic id file: ${err.message}`,
      };
    }
    if (!/^0\.0\.\d+$/.test(raw)) {
      return { ok: false, code: 'HCS_BAD_TOPIC_ID', detail: 'topic id file does not contain a 0.0.N id' };
    }
    return { ok: true, topicId: raw };
  }

  async publish(record) {
    const { message, byteLength } = buildAuditMessage(record);
    if (byteLength > HCS_MAX_MESSAGE_BYTES) {
      return { ok: false, code: 'AUDIT_TOO_LARGE', detail: `audit message is ${byteLength} bytes (max ${HCS_MAX_MESSAGE_BYTES})` };
    }
    const entry = { ...record, publishedAt: new Date().toISOString(), mode: this.mode };
    if (this.mode !== 'live') {
      this.published.push(entry);
      this.log?.record({ event: 'AUDIT_PUBLISHED_MOCK', ...entry });
      return { ok: true, mock: true, entry };
    }
    const topic = this.readTopicId();
    if (!topic.ok) return { ok: false, code: topic.code, detail: topic.detail };
    if (!this.submit) return { ok: false, code: 'HCS_NO_SUBMIT', detail: 'no HCS submit function configured' };
    try {
      const result = await this.submit(message, topic.topicId);
      const published = { ...entry, topicId: topic.topicId, ...result };
      this.published.push(published);
      this.log?.record({ event: 'AUDIT_PUBLISHED', ...published });
      return { ok: true, topicId: topic.topicId, ...result };
    } catch (err) {
      return { ok: false, code: 'HCS_SUBMIT_FAILED', detail: String(err && err.message ? err.message : err) };
    }
  }
}
