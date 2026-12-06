// Realify API — Cloudflare Worker
// POST /check  { app, text }
//   -> { verdict, product, seller, headline, summary, reasons[], sources[], levels{}, meta{} }

const REVIEW_DOMAINS = [
  "reddit.com", "trustpilot.com", "sitejabber.com", "scamadviser.com",
  "sikayetvar.com", "reviews.io", "bbb.org",
];

// Satıcının kendi mağaza/yorum sayfası platformun sitesinde durur; ilk arama oraya
const PLATFORM_DOMAINS = {
  Etsy: ["etsy.com"],
  Amazon: ["amazon.com", "amazon.co.uk", "amazon.de", "amazon.com.tr"],
  Temu: ["temu.com"],
  AliExpress: ["aliexpress.com"],
  SHEIN: ["shein.com"],
  eBay: ["ebay.com", "ebay.co.uk"],
  Trendyol: ["trendyol.com"],
};

// Workers AI fiyatları (neuron / 1M token) — developers.cloudflare.com/workers-ai/platform/pricing
const NEURON_RATES = {
  "@cf/meta/llama-3.1-8b-instruct-fp8-fast": [4119, 34868],
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast": [26668, 204805],
};
const DEFAULT_EXTRACT_MODEL = "@cf/meta/llama-3.1-8b-instruct-fp8-fast";
const DEFAULT_JUDGE_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

