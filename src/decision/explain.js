// Decision explainer — the LLM explains, it never decides.
//
// The Policy Engine produces the verdict; this module turns it into a
// 1-2 sentence Thai explanation for the owner / the demo. It calls
// deepseek-v4-flash through the Adaption API (tested Dec 4: 3/3 correct,
// 2-4 s, ~$0.00006/call). With no API key configured it falls back to the
// policy explanation, so Day 1 works offline and the demo never blocks on
// the network.
//
// The model is never given the private key, a seed, or any credential.

const DEFAULT_BASE_URL = 'https://api.prod.adaptionlabs.ai/api/v1';
const MODEL = 'deepseek-v4-flash';

export async function explainDecision(
  decision,
  purchase,
  { apiKey = process.env.ADAPTION_API_KEY, baseUrl = process.env.ADAPTION_BASE_URL || DEFAULT_BASE_URL } = {},
) {
  const fallback = decision.explanation;
  if (!apiKey) return fallback;
  const prompt =
    `คุณคือผู้ช่วยอธิบายการตัดสินใจของเอเจนต์ซื้อของบน Hedera testnet ให้เจ้าของฟังเป็นภาษาไทย 1-2 ประโยค สั้น ตรงประเด็น ไม่แต่งเพิ่ม\n` +
    `คำตัดสิน: ${decision.verdict}\n` +
    `เหตุผล (รหัส): ${decision.reasons.join(', ') || 'ไม่มี'}\n` +
    `คะแนนความเสี่ยง: ${decision.riskScore}/100\n` +
    `ร้าน: ${purchase.sellerName || purchase.sellerId} ราคา ${purchase.priceHbar} HBAR ของ: ${purchase.goodsDescription || purchase.goodsType} วันที่ของ: ${purchase.goodsDate}`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/responses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: MODEL,
        input: prompt,
        temperature: 0.2,
        max_output_tokens: 300,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return fallback;
    const payload = await res.json();
    const text = extractText(payload).trim();
    return text || fallback;
  } catch {
    return fallback;
  }
}

function extractText(payload) {
  if (typeof payload?.output_text === 'string') return payload.output_text;
  for (const item of payload?.output ?? []) {
    for (const c of item?.content ?? []) {
      if (c?.type === 'output_text' && typeof c.text === 'string') return c.text;
    }
  }
  return '';
}
