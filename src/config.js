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
// through its own environment on Day 2.
export const OPERATOR_ACCOUNT_ID = '0.0.11628718';
export const OPERATOR_EVM_ADDRESS = '0x751c6fcad7989312ae63a233cb49ce818a710d7e';