const VERDICTS = ["guvenilir", "supheli", "riskli", "belirsiz"];
const SEVERITY = { belirsiz: 0, guvenilir: 1, supheli: 2, riskli: 3 };

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === "GET" && url.pathname === "/health") return json({ ok: true });
    if (req.method === "POST" && url.pathname === "/probe/vision") {
      // GEÇİCİ TEST: görsel modellerin yapay zekâ görselini ayırt edip edemediğini ölçer (token korumalı)
      if (!env.APP_TOKEN || req.headers.get("authorization") !== `Bearer ${env.APP_TOKEN}`) return json({ error: "unauthorized" }, 401);
      return json(await probeVision(env, await req.json()));
    }
    if (req.method === "POST" && url.pathname === "/probe/compare") {
      if (!env.APP_TOKEN || req.headers.get("authorization") !== `Bearer ${env.APP_TOKEN}`) return json({ error: "unauthorized" }, 401);
      return json(await probeCompare(env, await req.json()));
    }
    if (req.method === "POST" && url.pathname === "/probe/og") {
      if (!env.APP_TOKEN || req.headers.get("authorization") !== `Bearer ${env.APP_TOKEN}`) return json({ error: "unauthorized" }, 401);
      return json(await probeOg(env, await req.json()));
    }
    if (req.method !== "POST" || url.pathname !== "/check") return json({ error: "not found" }, 404);

    const auth = req.headers.get("authorization") || "";
    if (!env.APP_TOKEN || auth !== `Bearer ${env.APP_TOKEN}`) return json({ error: "unauthorized" }, 401);

    let body;
    try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }
    const link = normLink(body.link);          // ilanın linki (paylaş / pano / yapıştır); yoksa null
    const app = (link && link.app) || String(body.app || "Bilinmeyen uygulama").slice(0, 40);
    const text = String(body.text || "").slice(0, 4000);
    const lang = body.lang === "tr" ? "tr" : "en";
    const T = MSG[lang];
    if (!text.trim() && !link) return json({ error: "empty text" }, 400);

    // Günlük sınır (Workers AI ücretsiz kotasını aşmamak için)
    const lim = await takeQuota(env);
    if (!lim.ok) {
      return json({ error: T.limit(lim.max) }, 429);
    }

    const meter = newMeter();
    const started = Date.now();
    try {
      // 0) Link varsa ilan sayfasının kendisini oku (ürün, fiyat, satıcı ve satıcının profil linki orada)
      let listing = null;
      if (link) {
        const lp = await tavilyExtract(env, meter, [link.href], "listing");
        if (lp[0]) listing = lp[0];
      }
      const evidenceText = [
        text,
        listing ? `İLAN SAYFASI (${link.href}):\n${listing.text}` : (link ? `İLAN LİNKİ: ${link.href}` : ""),
      ].filter(Boolean).join("\n\n");

      // 1) Ekran / ilan metninden ürün / satıcı çıkar (küçük model)
      const ent = await extract(env, meter, app, evidenceText);
      if (!ent.product && !ent.seller) {
        const out = result("belirsiz", ent, T.noProductTitle, T.noProductText, [], []);
        out.meta = finishMeter(meter, started, lim);
        log(app, ent, out);
        return json(out);
      }

      // 2) Tavily ile ara (2 basic arama = 2 kredi)
      //  a) Platformun kendi sitesinde satıcının mağaza / yorum sayfası (ör. etsy.com/shop/X/reviews)
      //  b) Aynı satıcının şikayetleri: platformda ve bağımsız yorum / şikayet sitelerinde
      const subject = ent.seller || ent.brand || ent.product;
      const platformDomains = PLATFORM_DOMAINS[app] || null;
      // Test (Tavily, gerçek Etsy mağazaları): Tavily'nin döndürdüğü yorum parçası sorguya göre seçiliyor.
      //  - Nötr sorgu satıcının yorum sayfalarını ve genel puanı getiriyor.
      //  - Satıcı adı TIRNAK İÇİNDE + şikayet kelimeleri, aynı satıcının olumsuz yorumlarını öne çıkarıyor
      //    (tırnaksız sorgu başka mağazalara kayıyordu).
      const qShop = ent.seller ? `${ent.seller} shop reviews` : `${ent.product} ${ent.brand} reviews`.trim();
      const qRep = `"${subject}" reviews disappointed not as pictured never arrived fake refund scam`;
      const repDomains = platformDomains ? [...platformDomains, ...REVIEW_DOMAINS] : REVIEW_DOMAINS;
      // Satıcının yorum sayfası: önce ilan sayfasındaki satıcı linkinden (kesin), yoksa ekrandaki addan kur
      const fromListing = listing ? sellerUrlsFromListing(app, link.host, listing.raw) : [];
      const directUrls = fromListing.length ? fromListing : shopReviewUrls(app, ent.seller);
      const [r1, r2, direct] = await Promise.all([
        tavily(env, meter, qShop, platformDomains),
        tavily(env, meter, qRep, repDomains),
        directUrls.length ? tavilyExtract(env, meter, directUrls) : Promise.resolve([]),
      ]);
      const seen = new Set();
      const hits = [...r1, ...r2].filter(h => h.url && !seen.has(h.url) && seen.add(h.url)).slice(0, 10);

      // Satıcının adı GERÇEKTEN geçen sonuçları ayır (isim benzerliği / platform geneli karışmasın)
      const sellerKey = normKey(ent.seller);
      for (const h of hits) h.aboutSeller = sellerKey.length >= 4 && normKey(`${h.title} ${h.url} ${h.content}`).includes(sellerKey);
      const sellerHits = hits.filter(h => h.aboutSeller);
      const otherHits = hits.filter(h => !h.aboutSeller);

      // Satıcının mağaza / yorum sayfasının metni (gerçek müşteri yorumları)
      let pages = direct;
      if (pages.length === 0 && platformDomains) {
        // Kurduğumuz adres çalışmadıysa (Etsy adres yapısını değiştirdiyse) ya da Etsy dışıysa:
        // aramanın platformda bulduğu satıcı sayfasını oku
        const shopHit = sellerHits.find(h => platformDomains.some(d => h.url.includes(d)));
        if (shopHit) pages = await tavilyExtract(env, meter, [shopHit.url]);
      }
      // İlandaki satıcı linkinden geldiyse sayfa kesin o satıcınındır; değilse adın geçtiğini doğrula
      pages = pages.filter(p => p.text && (fromListing.length > 0 || sellerKey.length < 4 ||
        normKey(p.url + p.text.slice(0, 3000)).includes(sellerKey)));
      for (const p of [...pages].reverse()) {   // unshift ile 1. sayfa en önde kalsın
        if (!seen.has(p.url)) {
          seen.add(p.url);
          sellerHits.unshift({ title: p.title, url: p.url, content: "", aboutSeller: true });
        }
      }

      // 3) Karar (büyük model)
      const v = await judge(env, meter, app, ent, sellerHits, otherHits, evidenceText, lang, pages);

      const levels = normLevels(v.levels);
      let reasons = Array.isArray(v.reasons) ? v.reasons.slice(0, 6).map(String) : [];

      // Kural: bu satıcıya özel dış kaynak yoksa satıcı "riskli" olamaz,
      // dış kaynağa dayanan satıcı gerekçeleri de atılır.
      if (sellerHits.length === 0 && pages.length === 0) {
        reasons = reasons.filter(r => !/^\s*\[(SELLER_SOURCE|Satıcıya dair kaynak)\]/i.test(r));
        if (levels.satici.verdict === "riskli") {
          // Modelin notu dış kaynağa dayanıyor olabilir; kanıt olmadığı için notu da değiştir.
          levels.satici.verdict = "supheli";
          levels.satici.note = T.noSellerSource;
        }
      }

      // Kaynaklar: sadece gerçekten bulunan URL'ler; satıcıyla ilgili olanlar işaretli
      const byUrl = new Map(hits.map(h => [h.url, h]));
      let sources = (Array.isArray(v.sources) ? v.sources : [])
        .map(s => (typeof s === "string" ? s : s && s.url))
        .filter(u => byUrl.has(u))
        .map(u => ({ title: byUrl.get(u).title || u, url: u, aboutSeller: !!byUrl.get(u).aboutSeller }));
      if (sources.length === 0) {
        // Model kaynak seçmediyse bulunanları göster: önce satıcıyla ilgili olanlar, sonra genel
        sources = [...sellerHits, ...otherHits].slice(0, 6)
          .map(h => ({ title: h.title || h.url, url: h.url, aboutSeller: !!h.aboutSeller }));
      }

      // Genel karar: ürün ve satıcı katmanlarının en kötüsü (platform ayrı gösterilir)
      let verdict = worst([levels.urun.verdict, levels.satici.verdict]);
      if (verdict === "belirsiz" && VERDICTS.includes(v.verdict) && v.verdict !== "riskli") verdict = v.verdict;

      const out = result(verdict, ent, v.headline, v.summary, reasons, sources);
      out.levels = levels;
      out.meta = finishMeter(meter, started, lim, {
        sellerSources: sellerHits.length, otherSources: otherHits.length,
        linkUsed: !!link, listingRead: !!listing, sellerPageFromLink: fromListing.length > 0,
      });
      log(app, ent, out);
      return json(out);
    } catch (e) {
      const meta = finishMeter(meter, started, lim);
      console.log(JSON.stringify({ event: "check_error", app, error: String(e && e.message || e), meta }));
      return json({ error: String(e && e.message || e).slice(0, 300), meta }, 502);
    }
  },
};

