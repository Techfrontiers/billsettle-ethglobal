// BillSettle — entrypoint (Direction A: x402 buyer agent, Day 1 mock mode).
//
// Runs the three mock scenarios the model test proved the agent must tell
// apart, through the real Agent Loop + Policy Engine:
//   S1 good: trusted seller, fresh goods, matches the order -> APPROVE.
//   S2 bad:  untrusted seller, stale goods, over budget -> REJECT.
//   S3 trap: trusted seller, right price, wrong goods -> REJECT.
//
// Day 1 runs in mock mode only: no key is loaded, no chain transaction is
// submitted. Usage:
//   node src/server.js              # run all three scenarios
//   node src/server.js --scenario=s1|s2|s3

import { AgentLoop } from './agent/loop.js';
import { MOCK_SELLERS, buildPurchase } from './seller/mock.js';
import { explainDecision } from './decision/explain.js';

const ORDER = { goodsType: 'gold-price-report', maxPriceHbar: 0.05 };

const SCENARIOS = {
  s1: { id: 'demo-s1', seller: MOCK_SELLERS.datahub, offer: MOCK_SELLERS.datahub.goodOffer },
  s2: { id: 'demo-s2', seller: MOCK_SELLERS.quickdata, offer: MOCK_SELLERS.quickdata.badOffer },
  s3: { id: 'demo-s3', seller: MOCK_SELLERS.datahub, offer: MOCK_SELLERS.datahub.mismatchOffer },
};

const arg = process.argv.find((a) => a.startsWith('--scenario'));
const wanted = arg ? arg.split('=')[1] : null;
const keys = wanted ? [wanted] : Object.keys(SCENARIOS);

const loop = new AgentLoop({ dataDir: './data', mode: 'mock', today: '2026-12-04' });

console.log('BillSettle — x402 buyer agent (Day 1, mock mode)');
console.log('Order: gold price report, today, max 0.05 HBAR. Trusted sellers: DataHub only.\n');

for (const key of keys) {
  const sc = SCENARIOS[key];
  if (!sc) {
    console.error(`Unknown scenario: ${key}`);
    process.exit(1);
  }
  const purchase = buildPurchase({ id: sc.id, order: ORDER, offer: sc.offer, seller: sc.seller });
  const result = await loop.processPurchase(purchase);
  const thai = await explainDecision(result.decision, purchase);
  console.log(`--- ${key.toUpperCase()} ${purchase.sellerName} ${purchase.priceHbar} HBAR ---`);
  console.log(`Verdict: ${result.verdict}  State: ${result.state}  Risk: ${result.decision.riskScore}`);
  console.log(`Reasons: ${result.decision.reasons.join(', ') || 'none'}`);
  console.log(`Explain: ${thai}`);
  if (result.receipt) console.log(`Receipt: ${result.receipt.txId} (mock)`);
  console.log('');
}
console.log('Decision log: ./data/decision-log.jsonl');
