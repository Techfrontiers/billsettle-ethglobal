// Policy Engine — Direction A (x402 buyer agent).
//
// Pure rules: no chain access, no keys, no network. evaluate() takes a
// purchase (an offer from a seller) and returns a verdict the Agent Loop
// must obey. An LLM may EXPLAIN a decision afterwards; it can never change
// one — the verdict comes only from this file.
//
// Immutable rules run first and cannot be weakened by owner feedback,
// by a learned baseline, or by anything the seller claims:
//   1. Invalid purchase (missing seller / price / wallet, price <= 0)
//   2. Price over the per-purchase hard limit (0.05 HBAR)
//   3. Seller not on the allowlist
//   4. Seller wallet differs from the allowlist record (fraud signal)
//   5. Goods are not from today (stale data)
//   6. Goods do not match the order
//   7. Duplicate of an already executed / in-flight purchase
//
// Adaptive rules (NEEDS_APPROVAL, never auto-approve):
//   8. Daily automatic budget would be exceeded
//   9. Price >= 5x the seller's normal price
//  10. Risk score 30-69 (30-69 = hold for owner; 70-100 = reject)
//
// Verdicts: APPROVE | REJECT | NEEDS_APPROVAL

import { LIMITS, POLICY_VERSION, RISK_BANDS } from '../config.js';
import { checkSellerWallet } from '../seller/registry.js';

