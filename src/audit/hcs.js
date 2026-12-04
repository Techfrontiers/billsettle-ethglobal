// HCS audit trail (Day 3, Dec 6). Every agent decision — APPROVE, REJECT,
// NEEDS_APPROVAL with reason codes — and every payment result is published
// to Hedera Consensus Service, so the full trail is verifiable afterwards.
// This is what the Smartest DeFi Agent prize explicitly rewards
// ("decision audit trail on HCS").
//
// Day 1: interface only. publish() records to the local decision log so the
// refusal itself is already provable before any chain write. Day 3 wires
// the real HCS submit here; the call shape does not change.

export class HcsAudit {
  constructor({ mode = 'mock', log = null } = {}) {
    this.mode = mode;
    this.log = log; // DecisionLog instance (local record on Day 1)
    this.published = [];
  }

  async publish(record) {
    const entry = {
      ...record,
      publishedAt: new Date().toISOString(),
      mode: this.mode,
    };
    if (this.mode === 'live') {
      // Day 3: submit to HCS topic via @hashgraph/sdk and return the
      // consensus timestamp + sequence number. Not implemented on Day 1.
      throw new Error('live HCS publish is not implemented on Day 1 (mock mode only)');
    }
    this.published.push(entry);
    this.log?.record({ event: 'AUDIT_PUBLISHED_MOCK', ...entry });
    return { ok: true, mock: true, entry };
  }
}