function worst(list) {
  return list.reduce((a, b) => (SEVERITY[b] > SEVERITY[a] ? b : a), "belirsiz");
}

function normKey(s) {
  return String(s || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");
}

function normLevels(l) {
  const one = x => ({
    verdict: x && VERDICTS.includes(x.verdict) ? x.verdict : "belirsiz",
    note: String((x && x.note) || "").slice(0, 240),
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

async function extract(env, meter, app, text) {
  const out = await llm(env, meter, env.MODEL_EXTRACT || DEFAULT_EXTRACT_MODEL, [
    { role: "system", content: "You extract shopping product info from noisy OCR text of a phone screen. Reply with ONLY a JSON object." },
    { role: "user", content:
`Platform: ${app}
OCR text:
"""
${text}
"""
Return JSON: {"product": "short product name", "brand": "brand or empty", "seller": "shop/seller name exactly as written on screen, or empty"}.
Use empty strings when unknown. Do not invent.` },
  ], 200);
  return {
    product: String(out.product || "").slice(0, 120),
    brand: String(out.brand || "").slice(0, 60),
    seller: String(out.seller || "").slice(0, 80),
  };
}

// Desteklenen ilan linkleri (kısa linkler dahil) -> platform adı
const LINK_HOSTS = [
  [/(^|\.)etsy\.(com|me)$/, "Etsy"],
  [/(^|\.)(amazon\.[a-z.]+|amzn\.(to|eu)|a\.co)$/, "Amazon"],
  [/(^|\.)temu\.(com|to)$/, "Temu"],
  [/(^|\.)aliexpress\.[a-z.]+$/, "AliExpress"],
  [/(^|\.)shein\.[a-z.]+$/, "SHEIN"],
  [/(^|\.)ebay\.[a-z.]+$/, "eBay"],
  [/(^|\.)(trendyol\.com|ty\.gl)$/, "Trendyol"],
];

function normLink(v) {
  if (!v) return null;
  try {
    const u = new URL(String(v).trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    const host = u.hostname.toLowerCase();
    const hit = LINK_HOSTS.find(([re]) => re.test(host));
    if (!hit) return null;
    u.protocol = "https:";
    return { href: u.toString().slice(0, 600), host, app: hit[1] };
  } catch { return null; }
}

// İlan sayfasının ham içeriğinden satıcının profil / yorum sayfasını bul (kesin ID ile)
function sellerUrlsFromListing(app, host, raw) {
  const t = String(raw || "");
  const m = re => (t.match(re) || [])[1];
  if (app === "Amazon") {
    const id = m(/[?&;]seller=([A-Z0-9]{10,16})/);
    const h = /^(www\.)?amazon\./.test(host) ? host : "www.amazon.com";
    if (id) return [`https://${h.startsWith("www.") ? h : "www." + h}/sp?seller=${id}`];
  }
  if (app === "eBay") {
    const u = m(/ebay\.[a-z.]+\/usr\/([A-Za-z0-9._-]{3,64})/) || m(/feedback_profile\/([A-Za-z0-9._-]{3,64})/);
    if (u) return [`https://www.ebay.com/fdbk/feedback_profile/${encodeURIComponent(u.toLowerCase())}`];
  }
  if (app === "Etsy") {
    const shop = m(/etsy\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?shop\/([A-Za-z0-9]{3,30})/);
    if (shop) return shopReviewUrls("Etsy", shop);
  }
  if (app === "AliExpress") {
    const id = m(/aliexpress\.[a-z.]+\/store\/(\d{4,})/);
    if (id) return [`https://www.aliexpress.com/store/${id}`];
  }
  if (app === "Trendyol") {
    const p = m(/(trendyol\.com\/(?:sr\?mid=\d+|magaza\/[a-z0-9-]+-m-\d+))/i);
    if (p) return [`https://www.${p}`];
  }
  return [];
}

// Ekrandaki satıcı adından kurulabilen yorum sayfaları.
// Etsy: mağaza adı boşluksuz harf/rakam; eBay: kullanıcı adıyla feedback profili.
// Amazon, Temu, AliExpress, SHEIN, Trendyol satıcı sayfası ekranda görünmeyen bir ID ister;
// onlarda aramanın platformda bulduğu sayfa okunur.
function shopReviewUrls(app, seller) {
  const name = String(seller || "").trim();
  if (app === "Etsy" && /^[A-Za-z0-9]{3,30}$/.test(name)) {
    return [`https://www.etsy.com/shop/${name}/reviews`, `https://www.etsy.com/shop/${name}/reviews?page=2`];
  }
  if (app === "eBay" && /^[A-Za-z0-9._-]{3,64}$/.test(name)) {
    return [`https://www.ebay.com/fdbk/feedback_profile/${encodeURIComponent(name.toLowerCase())}`];
  }
  return [];
}

// Sayfa metninden yorumların olduğu kısmı al (menü/altbilgi gürültüsünü azaltmak için)
function reviewSlice(raw, max = 2500) {
  const t = String(raw || "").replace(/\s+/g, " ").trim();
  const i = t.search(/review|yorum|stars|out of 5/i);
  return t.slice(Math.max(0, i - 200), Math.max(0, i - 200) + max);
}

// İlan sayfası: ürün bilgisi başta olur, baştan al
function listingSlice(raw, max = 3500) {
  return String(raw || "").replace(/\s+/g, " ").trim().slice(0, max);
}

async function tavilyExtract(env, meter, urls, mode = "reviews") {
  try {
    const r = await fetch("https://api.tavily.com/extract", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${env.TAVILY_API_KEY}` },
      body: JSON.stringify({ urls, extract_depth: "basic" }),
    });
    meter.extractTried += urls.length;
    if (!r.ok) return [];
    const d = await r.json();
    const ok = (d.results || []).filter(x => x.raw_content);
    meter.extractOk += ok.length;
    return ok.map(x => ({
      url: x.url, title: x.title || x.url,
      text: mode === "listing" ? listingSlice(x.raw_content) : reviewSlice(x.raw_content),
      raw: String(x.raw_content).slice(0, 200000),
    }));
  } catch {
    return [];   // okunamazsa arama sonuçlarıyla devam
  }
}

function fmtHits(hits) {
  return hits.map((h, i) =>
    `[${i + 1}] ${h.title}\nURL: ${h.url}\n${String(h.content || "").slice(0, 450)}`).join("\n\n");
}

const MSG = {
  tr: {
    limit: max => `Günlük kontrol sınırı (${max}) doldu. Yarın (00:00 UTC) tekrar dene.`,
    noProductTitle: "Ekranda ürün bulunamadı",
    noProductText: "Ekrandan ürün veya satıcı bilgisi çıkarılamadı. Ürün sayfası açıkken tekrar dene.",
    noSellerSource: "Bu satıcının adının geçtiği bağımsız bir kaynak bulunamadı; değerlendirme yalnızca ekrandaki bilgilere dayanıyor.",
  },
  en: {
    limit: max => `Daily check limit (${max}) reached. Try again tomorrow (00:00 UTC).`,
    noProductTitle: "No product found on screen",
    noProductText: "Couldn't find product or seller details on the screen. Try again with the product page open.",
    noSellerSource: "No independent source naming this seller was found; the assessment relies only on what's on the screen.",
  },
};

async function judge(env, meter, app, ent, sellerHits, otherHits, screenText, lang, pages = []) {
  const L = lang === "tr" ? "Türkçe" : "İngilizce (English)";
  return llm(env, meter, env.MODEL_JUDGE || DEFAULT_JUDGE_MODEL, [
    { role: "system", content: "Sen tüketiciyi sahte ürün ve dolandırıcılığa karşı uyaran, temkinli ve dürüst bir asistansın. Sadece verilen kanıtlara dayanırsın, asla bilgi uydurmazsın. Cevabın SADECE JSON olur." },
    { role: "user", content:
`Platform: ${app}
Ürün: ${ent.product}
Marka: ${ent.brand}
Satıcı: ${ent.seller}

A) EKRAN METNİ — kullanıcının baktığı ilanın kendisi (OCR, hatalı olabilir). Bu ilana ve satıcıya ait DOĞRUDAN kanıttır:
"""
${String(screenText).slice(0, 2500)}
"""

B) SATICININ ADI GEÇEN DIŞ KAYNAKLAR (bu satıcıyla ilgili olabilir):
${sellerHits.length ? fmtHits(sellerHits) : "(yok — bu satıcının adının geçtiği hiçbir dış kaynak bulunamadı)"}

D) SATICININ PLATFORMDAKİ MAĞAZA / YORUM SAYFASI (gerçek müşteri yorumları, en yeniler; en güçlü kanıt):
${pages.length ? pages.map(p => `URL: ${p.url}\n${p.text}`).join("\n\n---\n\n") : "(okunamadı)"}

C) DİĞER DIŞ KAYNAKLAR (satıcının adı GEÇMİYOR — platform geneli, benzer ürünler veya başka satıcılar):
${otherHits.length ? fmtHits(otherHits) : "(yok)"}

Kurallar:
- Satıcı hakkındaki dış kanıt SADECE B ve D'den gelebilir. D'deki yorumlarda sahte ürün, gelmeyen sipariş, fotoğraftan farklı ürün şikayetleri var mı, oranı ne, genel puan kaç — bunlara bak. C'deki hiçbir şey bu satıcı için kanıt değildir.
- B ve D boşsa "satıcı hakkında şikayet var" GİBİ BİR CÜMLE KURMA.
- Piyasa değeri, fiyat, puan veya sayı UYDURMA. Sadece ekranda veya kaynakta açıkça yazanı kullan. OCR'daki sayılar bozuk olabilir; emin değilsen kullanma.
- Düşük fiyat tek başına "riskli" sebebi değildir; en fazla "supheli".
- "riskli" demek için somut kanıt gerekir (ör. ekrandaki yorumlarda sahte/gelmedi şikayeti, çok düşük puan, B'de dolandırıcılık şikayeti).
- OLUMSUZ YORUMLAR BİRİNCİ ÖNCELİKTİR. Yıldız puanı, yorum sayısı ve olumlu yorumlar ZAYIF sinyaldir: satıcılar bunları
  kolayca şişirebilir (kendi adamlarına yorum yazdırma, sahte yorum). Somut olumsuz deneyimleri taklit etmek zordur.
  * Bu satıcı için sahtelik/taklit ("fake", "not real", "sahte", "Betrug"), ürün gelmedi, para iadesi yapılmadı,
    satıcı cevap vermiyor, fotoğraftan çok farklı gibi CİDDİ şikayetler varsa: yüksek puan ve çok sayıda yorum olsa bile
    satıcı ve ürün için en az "supheli" de. Birden fazla bağımsız ciddi şikayet veya açık dolandırıcılık → "riskli".
  * Hafif şikayetler (renk biraz farklı, kargo gecikti, ambalaj) tek başına sonucu düşürmez; gerekçede belirt.
  * Olumsuz yorumları gerekçelerde kısa alıntı veya özetle göster (kim / ne zaman bilgisiyle, varsa).
  * "guvenilir" demek için: olumsuz yorumlara bakılabilmiş olmalı (B veya D'de satıcının yorumları var) ve ciddi şikayet bulunmamalı.
    Sadece yüksek puana bakarak "guvenilir" DEME; satıcının yorumlarına ulaşılamadıysa en fazla "belirsiz".
- Ekrandaki diğer sinyaller destekleyicidir: yeni mağaza, çok az satış, markalı ürünün piyasanın çok altında fiyatı → şüphe artırır.
- B'de veya D'de platformun kendi mağaza/yorum sayfası (ör. etsy.com/shop/.../reviews) varsa bunlar bu satıcının GERÇEK müşteri yorumlarıdır; en güçlü kanıt budur.
- "belirsiz"i sadece ne ekranda ne kaynaklarda anlamlı bir sinyal yoksa kullan.
- headline, summary, note ve reasons alanlarını ${L} yaz. verdict değerleri ve etiketler aşağıdaki gibi kalır.

Her katmanı AYRI değerlendir:
- urun: bu ürün sahte/replika/fotoğraftan farklı olabilir mi?
- satici: bu satıcı/mağaza güvenilir mi?
- platform: SADECE platformun kendisi sahte/dolandırıcı bir site ise "riskli". Etsy, Amazon, Temu gibi bilinen platformlar için "belirsiz" bırak.

JSON:
{"levels":{"urun":{"verdict":"guvenilir|supheli|riskli|belirsiz","note":"kısa (${L})"},"satici":{"verdict":"...","note":"..."},"platform":{"verdict":"...","note":"..."}},"verdict":"guvenilir|supheli|riskli|belirsiz","headline":"en fazla 80 karakter (${L})","summary":"2-3 cümle özet (${L})","reasons":["kısa gerekçeler (${L}); her birinin başına etiket: [SCREEN] ekrandan, [SELLER_SOURCE] B veya D'deki kaynaktan, [GENERAL] genel bilgi"],"sources":["B veya C'den gerçekten kullandığın URL'ler"]}` },
  ], 800);
}

async function llm(env, meter, model, messages, maxTokens) {
  const r = await env.AI.run(model, { messages, max_tokens: maxTokens, temperature: 0.1 });
  const s = typeof r === "string" ? r : (r && (r.response ?? r.result?.response));
  meter.addAi(model, r && r.usage, messages, s);
  if (s && typeof s === "object") return s;          // bazı modeller doğrudan obje döner
  return parseJson(String(s || ""));
}

function parseJson(s) {
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return {};
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return {}; }
}

async function tavily(env, meter, query, domains) {
  const body = { query: query.slice(0, 380), search_depth: "basic", max_results: 6 };
  if (domains) body.include_domains = domains;
  const r = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.TAVILY_API_KEY}` },
    body: JSON.stringify(body),
  });
  meter.tavilyQueries++;
  if (!r.ok) throw new Error(`Tavily ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const d = await r.json();
  const res = (d.results || []).map(x => ({ title: x.title, url: x.url, content: x.content }));
  meter.tavilyResults += res.length;
  return res;
}

// --- Ölçüm: neuron ve Tavily kullanımı ---
function newMeter() {
  return {
    neurons: 0, inTokens: 0, outTokens: 0, aiCalls: 0, estimated: false,
    tavilyQueries: 0, tavilyResults: 0, extractTried: 0, extractOk: 0, models: [],
    addAi(model, usage, messages, output) {
      let tin = usage && Number(usage.prompt_tokens);
      let tout = usage && Number(usage.completion_tokens);
      if (!Number.isFinite(tin) || !Number.isFinite(tout)) {
        // usage dönmezse kaba tahmin: ~4 karakter = 1 token
        tin = Math.ceil(messages.map(m => m.content).join("").length / 4);
        tout = Math.ceil(String(typeof output === "string" ? output : JSON.stringify(output || "")).length / 4);
        this.estimated = true;
      }
      const [ri, ro] = NEURON_RATES[model] || [30000, 200000];
      this.neurons += (tin * ri + tout * ro) / 1e6;
      this.inTokens += tin; this.outTokens += tout; this.aiCalls++;
      if (!this.models.includes(model)) this.models.push(model);
    },
  };
}

function finishMeter(m, started, lim, extra = {}) {
  return {
    neurons: Math.round(m.neurons * 10) / 10,
    neuronsEstimated: m.estimated,
    inTokens: m.inTokens, outTokens: m.outTokens, aiCalls: m.aiCalls,
    models: m.models,
    tavilyQueries: m.tavilyQueries, tavilyResults: m.tavilyResults,
    pagesRead: m.extractOk,
    // Tavily: basic arama 1 kredi; her 5 başarılı sayfa çıkarımı 1 kredi
    tavilyCredits: Math.round((m.tavilyQueries + m.extractOk / 5) * 10) / 10,
    checksToday: lim.used, dailyLimit: lim.max,
    ms: Date.now() - started,
    ...extra,
  };
}

function log(app, ent, out) {
  console.log(JSON.stringify({
    event: "check", app, product: ent.product, seller: ent.seller,
    verdict: out.verdict, levels: out.levels, sources: (out.sources || []).length, meta: out.meta,
  }));
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status, headers: { "content-type": "application/json; charset=utf-8" },
  });
}

async function takeQuota(env) {
  const max = Number(env.DAILY_LIMIT || 13);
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

// ---- GEÇİCİ: görsel model testi ----
async function probeVision(env, body) {
  const prompt = 'Is this image AI-generated (synthetic, e.g. Midjourney/Stable Diffusion/DALL-E) or a real camera photograph? ' +
    'Look for AI artifacts: impossible details, melted text, too-perfect lighting, inconsistent shadows, unnatural textures. ' +
    'Reply ONLY JSON: {"ai": true|false, "confidence": 0-100, "reason": "short"}';
  const out = [];
  for (const img of body.images || []) {
    const r = await fetch(img.url, { headers: { "user-agent": "RealifyProbe/0.1 (test)" } });
    if (!r.ok) { out.push({ url: img.url, label: img.label, error: `fetch ${r.status}` }); continue; }
    const buf = new Uint8Array(await r.arrayBuffer());
    let bin = ""; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    const dataUri = `data:${r.headers.get("content-type") || "image/jpeg"};base64,${btoa(bin)}`;
    for (const model of body.models || []) {
      const t0 = Date.now();
      try {
        const res = await env.AI.run(model, {
          messages: [{ role: "user", content: [{ type: "text", text: prompt }, { type: "image_url", image_url: { url: dataUri } }] }],
          max_tokens: 150, temperature: 0,
        });
        const text = typeof res === "string" ? res : (res.response ?? JSON.stringify(res));
        out.push({ label: img.label, model, ms: Date.now() - t0, usage: res.usage || null, answer: String(typeof text === "string" ? text : JSON.stringify(text)).slice(0, 220) });
      } catch (e) {
        out.push({ label: img.label, model, error: String(e.message || e).slice(0, 220) });
      }
    }
  }
  return { results: out };
}

// ---- GEÇİCİ: iki ürün fotoğrafı aynı ürün mü? ----
async function toDataUri(u) {
  const r = await fetch(u, { headers: { "user-agent": "Mozilla/5.0 RealifyProbe" } });
  if (!r.ok) throw new Error(`fetch ${r.status} ${u.slice(0, 80)}`);
  const buf = new Uint8Array(await r.arrayBuffer());
  let bin = ""; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return `data:${r.headers.get("content-type") || "image/jpeg"};base64,${btoa(bin)}`;
}
async function probeCompare(env, body) {
  const prompt = "Image 1 and Image 2 are product photos from two different shops. Is it the SAME physical product " +
    "(same model/design, possibly different photo, angle, background or watermark) or a DIFFERENT product? " +
    "Ignore shop branding and text overlays. Reply ONLY JSON: {\"same\": true|false, \"confidence\": 0-100, \"reason\": \"short\"}";
  const out = [];
  // Her görseli tek cümleyle tarif et (seçilen görsel gerçekten ürün mü, kontrol için)
  for (const d of body.describe || []) {
    try {
      const uri = await toDataUri(d.url);
      const res = await env.AI.run("@cf/meta/llama-4-scout-17b-16e-instruct", { messages: [{ role: "user", content: [
        { type: "text", text: "Describe the main product in this image in one short sentence." },
        { type: "image_url", image_url: { url: uri } }] }], max_tokens: 60, temperature: 0 });
      out.push({ label: "DESCRIBE " + d.label, answer: String(typeof res.response === "string" ? res.response : JSON.stringify(res.response)).slice(0, 200) });
    } catch (e) { out.push({ label: "DESCRIBE " + d.label, error: e.message }); }
  }
  for (const p of body.pairs || []) {
    let a, b;
    try { a = await toDataUri(p.a); b = await toDataUri(p.b); } catch (e) { out.push({ label: p.label, error: e.message }); continue; }
    for (const model of body.models || []) {
      try {
        const res = await env.AI.run(model, { messages: [{ role: "user", content: [
          { type: "text", text: prompt },
          { type: "text", text: "Image 1:" }, { type: "image_url", image_url: { url: a } },
          { type: "text", text: "Image 2:" }, { type: "image_url", image_url: { url: b } },
        ] }], max_tokens: 150, temperature: 0 });
        const ans = typeof res.response === "string" ? res.response : JSON.stringify(res.response ?? res);
        out.push({ label: p.label, model, neurons: res.usage?.neurons, answer: ans.slice(0, 220) });
      } catch (e) { out.push({ label: p.label, model, error: String(e.message || e).slice(0, 220) }); }
    }
  }
  return { results: out };
}

// GEÇİCİ TEST: linkten ilan görseli (og:image) Worker'dan alınabiliyor mu, ve o görsel gerçekten ürün mü
async function probeOg(env, body) {
  const UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
  const out = [];
  for (const u of body.urls || []) {
    const row = { url: u.slice(0, 120) };
    try {
      const r = await fetch(u, { headers: { "user-agent": UA, "accept": "text/html", "accept-language": "en-US,en;q=0.9" }, redirect: "follow" });
      row.status = r.status;
      const html = (await r.text()).slice(0, 600000);
      row.bytes = html.length;
      const meta = (prop) => { const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']+)`, "i")) || html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']${prop}["']`, "i")); return m ? m[1].replace(/&amp;/g, "&") : null; };
      row.ogTitle = (meta("og:title") || (html.match(/<title>([^<]*)/i) || [])[1] || "").slice(0, 100);
      row.ogImage = meta("og:image") || (html.match(/data-old-hires=["'](https:[^"']+)/) || html.match(/"hiRes":"(https:[^"]+)"/) || [])[1] || null;
      if (row.ogImage) {
        const uri = await toDataUri(row.ogImage);
        const res = await env.AI.run("@cf/meta/llama-4-scout-17b-16e-instruct", { messages: [{ role: "user", content: [
          { type: "text", text: "Describe the main product in this image in one short sentence." },
          { type: "image_url", image_url: { url: uri } }] }], max_tokens: 60, temperature: 0 });
        row.imageIs = String(typeof res.response === "string" ? res.response : JSON.stringify(res.response)).slice(0, 160);
      }
    } catch (e) { row.error = e.message; }
    out.push(row);
  }
  return out;
}