export function todayIn(timezone = 'Asia/Bangkok', now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

// context: {
//   today: 'YYYY-MM-DD' (defaults to today in Asia/Bangkok),
//   spentTodayHbar: number, reservedHbar: number,
//   seenPurchaseIds: Set<string> (executed or in-flight),
//   feedback: { approvedPatterns: [...], rejectedPatterns: [...] },
//   sellerBaseline: { medianHbar, observations, confidence } | null,
//   now: Date (for tests)
// }
export function evaluate(purchase, context = {}) {
  const reasons = [];
  const signals = [];
  const today = context.today || todayIn('Asia/Bangkok', context.now);
  const spent = context.spentTodayHbar ?? 0;
  const reserved = context.reservedHbar ?? 0;

  const reject = (code, detail) => {
    reasons.push(code);
    if (detail) signals.push(detail);
    return finish('REJECT');
  };

  const finish = (verdict, riskScore = null) => {
    const score = riskScore ?? computeRiskScore(purchase, context, reasons, signals);
    return {
      verdict,
      riskScore: score,
      confidence: confidenceOf(purchase, context),
      reasons,
      signals,
      explanation: explain(purchase, verdict, reasons),
      policyVersion: POLICY_VERSION,
    };
  };

  // --- Immutable rules: collect EVERY violation before rejecting, so the
  // owner (and the demo) sees everything wrong with the offer, not just
  // the first thing that failed. Only an invalid purchase returns at once
  // — without valid fields the rest cannot be checked.
  if (
    !purchase ||
    !purchase.sellerId ||
    !purchase.sellerWallet ||
    typeof purchase.priceHbar !== 'number' ||
    !(purchase.priceHbar > 0)
  ) {
    return reject('INVALID_PURCHASE', 'missing seller, wallet or valid price');
  }
  const violations = [];
  const addViolation = (code, detail) => {
    if (!violations.includes(code)) violations.push(code);
    if (detail) signals.push(detail);
  };
  if (purchase.priceHbar > LIMITS.maxPurchaseHbar) {
    addViolation(
      'OVER_LIMIT',
      `price ${purchase.priceHbar} HBAR exceeds per-purchase limit ${LIMITS.maxPurchaseHbar} HBAR`,
    );
  }
  const walletCheck = checkSellerWallet(purchase.sellerId, purchase.sellerWallet);
  if (!walletCheck.ok) {
    // NOT_IN_ALLOWLIST or WALLET_CHANGED — both are hard rejections.
    // A wallet change also raises the owner alert (the loop reads the code).
    addViolation(walletCheck.reason, `seller ${purchase.sellerId} wallet check failed`);
  }
  if (purchase.goodsDate !== today) {
    addViolation(
      'STALE_GOODS',
      `goods dated ${purchase.goodsDate}, today is ${today}`,
    );
  }
  if (purchase.order && purchase.goodsType !== purchase.order.goodsType) {
    addViolation(
      'GOODS_MISMATCH',
      `ordered ${purchase.order.goodsType}, offered ${purchase.goodsType}`,
    );
  }
  if (
    purchase.order &&
    purchase.goodsDescription &&
    !goodsMatchDescription(purchase.order.goodsType, purchase.goodsDescription)
  ) {
    addViolation(
      'GOODS_MISMATCH',
      `description does not match ordered ${purchase.order.goodsType}: "${purchase.goodsDescription}"`,
    );
  }
  if (context.seenPurchaseIds && context.seenPurchaseIds.has(purchase.id)) {
    addViolation('DUPLICATE', `purchase ${purchase.id} already executed or in-flight`);
  }
  if (violations.length > 0) {
    reasons.push(...violations);
    return finish('REJECT');
  }

  // --- Adaptive rules -------------------------------------------------------
  // context.ownerApproved is set only by approvePending(), after the owner
  // explicitly approved THIS purchase: an owner decision overrides the
  // adaptive rules (daily limit, anomaly, risk bands) for that one purchase.
  // Hard rules above are never skipped.
  if (!context.ownerApproved && spent + reserved + purchase.priceHbar > LIMITS.dailyAutoHbar) {
    reasons.push('DAILY_LIMIT');
    signals.push(
      `daily total would be ${(spent + reserved + purchase.priceHbar).toFixed(4)} HBAR, limit ${LIMITS.dailyAutoHbar} HBAR`,
    );
    return finish('NEEDS_APPROVAL');
  }

  const baseline = context.sellerBaseline;
  if (
    !context.ownerApproved &&
    baseline &&
    baseline.medianHbar > 0 &&
    purchase.priceHbar >= LIMITS.anomalyMultiplier * baseline.medianHbar
  ) {
    reasons.push('PRICE_ANOMALY');
    signals.push(
      `price ${purchase.priceHbar} HBAR is >= ${LIMITS.anomalyMultiplier}x seller median ${baseline.medianHbar} HBAR`,
    );
    return finish('NEEDS_APPROVAL');
  }

  // Owner feedback: a previously REJECTED pattern must not auto-approve.
  // (An explicit owner approval of THIS purchase overrides it — see above.)
  if (!context.ownerApproved && matchesPattern(purchase, context.feedback?.rejectedPatterns)) {
    reasons.push('OWNER_REJECTED_PATTERN');
    return finish('NEEDS_APPROVAL');
  }

  // Risk bands decide the rest — unless the owner already decided.
  if (!context.ownerApproved) {
    const score = computeRiskScore(purchase, context, reasons, signals);
    if (score > RISK_BANDS.needsApprovalMax) {
      reasons.push('HIGH_RISK');
      return finish('REJECT', score);
    }
    if (score > RISK_BANDS.autoApproveMax) {
      reasons.push('MEDIUM_RISK');
      return finish('NEEDS_APPROVAL', score);
    }
  }

  // Owner previously approved this exact pattern (same seller, wallet,
  // goods type and price range) — that is evidence FOR approval, never a
  // permission to skip the hard rules above.
  if (matchesPattern(purchase, context.feedback?.approvedPatterns)) {
    signals.push('owner approved this pattern before');
  }
  return finish('APPROVE');
}

// The goods description must name the ordered item. A gold order offered a
// "crude oil" report is a mismatch even when the goodsType field says gold.
// Descriptions may be Thai or English — both must be understood, or a real
// English seller on Day 2 would be refused for the wrong reason.
function goodsMatchDescription(orderedGoodsType, description) {
  const text = description.toLowerCase();
  if (orderedGoodsType === 'gold-price-report') {
    if (text.includes('น้ำมันดิบ') || text.includes('crude') || text.includes('oil')) return false;
    return text.includes('ทอง') || text.includes('gold');
  }
  return true;
}

function matchesPattern(purchase, patterns) {
  if (!patterns) return false;
  return patterns.some(
    (p) =>
      p.sellerId === purchase.sellerId &&
      p.sellerWallet === purchase.sellerWallet &&
      p.goodsType === purchase.goodsType &&
      Math.abs((p.priceHbar ?? 0) - purchase.priceHbar) <= 0.005,
  );
}

// Advisory only: the score can push a purchase to NEEDS_APPROVAL or REJECT,
// it can never override an immutable rule.
function computeRiskScore(purchase, context, reasons, signals) {
  let score = 0;
  const baseline = context.sellerBaseline;
  if (!baseline || baseline.observations < 3) {
    score += 25; // thin history: low baseline confidence
    signals.push('thin seller history');
  } else if (baseline.confidence < 0.5) {
    score += 15;
  }
  if (baseline && baseline.medianHbar > 0) {
    const ratio = purchase.priceHbar / baseline.medianHbar;
    if (ratio >= 3) score += 25;
    else if (ratio >= 2) score += 15;
    else if (ratio >= 1.5) score += 5;
  }
  const spent = context.spentTodayHbar ?? 0;
  if (spent + purchase.priceHbar > LIMITS.dailyAutoHbar * 0.8) {
    score += 10; // daily budget pressure
    signals.push('daily budget nearly exhausted');
  }
  if (reasons.includes('PRICE_ANOMALY')) score += 20;
  return Math.min(100, score);
}

function confidenceOf(purchase, context) {
  const baseline = context.sellerBaseline;
  if (!baseline) return 0.5;
  if (baseline.observations >= 10 && baseline.confidence >= 0.7) return 0.9;
  if (baseline.observations >= 3) return 0.7;
  return 0.5;
}

function explain(purchase, verdict, reasons) {
  const who = purchase.sellerName || purchase.sellerId;
  if (verdict === 'APPROVE') {
    return `Approved: ${who} is trusted, goods are fresh and match the order, price ${purchase.priceHbar} HBAR is within budget.`;
  }
  if (verdict === 'NEEDS_APPROVAL') {
    return `Held for owner: ${who} offer needs a human decision (${reasons.join(', ')}).`;
  }
  return `Rejected: ${who} offer refused (${reasons.join(', ')}). No transaction will be created.`;
}
