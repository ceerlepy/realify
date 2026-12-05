// Realify API — Cloudflare Worker (Free plan)
// POST /check  { app, text }  ->  { verdict, product, seller, headline, summary, reasons[], sources[] }

const REVIEW_DOMAINS = [
  "reddit.com", "trustpilot.com", "sitejabber.com", "scamadviser.com",
  "sikayetvar.com", "reviews.io", "bbb.org",
];

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === "GET" && url.pathname === "/health") return json({ ok: true });
    if (req.method !== "POST" || url.pathname !== "/check") return json({ error: "not found" }, 404);

    const auth = req.headers.get("authorization") || "";
    if (!env.APP_TOKEN || auth !== `Bearer ${env.APP_TOKEN}`) return json({ error: "unauthorized" }, 401);

    let body;
    try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }
    const app = String(body.app || "Bilinmeyen uygulama").slice(0, 40);
    const text = String(body.text || "").slice(0, 4000);
    if (!text.trim()) return json({ error: "empty text" }, 400);

    try {
      // 1) Ekran metninden ürün / satıcı çıkar
      const ent = await extract(env, app, text);
      if (!ent.product && !ent.seller) {
        return json(result("belirsiz", ent, "Ekranda ürün bulunamadı",
          "Ekrandan ürün veya satıcı bilgisi çıkarılamadı. Ürün sayfası açıkken tekrar dene.", [], []));
      }

      // 2) Tavily ile ara (2 basic arama = 2 kredi)
      const who = [ent.seller, ent.brand].filter(Boolean).join(" ");
      const q1 = `${who || ent.product} ${app} reviews scam fake complaints`.trim();
      const q2 = `${ent.product} ${who}`.trim();
      const [r1, r2] = await Promise.all([
        tavily(env, q1, null),
        tavily(env, q2, REVIEW_DOMAINS),
      ]);
      const seen = new Set();
      const hits = [...r1, ...r2].filter(h => h.url && !seen.has(h.url) && seen.add(h.url)).slice(0, 10);

      if (hits.length === 0) {
        return json(result("belirsiz", ent, "Bağımsız kaynakta bilgi bulunamadı",
          "Bu ürün veya satıcı hakkında Reddit, Trustpilot ve benzeri sitelerde bir şey bulunamadı. Bu tek başına ne iyi ne kötü bir işaret.", [], []));
      }

      // 3) Karar
      const v = await judge(env, app, ent, hits);
      // Model link uydurmasın: sadece gerçekten bulunan URL'leri kabul et
      const allowed = new Map(hits.map(h => [h.url, h.title]));
      let sources = (Array.isArray(v.sources) ? v.sources : [])
        .map(s => (typeof s === "string" ? s : s && s.url))
        .filter(u => allowed.has(u))
        .map(u => ({ title: allowed.get(u) || u, url: u }));
      if (sources.length === 0) sources = hits.slice(0, 5).map(h => ({ title: h.title || h.url, url: h.url }));

      const verdict = ["guvenilir", "supheli", "riskli", "belirsiz"].includes(v.verdict) ? v.verdict : "belirsiz";
      return json(result(verdict, ent, v.headline, v.summary,
        Array.isArray(v.reasons) ? v.reasons.slice(0, 6).map(String) : [], sources));
    } catch (e) {
      return json({ error: String(e && e.message || e).slice(0, 300) }, 502);
    }
  },
};

function result(verdict, ent, headline, summary, reasons, sources) {
  return {
    verdict,
    product: ent.product || "",
    seller: ent.seller || "",
    headline: String(headline || "").slice(0, 100),
    summary: String(summary || ""),
    reasons,
    sources,
  };
}

async function extract(env, app, text) {
  const out = await llm(env, [
    { role: "system", content: "You extract shopping product info from noisy OCR text of a phone screen. Reply with ONLY a JSON object." },
    { role: "user", content:
`Platform: ${app}
OCR text:
"""
${text}
"""
Return JSON: {"product": "short product name", "brand": "brand or empty", "seller": "shop/seller name or empty"}.
Use empty strings when unknown. Do not invent.` },
  ], 200);
  return {
    product: String(out.product || "").slice(0, 120),
    brand: String(out.brand || "").slice(0, 60),
    seller: String(out.seller || "").slice(0, 80),
  };
}

async function judge(env, app, ent, hits) {
  const evidence = hits.map((h, i) =>
    `[${i + 1}] ${h.title}\nURL: ${h.url}\n${String(h.content || "").slice(0, 500)}`).join("\n\n");
  return llm(env, [
    { role: "system", content: "Sen tüketiciyi sahte ürün ve dolandırıcılığa karşı uyaran bir asistansın. Sadece verilen kanıtlara dayan, uydurma. Cevabın SADECE JSON olsun." },
    { role: "user", content:
`Platform: ${app}
Ürün: ${ent.product}
Marka: ${ent.brand}
Satıcı: ${ent.seller}

Arama sonuçları:
${evidence}

Bu kanıtlara göre bu ürün/satıcı için karar ver. Kanıtlar bu satıcı veya ürünle ilgili değilse ya da yetersizse "belirsiz" de.
JSON:
{"verdict":"guvenilir|supheli|riskli|belirsiz","headline":"en fazla 80 karakter Türkçe","summary":"2-3 cümle Türkçe özet","reasons":["Türkçe kısa gerekçeler"],"sources":["kullandığın kanıtların URL'leri"]}` },
  ], 700);
}

async function llm(env, messages, maxTokens) {
  const r = await env.AI.run(env.MODEL || "@cf/meta/llama-3.1-8b-instruct", {
    messages, max_tokens: maxTokens, temperature: 0.1,
  });
  const s = typeof r === "string" ? r : (r && (r.response ?? r.result?.response)) ;
  if (s && typeof s === "object") return s;          // bazı modeller doğrudan obje döner
  return parseJson(String(s || ""));
}

function parseJson(s) {
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return {};
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return {}; }
}

async function tavily(env, query, domains) {
  const body = { query: query.slice(0, 380), search_depth: "basic", max_results: 6 };
  if (domains) body.include_domains = domains;
  const r = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.TAVILY_API_KEY}` },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`Tavily ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const d = await r.json();
  return (d.results || []).map(x => ({ title: x.title, url: x.url, content: x.content }));
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status, headers: { "content-type": "application/json; charset=utf-8" },
  });
}
