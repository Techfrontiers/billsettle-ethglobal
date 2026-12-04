// BillSettle — shared demo parameters (Direction A: x402 buyer agent).
// All money figures are Hedera testnet HBAR. Day 1 runs in mock mode only:
// no live transaction is ever submitted while mode is 'mock'.

export const POLICY_VERSION = 'a-1.0.0';

export const LIMITS = {
  // Hard per-purchase limit. Over it -> REJECT, no transaction, no appeal.
  maxPurchaseHbar: 0.05,
  // Automatic daily spending limit. Over it -> NEEDS_APPROVAL (owner may
  // approve one purchase at a time; approval never overrides the per-purchase
  // limit, the allowlist, or a wallet change).
  dailyAutoHbar: 0.5,
  // A purchase at least this many times the seller's normal price is anomalous
  // even when under the per-purchase limit -> NEEDS_APPROVAL.
  anomalyMultiplier: 5,
};

export const RISK_BANDS = {
  autoApproveMax: 29, // 0-29: eligible for auto-approve (all hard rules pass)
  needsApprovalMax: 69, // 30-69: NEEDS_APPROVAL
  // 70-100: REJECT (unless a hard rule already decided it)
};

export const TIMEZONE = 'Asia/Bangkok';

// Operator account (testnet). The private key is NEVER in this repo — it lives
// in a file on the builder's own machine and reaches the Signing Service only
// through its own key file (Day 2).
export const OPERATOR_ACCOUNT_ID = '0.0.11628718';
export const OPERATOR_EVM_ADDRESS = '0x751c6fcad7989312ae63a233cb49ce818a710d7e';

// Day 2 — separate processes (all localhost-only; never exposed publicly).
export const SIGNING_PORT = 28081;
export const SIGNING_URL = process.env.BILLSETTLE_SIGNING_URL || 'http://127.0.0.1:28081';
export const SELLER_PORT = 28082;
export const SELLER_URL = process.env.BILLSETTLE_SELLER_URL || 'http://127.0.0.1:28082';
// Second seller agent (QuickData — NOT on the allowlist; the agent must
// refuse its offer). Runs on its own port for the demo.
export const SELLER_QUICKDATA_PORT = 28083;
export const SELLER_QUICKDATA_URL =
  process.env.BILLSETTLE_SELLER_QUICKDATA_URL || 'http://127.0.0.1:28083';

// HCS audit topic (created Dec 4, fee paid). The id lives in a file the
// builder placed — never hardcoded here, never in git.
export const HCS_TOPIC_FILE =
  process.env.BILLSETTLE_HCS_TOPIC_FILE || '/opt/billsettle-ethglobal/.secrets/hcs-topic-id';

// Secrets live outside git, under the repo, readable only by the signer
// user (and root). The key file is placed by hand — it is NOT created by
// any script. The HMAC secret is generated once by scripts/setup-day2.sh.
export const KEY_FILE =
  process.env.BILLSETTLE_KEY_FILE || '/opt/billsettle-ethglobal/.secrets/hedera-operator-key';
export const HMAC_SECRET_FILE =
  process.env.BILLSETTLE_HMAC_SECRET_FILE || '/opt/billsettle-ethglobal/.secrets/hmac-secret';
