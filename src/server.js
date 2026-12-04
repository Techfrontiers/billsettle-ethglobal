// BillSettle — entrypoint (Direction A: x402 buyer agent, Day 2).
//
// Runs the three scenarios the model test proved the agent must tell
// apart, through the real Agent Loop + Policy Engine — now over real
// HTTP against the separate Signing Service and real seller agents:
//
//   S1 good: DataHub (trusted) offers today's gold report for 0.01 HBAR
//            -> agent fetches the offer, approves, pays via the Signing
//            Service, verifies the receipt + the delivered goods.
//   S2 bad:  QuickData (unlisted) offers a stale report for 0.08 HBAR
//            -> REJECT, no signing request, no transaction.
//   S3 trap: DataHub offers the right price — but the goods are a crude
//            oil report, not gold -> REJECT.
//
// Default (Day 2 live mode): the Signing Service must be running on
// 127.0.0.1:28081 and the sellers on 28082 (DataHub) / 28083 (QuickData).
// If they are not up, the demo fails loudly with instructions — it never
// silently falls back to mock, or the demo would be fake.
//   node src/server.js                 # live HTTP mode
//   node src/server.js --scenario=s1   # one scenario
//   node src/server.js --mock          # Day 1 in-process mock mode
//
// The Signing Service runs in mock mode until the operator key file is
// placed (see README): receipts are then mock:true. In live mode the
// same flow submits a real Hedera testnet transfer.

import { AgentLoop } from './agent/loop.js';
import { SigningServiceClient, readHmacSecret } from './signing/client.js';
import { HcsAuditClient } from './audit/client.js';
import { fetchOffer, fetchGoods, buildPurchaseFromOffer } from './seller/client.js';
import { MOCK_SELLERS, buildPurchase } from './seller/mock.js';
import { explainDecision } from './decision/explain.js';
import {
  SIGNING_URL,
  SELLER_URL,
  SELLER_QUICKDATA_URL,
  HMAC_SECRET_FILE,
} from './config.js';

const ORDER = { goodsType: 'gold-price-report', maxPriceHbar: 0.05 };
const TODAY = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });

const arg = process.argv.find((a) => a.startsWith('--scenario'));
const wanted = arg ? arg.split('=')[1] : null;
const mockMode = process.argv.includes('--mock');

async function checkServices() {
  const missing = [];
  for (const [name, url] of [
    ['Signing Service', SIGNING_URL],
    ['DataHub seller', SELLER_URL],
    ['QuickData seller', SELLER_QUICKDATA_URL],
  ]) {
    try {
      const res = await fetch(`${url}/health`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch {
      missing.push(`${name} (${url}/health)`);
    }
  }
  if (missing.length > 0) {
    console.error('Services not reachable (live mode needs all three):');
    for (const m of missing) console.error(`  - ${m}`);
    console.error('Start them with: sudo systemctl start billsettle-signer billsettle-seller-datahub billsettle-seller-quickdata');
    console.error('Or run the Day 1 mock demo: node src/server.js --mock');
    process.exit(1);
  }
}

async function liveLoop() {
  await checkServices();
  const secret = readHmacSecret(process.env.BILLSETTLE_HMAC_SECRET_FILE || HMAC_SECRET_FILE);
  const signing = new SigningServiceClient({ baseUrl: SIGNING_URL, secret });
  const seller = { fetchGoods: (purchaseId) => fetchGoods({ baseUrl: SELLER_URL, purchaseId }) };
  // Every terminal decision is published to HCS via the Signing Service
  // (it holds the key and pays the fee). A failed publish is logged by
  // the loop and never changes the purchase outcome.
  const audit = new HcsAuditClient({ baseUrl: SIGNING_URL, secret });
  const loop = new AgentLoop({ dataDir: './data', mode: 'mock', today: TODAY, signing, seller, audit });
  return loop;
}

function mockLoop() {
  return new AgentLoop({ dataDir: './data', mode: 'mock', today: TODAY });
}

console.log('BillSettle — x402 buyer agent (Day 2, live HTTP mode)');
console.log('Order: gold price report, today, max 0.05 HBAR. Trusted sellers: DataHub only.\n');

const loop = mockMode ? mockLoop() : await liveLoop();

async function livePurchase(id, baseUrl, variant) {
  const offer = await fetchOffer({ baseUrl, variant });
  return buildPurchaseFromOffer({ id, order: ORDER, offer });
}

const SCENARIOS = mockMode
  ? {
      s1: { id: 'demo-s1', purchase: buildPurchase({ id: 'demo-s1', order: ORDER, offer: MOCK_SELLERS.datahub.goodOffer, seller: MOCK_SELLERS.datahub }) },
      s2: { id: 'demo-s2', purchase: buildPurchase({ id: 'demo-s2', order: ORDER, offer: MOCK_SELLERS.quickdata.badOffer, seller: MOCK_SELLERS.quickdata }) },
      s3: { id: 'demo-s3', purchase: buildPurchase({ id: 'demo-s3', order: ORDER, offer: MOCK_SELLERS.datahub.mismatchOffer, seller: MOCK_SELLERS.datahub }) },
    }
  : {
      s1: { id: 'demo-s1', purchase: await livePurchase('demo-s1', SELLER_URL, 'good') },
      s2: { id: 'demo-s2', purchase: await livePurchase('demo-s2', SELLER_QUICKDATA_URL, 'good') },
      s3: { id: 'demo-s3', purchase: await livePurchase('demo-s3', SELLER_URL, 'mismatch') },
    };

const keys = wanted ? [wanted] : Object.keys(SCENARIOS);

for (const key of keys) {
  const sc = SCENARIOS[key];
  if (!sc) {
    console.error(`Unknown scenario: ${key}`);
    process.exit(1);
  }
  const purchase = sc.purchase;
  const result = await loop.processPurchase(purchase);
  const thai = result.decision
    ? await explainDecision(result.decision, purchase)
    : '(duplicate of an earlier purchase — see decision log)';
  console.log(`--- ${key.toUpperCase()} ${purchase.sellerName} ${purchase.priceHbar} HBAR (${purchase.source}) ---`);
  console.log(`Verdict: ${result.verdict}  State: ${result.state}  Risk: ${result.decision.riskScore}`);
  console.log(`Reasons: ${result.decision.reasons.join(', ') || 'none'}`);
  console.log(`Explain: ${thai}`);
  if (result.receipt) {
    console.log(`Receipt: ${result.receipt.txId} (${result.receipt.mock ? 'mock' : 'REAL — ' + result.receipt.hashscanUrl})`);
  }
  if (result.delivery) console.log(`Delivery: ${result.delivery.ok ? 'verified' : 'FAILED — ' + result.delivery.reason}`);
  console.log('');
}
console.log('Decision log: ./data/decision-log.jsonl');
