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

    // Günlük sınır (Workers AI ücretsiz kotasını aşmamak için)
    const lim = await takeQuota(env);
    if (!lim.ok) {
      return json({ error: `Günlük kontrol sınırı (${lim.max}) doldu. Yarın (00:00 UTC) tekrar dene.` }, 429);
    }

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

      // 3) Karar
      const v = await judge(env, app, ent, hits, text);
      // Model link uydurmasın: sadece gerçekten bulunan URL'leri kabul et
      const allowed = new Map(hits.map(h => [h.url, h.title]));
      let sources = (Array.isArray(v.sources) ? v.sources : [])
        .map(s => (typeof s === "string" ? s : s && s.url))
        .filter(u => allowed.has(u))
        .map(u => ({ title: allowed.get(u) || u, url: u }));

      const levels = normLevels(v.levels);
      // Genel karar: ürün ve satıcı katmanlarının en kötüsü (platform ayrı gösterilir)
      let verdict = worst([levels.urun.verdict, levels.satici.verdict]);
      if (verdict === "belirsiz" && VERDICTS.includes(v.verdict)) verdict = v.verdict;
      const out = result(verdict, ent, v.headline, v.summary,
        Array.isArray(v.reasons) ? v.reasons.slice(0, 6).map(String) : [], sources);
      out.levels = levels;
      return json(out);
    } catch (e) {
      return json({ error: String(e && e.message || e).slice(0, 300) }, 502);
    }
  },
};

const VERDICTS = ["guvenilir", "supheli", "riskli", "belirsiz"];
const SEVERITY = { belirsiz: 0, guvenilir: 1, supheli: 2, riskli: 3 };

function worst(list) {
  return list.reduce((a, b) => (SEVERITY[b] > SEVERITY[a] ? b : a), "belirsiz");
}

function normLevels(l) {
  const one = x => ({
    verdict: x && VERDICTS.includes(x.verdict) ? x.verdict : "belirsiz",
    note: String((x && x.note) || "").slice(0, 200),
  });
  l = l && typeof l === "object" ? l : {};
  return { urun: one(l.urun), satici: one(l.satici), platform: one(l.platform) };
}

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

async function judge(env, app, ent, hits, screenText) {
  const evidence = hits.length
    ? hits.map((h, i) =>
        `[${i + 1}] ${h.title}\nURL: ${h.url}\n${String(h.content || "").slice(0, 500)}`).join("\n\n")
    : "(dış kaynakta sonuç bulunamadı)";
  return llm(env, [
    { role: "system", content: "Sen tüketiciyi sahte ürün ve dolandırıcılığa karşı uyaran bir asistansın. Sadece verilen kanıtlara dayan, uydurma. Cevabın SADECE JSON olsun." },
    { role: "user", content:
`Platform: ${app}
Ürün: ${ent.product}
Marka: ${ent.brand}
Satıcı: ${ent.seller}

A) EKRAN METNİ — kullanıcının baktığı ilanın kendisi. Bu ilana ve bu satıcıya ait DOĞRUDAN kanıttır
(puan, yorum sayısı, satış sayısı, rozetler, ekranda görünen yorumlar, fiyat, mağaza bilgisi):
"""
${String(screenText).slice(0, 2500)}
"""

B) DIŞ KAYNAKLAR — web araması sonuçları:
${evidence}

Kurallar:
- Önce A'daki sinyallere bak (ör. çok düşük puan, çok az satış, piyasa değerinin çok altında fiyat, olumsuz yorumlar).
- B'deki bir sonuç SADECE açıkça bu satıcıdan/mağazadan bahsediyorsa karara katılır.
- Platformun geneli (ör. Trustpilot'ta "Etsy" sayfası) veya başka satıcılar hakkındaki sonuçlar bu satıcı için kanıt DEĞİLDİR; bunları karara katma, istersen gerekçelerde "genel bilgi" diye belirt.
- Yeterli kanıt yoksa "belirsiz" de.
JSON:
Her katmanı AYRI değerlendir:
- urun: bu ürün sahte/replika/fotoğraftan farklı mı?
- satici: bu satıcı/mağaza hakkında dolandırıcılık, sahte ürün, gönderilmeyen sipariş sinyali var mı? (ürün iyi görünse bile satıcı riskli olabilir)
- platform: SADECE platformun kendisi sahte/dolandırıcı bir site ise "riskli" de. Etsy, Amazon gibi büyük platformlarda genel şikayetler varsa "belirsiz" bırak.
{"levels":{"urun":{"verdict":"guvenilir|supheli|riskli|belirsiz","note":"kısa Türkçe"},"satici":{"verdict":"...","note":"..."},"platform":{"verdict":"...","note":"..."}},"verdict":"guvenilir|supheli|riskli|belirsiz","headline":"en fazla 80 karakter Türkçe","summary":"2-3 cümle Türkçe özet","reasons":["Türkçe kısa gerekçeler; her birinin başına [Ekran], [Satıcıya dair kaynak] veya [Genel bilgi] yaz"],"sources":["sadece bu satıcıyla ilgili kullandığın URL'ler"]}` },
  ], 700);
}

async function llm(env, messages, maxTokens) {
  const r = await env.AI.run(env.MODEL || "@cf/meta/llama-3.1-8b-instruct-fp8-fast", {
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

async function takeQuota(env) {
  const max = Number(env.DAILY_LIMIT || 40);
  const stub = env.LIMITER.get(env.LIMITER.idFromName("global"));
  const r = await stub.fetch(`https://limiter/take?max=${max}`);
  return r.json();
}

// Günlük sayaç: tek bir Durable Object, gün anahtarıyla sayar (UTC).
export class DailyLimiter {
  constructor(state) { this.state = state; }
  async fetch(req) {
    const max = Number(new URL(req.url).searchParams.get("max") || 40);
    const day = new Date().toISOString().slice(0, 10);
    const key = "count:" + day;
    const n = (await this.state.storage.get(key)) || 0;
    if (n >= max) return Response.json({ ok: false, used: n, max });
    await this.state.storage.put(key, n + 1);
    return Response.json({ ok: true, used: n + 1, max });
  }
}
