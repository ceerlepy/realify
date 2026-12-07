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
  "@cf/meta/llama-4-scout-17b-16e-instruct": [24545, 77273],
  "@cf/mistralai/mistral-small-3.1-24b-instruct": [31876, 50488],
};
const DEFAULT_EXTRACT_MODEL = "@cf/meta/llama-3.1-8b-instruct-fp8-fast";
const DEFAULT_JUDGE_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

const VERDICTS = ["guvenilir", "supheli", "riskli", "belirsiz"];
const SEVERITY = { belirsiz: 0, guvenilir: 1, supheli: 2, riskli: 3 };

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === "GET" && url.pathname === "/health") return json({ ok: true });
    if (req.method !== "POST" || url.pathname !== "/check") return json({ error: "not found" }, 404);

    const auth = req.headers.get("authorization") || "";
    if (!env.APP_TOKEN || auth !== `Bearer ${env.APP_TOKEN}`) return json({ error: "unauthorized" }, 401);

    let body;
    try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }
    const link = normLink(body.link);          // ilanın / sitenin linki (paylaş / pano / yapıştır); yoksa null
    const app = (link && link.app) || String(body.app || "Web").slice(0, 40);
    // Ekran görüntüsü (uygulama küçültüp gönderir): dropshipping görsel eşleştirmesi ve yapay zekâ görsel sinyali için
    let image = typeof body.image === "string" && /^data:image\/(jpeg|png|webp);base64,/.test(body.image) && body.image.length < 700000 ? body.image : null;
    let imageName = "";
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
      // Sitenin alan adı: link platform dışıysa linkten, tarayıcı / sosyal medyada ekrandan (adres çubuğu, reklam metni)
      const domain = await siteDomain(env, link, text, app);
      const site = domain && !isBigSite(domain) ? domain : null;
      const siteP = site ? siteCheck(env, ctx, meter, site, lang) : Promise.resolve(null);
      if (link) {
        const [lp, page] = await Promise.all([
          tavilyExtract(env, meter, [link.href], "listing"),
          // Bağımsız mağazada ilan görselini (og:image) sayfadan al; büyük platformlar Worker'ı engelliyor (test edildi)
          !image && site ? fetchOg(link.href) : Promise.resolve(null),
        ]);
        if (lp[0]) listing = lp[0];
        if (page && page.image) {
          imageName = page.image.split("?")[0].split("/").pop();
          image = await toDataUri(page.image).catch(() => null);
        }
      }
      const evidenceText = [
        text,
        listing ? `İLAN SAYFASI (${link.href}):\n${listing.text}` : (link ? `İLAN LİNKİ: ${link.href}` : ""),
      ].filter(Boolean).join("\n\n");

      // 1) Ekran / ilan metninden ürün / satıcı çıkar (küçük model)
      const ent = await extract(env, meter, app, evidenceText);
      if (site && !ent.seller) ent.seller = site;   // bağımsız mağazada satıcı sitenin kendisidir
      const needLink = WEB_APPS.includes(app) && !site;
      if (!ent.product && !ent.seller) {
        const out = result("belirsiz", ent, T.noProductTitle, needLink ? T.needLinkText : T.noProductText, [], []);
        out.meta = finishMeter(meter, started, lim, { needLink });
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
      // Dropshipping (aynı ürün AliExpress'te) ve yapay zekâ görsel sinyali aramalarla paralel çalışır
      const onCheapSource = app === "AliExpress" || app === "Temu";
      const dropP = image && ent.product && !onCheapSource ? dropship(env, meter, ent, image).catch(e => ({ error: e.message })) : Promise.resolve(null);
      const aiP = image ? aiImageSignal(env, meter, image, imageName).catch(() => null) : Promise.resolve(null);
      const [r1, r2, direct] = await Promise.all([
        tavily(env, meter, qShop, platformDomains),
        tavily(env, meter, qRep, repDomains),
        directUrls.length ? tavilyExtract(env, meter, directUrls) : Promise.resolve([]),
      ]);
      const seen = new Set();
      const hits = [...r1, ...r2].filter(h => h.url && !seen.has(h.url) && seen.add(h.url)).slice(0, 10);

      // Satıcının adı GERÇEKTEN geçen sonuçları ayır (isim benzerliği / platform geneli karışmasın)
      const sellerKey = normKey(ent.seller);
      for (const h of hits) {
        const all = normKey(`${h.title} ${h.url} ${h.content}`);
        h.aboutSeller = sellerKey.length >= 4 && all.includes(sellerKey);
        // Platform dışı sayfada aynı ad başka bir şey olabilir (ör. oyundaki eşya adı): platform adı da geçmeli
        if (h.aboutSeller && platformDomains && !platformDomains.some(d => h.url.includes(d))) {
          h.aboutSeller = all.includes(normKey(app));
        }
      }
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
      const [siteRes, drop, aiSig] = await Promise.all([siteP, dropP, aiP]);
      const extraEvidence = [
        siteRes ? `SİTE (${site}): ${siteRes.note}` : "",
        drop && drop.match ? `DROPSHIPPING: ekrandaki ürünün görseli AliExpress'teki bir ilanla iki ayrı görsel modelce AYNI ürün olarak eşleşti.${drop.priceText ? " AliExpress arama sonuçlarında en düşük fiyat: " + drop.priceText + " (farklı varyantlar olabilir)." : ""}` : "",
      ].filter(Boolean).join("\n");
      const v = await judge(env, meter, app, ent, sellerHits, otherHits, evidenceText, lang, pages, extraEvidence);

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
      const checks = {};
      if (siteRes) {
        checks.site = siteRes;
        // Eski, popüler, iyi puanlı sitede satıcıyı "şüpheli" yapmak için ciddi şikayet metni şart (model bazen genel yorumlardan şüphe üretiyor)
        const serious = /scam|fraud|never (arrived|received|came)|no refund|refused (a )?refund|counterfeit|fake|stolen|dolandır|sahte|gelmedi|iade (yapılmadı|etmedi)/i;
        const sellerText = [...sellerHits.map(h => h.content), ...pages.map(p => p.text)].join(" ");
        if (siteRes.verdict === "guvenilir" && levels.satici.verdict === "supheli" && !serious.test(sellerText)) {
          levels.satici = { verdict: "belirsiz", note: T.noSerious };
        }
        levels.site = { verdict: siteRes.verdict, note: siteRes.note };
        delete levels.platform;   // bağımsız sitede "platform" sitenin kendisi; ayrı katman gereksiz
      }
      if (drop && !drop.error) {
        checks.origin = drop;
        levels.kaynak = drop.match
          ? { verdict: "supheli", note: T.dropMatch(drop.priceText, ent.price) }
          : { verdict: "belirsiz", note: T.dropNone };
      }
      if (aiSig) {
        checks.images = aiSig;
        levels.gorsel = { verdict: aiSig.flag ? "supheli" : "belirsiz", note: aiSig.flag ? (aiSig.byName ? T.aiName : T.aiModel) : T.aiNone };
      }
      // Yapay zekâ görsel sinyali yardımcıdır: genel kararı tek başına değiştirmez
      let verdict = worst([levels.urun.verdict, levels.satici.verdict, levels.site && levels.site.verdict, levels.kaynak && levels.kaynak.verdict].filter(Boolean));
      if (verdict === "belirsiz" && VERDICTS.includes(v.verdict) && v.verdict !== "riskli") verdict = v.verdict;

      const out = result(verdict, ent, v.headline, v.summary, reasons, sources);
      out.levels = levels;
      out.checks = checks;
      out.domain = site || "";
      out.price = ent.price || "";
      out.meta = finishMeter(meter, started, lim, {
        sellerSources: sellerHits.length, otherSources: otherHits.length,
        linkUsed: !!link, listingRead: !!listing, sellerPageFromLink: fromListing.length > 0,
        needLink: needLink || (!link && !WEB_APPS.includes(app) && !ent.seller),
        imageSent: !!image, siteCached: !!(siteRes && siteRes.cached),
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

function clean(v) {
  const s = String(v ?? "").trim();
  return /^(empty|none|null|n\/a|unknown|-|bilinmiyor|yok)$/i.test(s) ? "" : s;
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
Return JSON: {"product": "short product name", "brand": "brand or empty", "seller": "shop/seller name exactly as written on screen, or empty", "price": "the product's price exactly as written with currency, or empty"}.
Use empty strings when unknown. Do not invent.` },
  ], 200);
  return {
    product: clean(out.product).slice(0, 120),
    brand: clean(out.brand).slice(0, 60),
    seller: clean(out.seller).slice(0, 80),
    price: clean(out.price).slice(0, 30),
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
    u.protocol = "https:";
    return { href: u.toString().slice(0, 600), host, app: hit ? hit[1] : null };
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
    // Test: çok yorumlu mağazada 1. ve 2. sayfa okunuyor; az yorumlu mağazada 2. sayfa yok (hata = ücretsiz)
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

async function tavilyExtract(env, meter, urls, mode = "reviews", depth = "basic") {
  try {
    const r = await fetch("https://api.tavily.com/extract", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${env.TAVILY_API_KEY}` },
      body: JSON.stringify({ urls, extract_depth: depth }),
    });
    meter.extractTried += urls.length;
    meter.extractLog = (meter.extractLog || []).concat(`${depth}:${r.status}`);
    if (!r.ok) {
      console.log(JSON.stringify({ event: "extract_http", status: r.status, body: (await r.text()).slice(0, 300), urls }));
      return [];
    }
    const d = await r.json();
    const ok = (d.results || []).filter(x => x.raw_content);
    meter.extractLog.push(`ok${ok.length}/fail${(d.failed_results || []).length}`);
    if (!ok.length) console.log(JSON.stringify({ event: "extract_empty", failed: d.failed_results, urls }));
    // Okunamadıysa (site o an engelledi) bir kez "advanced" ile dene; başarısız extract ücretlendirilmiyor
    if (!ok.length && depth === "basic" && mode === "reviews") return tavilyExtract(env, meter, urls, mode, "advanced");
    meter.extractOk += ok.length;
    return ok.map(x => ({
      url: x.url, title: x.title || x.url,
      text: mode === "listing" ? listingSlice(x.raw_content) : reviewSlice(x.raw_content),
      raw: String(x.raw_content).slice(0, 200000),
    }));
  } catch (e) {
    meter.extractLog = (meter.extractLog || []).concat(`err:${e.message}`.slice(0, 60));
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
    noSerious: "Bu satıcı hakkında ciddi bir şikayet (dolandırıcılık, gelmeyen sipariş, sahte ürün) bulunmadı.",
    needLinkText: "Ekranda sitenin adresi görünmüyor. Reklamdaki siteyi açıp 🕸️ Web'e bas ya da ⋯ → Paylaş → Realify ile linki gönder.",
    dropMatch: (p, mine) => `Aynı ürün AliExpress'te satılıyor (iki görsel model aynı ürün dedi).${p ? " AliExpress'te fiyatlar " + p.replace("+", "") + "'den başlıyor." : ""}${mine ? " Buradaki fiyat: " + mine + "." : ""} Dropshipping olabilir.`,
    dropNone: "AliExpress'te aynı ürün bulunamadı (benzerler aynı sayılmadı).",
    aiName: "Görselin dosya adı bir yapay zekâ aracını işaret ediyor (ör. ChatGPT). Fotoğraf gerçek ürün olmayabilir.",
    aiModel: "Ürün görselinde yapay zekâ izleri olabilir. Bu yardımcı bir sinyal, kesin değil.",
    aiNone: "Belirgin yapay zekâ izi görülmedi. Bu, görselin gerçek olduğu anlamına gelmez.",
    site: { age: d => `Alan adı ${d} önce alınmış`, ageUnknown: "Alan adının yaşı öğrenilemedi",
      ranked: b => `Cloudflare Radar'da ilk ${b} site arasında`, unranked: "Cloudflare Radar'da ilk 200 bin site arasında değil",
      tp: (sc, n) => `Trustpilot: ${sc}/5${n ? " (" + n + " yorum)" : ""}`, tpNone: "Trustpilot'ta bu alan adının sayfası yok",
      scanBad: "Cloudflare URL Scanner zararlı buldu", days: n => n < 60 ? `${n} gün` : n < 730 ? `${Math.round(n / 30)} ay` : `${Math.round(n / 365)} yıl` },
  },
  en: {
    limit: max => `Daily check limit (${max}) reached. Try again tomorrow (00:00 UTC).`,
    noProductTitle: "No product found on screen",
    noProductText: "Couldn't find product or seller details on the screen. Try again with the product page open.",
    noSellerSource: "No independent source naming this seller was found; the assessment relies only on what's on the screen.",
    noSerious: "No serious complaints (scam, undelivered orders, counterfeit) were found about this seller.",
    needLinkText: "The site's address isn't visible. Open the advertised site and tap 🕸️ Web, or send the link with ⋯ → Share → Realify.",
    dropMatch: (p, mine) => `The same product is sold on AliExpress (two image models agreed it's the same item).${p ? " AliExpress prices from " + p.replace("+", "") + "." : ""}${mine ? " Price here: " + mine + "." : ""} Possibly dropshipped.`,
    dropNone: "The same product wasn't found on AliExpress (similar items weren't counted as the same).",
    aiName: "The image's file name points to an AI tool (e.g. ChatGPT). The photo may not show a real product.",
    aiModel: "The product image may show signs of AI generation. This is a helper signal, not proof.",
    aiNone: "No obvious signs of AI generation. That doesn't prove the image is real.",
    site: { age: d => `Domain registered ${d} ago`, ageUnknown: "Couldn't get the domain's age",
      ranked: b => `In Cloudflare Radar's top ${b} sites`, unranked: "Not in Cloudflare Radar's top 200k sites",
      tp: (sc, n) => `Trustpilot: ${sc}/5${n ? " (" + n + " reviews)" : ""}`, tpNone: "No Trustpilot page for this domain",
      scanBad: "Cloudflare URL Scanner flagged it as malicious", days: n => n < 60 ? `${n} days` : n < 730 ? `${Math.round(n / 30)} months` : `${Math.round(n / 365)} years` },
  },
};

async function judge(env, meter, app, ent, sellerHits, otherHits, screenText, lang, pages = [], extra = "") {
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

E) OTOMATİK KONTROLLER (alan adı kaydı, Cloudflare Radar, Trustpilot, görsel eşleştirme — ölçülmüş gerçek veriler):
${extra || "(yok)"}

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
- MALZEME / SAHTELİK ŞİKAYETİ GÜÇLÜ SİNYALDİR: "eğildi / bükülüyor", "karardı", "yeşil iz bıraktı", "gümüş değil", "taş düştü", "kaplama soyuldu", "resimdeki gibi değil" gibi ürünün ilan edilen malzeme veya kaliteye uymadığını söyleyen yorum, özellikle yorum sayısı azsa (ör. 2 yorumdan biri), ürünü ve satıcıyı en az "supheli" yapar. Notta yorumu kısaca aktar ve yorum sayısını söyle.
- ÇOK AZ YORUM (<10) yeni / geçmişi olmayan mağaza demektir; pahalı üründe bunu notta belirt.
- BİLGİ YETERSİZLİĞİ "supheli" DEĞİLDİR. "Yeterli bilgi yok" diyorsan o katman "belirsiz" olur. "supheli" için somut bir olumsuz sinyal yaz (hangi şikayet, hangi ekran bilgisi, hangi site verisi).
- E'de site "guvenilir" ise (eski alan adı, Radar'da popüler, iyi Trustpilot) sıradan / karışık yorumlar o site veya satıcı için "supheli" sebebi değildir; ancak çok sayıda ciddi şikayet (gelmeyen sipariş, iade yok, dolandırıcılık) "supheli" yapar.
- headline, summary, note ve reasons alanlarını ${L} yaz. verdict değerleri ve etiketler aşağıdaki gibi kalır.

Her katmanı AYRI değerlendir:
- urun: bu ürün sahte/replika/fotoğraftan farklı olabilir mi?
- satici: bu satıcı/mağaza güvenilir mi?
- E'deki site verileri sitenin kendisi için güçlü kanıttır (çok yeni alan adı + hiç bilinmeyen site = yüksek risk). Dropshipping eşleşmesi varsa ürünün asıl kaynağını ve fiyat farkını özette belirt; dropshipping tek başına dolandırıcılık değildir.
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
        tin = Math.ceil(messages.map(m => typeof m.content === "string" ? m.content : "").join("").length / 4) + 1000;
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
    visionCalls: m.visionCalls || 0,
    extractLog: (m.extractLog || []).join(" "),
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
    const u = new URL(req.url);
    if (u.pathname === "/cache/get") {
      const v = await this.state.storage.get("c:" + u.searchParams.get("k"));
      return Response.json(v && v.exp > Date.now() ? v.val : null);
    }
    if (u.pathname === "/cache/put") {
      const ttl = Number(u.searchParams.get("ttl") || 86400);
      await this.state.storage.put("c:" + u.searchParams.get("k"), { exp: Date.now() + ttl * 1000, val: await req.json() });
      return Response.json({ ok: true });
    }
    const max = Number(new URL(req.url).searchParams.get("max") || 40);
    const day = new Date().toISOString().slice(0, 10);
    const key = "count:" + day;
    const n = (await this.state.storage.get(key)) || 0;
    if (n >= max) return Response.json({ ok: false, used: n, max });
    await this.state.storage.put(key, n + 1);
    return Response.json({ ok: true, used: n + 1, max });
  }
}


// ================= Site / dropshipping / görsel kontrolleri =================

// Tarayıcı ve sosyal medya: burada satıcı bir web sitesidir, alan adı ekrandan veya linkten okunur
const WEB_APPS = ["Chrome", "Samsung Internet", "Firefox", "Instagram", "TikTok", "Facebook", "Web"];

// Büyük platformlar ve genel siteler: alan adı katmanı gizlenir (yaşı/popülerliği anlamsız)
const BIG = ["etsy", "amazon", "temu", "aliexpress", "shein", "ebay", "trendyol", "walmart", "hepsiburada", "n11",
  "google", "instagram", "facebook", "fb", "tiktok", "youtube", "apple", "linktr", "bit", "wa", "whatsapp", "twitter",
  "x", "threads", "pinterest", "reddit", "wikipedia", "microsoft", "shopify", "myshopify", "paypal", "klarna", "gstatic",
  "cdninstagram", "fbcdn", "ty", "amzn", "a", "zara", "hm", "nike", "adidas", "asos", "argos", "tesco", "boots", "ikea"];

function regDomain(host) {
  const p = String(host || "").toLowerCase().replace(/^www\./, "").split(".").filter(Boolean);
  if (p.length < 2) return null;
  const two = p.slice(-2).join(".");
  return /^(co|com|org|net|gov|ac|ltd|plc)\.[a-z]{2}$/.test(two) && p.length >= 3 ? p.slice(-3).join(".") : two;
}
function isBigSite(d) {
  const p = d.split(".");
  const name = /^(co|com|org|net)$/.test(p[p.length - 2]) && p.length >= 3 ? p[p.length - 3] : p[p.length - 2];
  return BIG.includes(name);
}

async function rdapBoot(env) {
  if (globalThis.__boot) return globalThis.__boot;
  let b = await cacheGet(env, "rdapboot");
  if (!b) {
    const j = await (await fetch("https://data.iana.org/rdap/dns.json")).json();
    b = {}; for (const [tlds, urls] of j.services || []) for (const t of tlds) b[t] = urls[0];
    await cachePut(env, "rdapboot", b, 7 * 86400);
  }
  return (globalThis.__boot = b);
}

// Link platform dışıysa linkin alan adı; tarayıcı / sosyal medyada ekrandaki ilk gerçek alan adı
async function siteDomain(env, link, text, app) {
  if (link && !link.app) return regDomain(link.host);
  if (!WEB_APPS.includes(app)) return null;
  const boot = await rdapBoot(env).catch(() => ({}));
  const re = /(?:^|[\s(@/])(?:https?:\/\/)?((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,12})(?=[\s/:?)#,]|$)/gim;
  for (const m of String(text).toLowerCase().matchAll(re)) {
    if (m[0].trim().startsWith("@")) continue;               // e-posta / kullanıcı adı
    const d = regDomain(m[1]);
    if (!d || isBigSite(d)) continue;
    if (!boot[d.split(".").pop()]) continue;                 // gerçek bir TLD değil (OCR gürültüsü)
    return d;
  }
  return null;
}

async function cacheGet(env, k) {
  try { return await (await env.LIMITER.get(env.LIMITER.idFromName("cache")).fetch(`https://c/cache/get?k=${encodeURIComponent(k)}`)).json(); }
  catch { return null; }
}
async function cachePut(env, k, v, ttl = 86400) {
  try { await env.LIMITER.get(env.LIMITER.idFromName("cache")).fetch(`https://c/cache/put?k=${encodeURIComponent(k)}&ttl=${ttl}`, { method: "POST", body: JSON.stringify(v) }); }
  catch {}
}

// Sahte site kontrolü. Sonuç 24 saat önbellekte: aynı siteyi başka kullanıcı sorarsa kredi / istek harcanmaz.
async function siteCheck(env, ctx, meter, d, lang) {
  let f = await cacheGet(env, "site:" + d);
  let cached = !!f;
  if (!f) {
    const [age, radar, tp] = await Promise.all([rdapAge(env, d), radarRank(env, d), trustpilot(env, meter, d)]);
    f = { domain: d, ...age, radar, trustpilot: tp };
    await cachePut(env, "site:" + d, f);
  }
  const scan = await urlScan(env, ctx, d);
  return { ...siteVerdict({ ...f, scan }, MSG[lang].site), cached };
}

async function rdapAge(env, d) {
  try {
    const boot = await rdapBoot(env);
    const base = boot[d.split(".").pop()];
    if (!base) return {};
    const r = await fetch(`${base.replace(/\/$/, "")}/domain/${d}`, { headers: { accept: "application/rdap+json" } });
    if (!r.ok) return {};
    const j = await r.json();
    const reg = (j.events || []).find(e => e.eventAction === "registration")?.eventDate;
    return reg ? { registered: reg.slice(0, 10), ageDays: Math.round((Date.now() - Date.parse(reg)) / 864e5) } : {};
  } catch { return {}; }
}

async function radarRank(env, d) {
  if (!env.CF_API_TOKEN) return null;
  try {
    const r = await fetch(`https://api.cloudflare.com/client/v4/radar/ranking/domain/${d}`, { headers: { authorization: `Bearer ${env.CF_API_TOKEN}` } });
    const j = await r.json();
    const x = j.result && j.result.details_0;
    if (!x) return { bucket: null };
    return { bucket: x.bucket != null ? String(x.bucket) : null, rank: x.rank ?? null };
  } catch { return null; }
}

// Trustpilot: sadece BİREBİR aynı alan adının sayfası (trustpilot.com/review/<alan adı>) kabul edilir
async function trustpilot(env, meter, d) {
  try {
    const hits = await tavily(env, meter, `${d} reviews`, ["trustpilot.com"]);
    const re = new RegExp(`trustpilot\\.com/review/(www\\.)?${d.replace(/\./g, "\\.")}(?:$|[/?#])`, "i");
    const h = hits.find(x => re.test(x.url));
    if (!h) return { found: false };
    const c = String(h.content || "") + " " + String(h.title || "");
    const sc = c.match(/TrustScore\s*(?:of\s*)?([1-5](?:\.\d)?)/i) || c.match(/([1-5](?:\.\d)?)\s*(?:out of 5|\/\s*5)/i) || c.match(/rated\s+\w+\s+with\s+([1-5](?:\.\d)?)/i);
    const n = c.match(/([\d.,]+)\s+(?:total\s+)?reviews/i);
    return { found: true, url: h.url, score: sc ? Number(sc[1]) : null, reviews: n ? n[1] : null, snippet: c.slice(0, 300) };
  } catch { return null; }
}

// Cloudflare URL Scanner (isteğe bağlı: URLSCAN_TOKEN secret'ı varsa). Var olan son taramaya bakar;
// yoksa arka planda yeni tarama başlatır, sonucu sonraki sorguda kullanılır. Free planda taramalar herkese açıktır.
async function urlScan(env, ctx, d) {
  if (!env.URLSCAN_TOKEN || !env.CF_ACCOUNT_ID) return null;
  const c = await cacheGet(env, "scan:" + d);
  if (c) return c;
  const base = `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/urlscanner/v2`;
  const H = { authorization: `Bearer ${env.URLSCAN_TOKEN}`, "content-type": "application/json" };
  try {
    const r = await fetch(`${base}/search?q=${encodeURIComponent(`page.domain:"${d}"`)}&size=1`, { headers: H });
    const j = await r.json().catch(() => ({}));
    const hit = (j.results || [])[0];
    if (hit) {
      const v = { scanned: true, malicious: !!(hit.verdicts && hit.verdicts.malicious), time: hit.task && hit.task.time };
      await cachePut(env, "scan:" + d, v);
      return v;
    }
    ctx.waitUntil(fetch(`${base}/scan`, { method: "POST", headers: H, body: JSON.stringify({ url: `https://${d}` }) }).catch(() => {}));
    return { scanned: false, submitted: true };
  } catch { return null; }
}

function siteVerdict(f, S) {
  const age = f.ageDays;
  const b = f.radar && f.radar.bucket;
  const ranked = b != null && !String(b).startsWith(">") && Number(b) <= 200000;
  const unranked = f.radar && !ranked;                 // Radar'a sorabildik ve listede yok
  const tp = f.trustpilot && f.trustpilot.found ? f.trustpilot : null;
  let verdict = "belirsiz";
  if (f.scan && f.scan.malicious) verdict = "riskli";
  else if (age != null && age < 90 && unranked) verdict = "riskli";
  else if ((age != null && age < 365 && unranked) || (tp && tp.score != null && tp.score < 2.5)) verdict = "supheli";
  else if ((ranked || (age != null && age >= 5 * 365)) && !(tp && tp.score != null && tp.score < 3)) verdict = "guvenilir";
  const parts = [
    age != null ? S.age(S.days(age)) + (f.registered ? ` (${f.registered})` : "") : S.ageUnknown,
    f.radar ? (ranked ? S.ranked(Number(b).toLocaleString("en")) : S.unranked) : "",
    tp ? (tp.score != null ? S.tp(tp.score, tp.reviews) : S.tp("?", tp.reviews)) : (f.trustpilot ? S.tpNone : ""),
    f.scan && f.scan.malicious ? S.scanBad : "",
  ].filter(Boolean);
  return { domain: f.domain, verdict, note: parts.join(". ") + ".", ageDays: age ?? null, registered: f.registered || null,
    radarBucket: b ?? null, trustpilot: tp ? { url: tp.url, score: tp.score, reviews: tp.reviews } : null, scan: f.scan || null };
}

// Bağımsız mağaza sayfasından ana görsel (og:image). Etsy/Amazon/eBay/Trendyol/AliExpress Worker'ı engelliyor (test edildi).
async function fetchOg(u) {
  try {
    const r = await fetch(u, { headers: { "user-agent": "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36", accept: "text/html" } });
    if (!r.ok) return null;
    const html = (await r.text()).slice(0, 400000);
    const m = html.match(/<meta[^>]+property=["']og:image(?::secure_url)?["'][^>]*content=["']([^"']+)/i) || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:image["']/i);
    if (!m) return null;
    let img = m[1].replace(/&amp;/g, "&");
    if (img.startsWith("//")) img = "https:" + img;
    if (img.startsWith("http://")) img = "https://" + img.slice(7);
    return { image: img };
  } catch { return null; }
}

async function toDataUri(u) {
  const r = await fetch(u, { headers: { "user-agent": "Mozilla/5.0 Realify" } });
  if (!r.ok) throw new Error(`image ${r.status}`);
  const buf = new Uint8Array(await r.arrayBuffer());
  if (buf.length > 3_000_000) throw new Error("image too large");
  let bin = ""; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return `data:${(r.headers.get("content-type") || "image/jpeg").split(";")[0]};base64,${btoa(bin)}`;
}

const VISION_A = "@cf/meta/llama-4-scout-17b-16e-instruct";
const VISION_B = "@cf/mistralai/mistral-small-3.1-24b-instruct";

async function vision(env, meter, model, content, maxTokens = 120) {
  const r = await env.AI.run(model, { messages: [{ role: "user", content }], max_tokens: maxTokens, temperature: 0 });
  const s = typeof r === "string" ? r : r && r.response;
  meter.visionCalls = (meter.visionCalls || 0) + 1;
  meter.addAi(model, r && r.usage, [], s);
  return typeof s === "object" && s ? s : parseJson(String(s || ""));
}

const SAME_PROMPT = "Image 1 is a phone screenshot of a shopping page; look ONLY at the main product photo in it. " +
  "Image 2 is a product photo from another shop. Is it the SAME physical product (same model/design; photo, angle, " +
  "background, watermark may differ) or a DIFFERENT product? Similar-looking products of a different model are DIFFERENT. " +
  "Reply ONLY JSON: {\"same\": true|false, \"confidence\": 0-100}";

async function isSame(env, meter, model, a, b) {
  const o = await vision(env, meter, model, [{ type: "text", text: SAME_PROMPT },
    { type: "text", text: "Image 1:" }, { type: "image_url", image_url: { url: a } },
    { type: "text", text: "Image 2:" }, { type: "image_url", image_url: { url: b } }], 60);
  return o.same === true && Number(o.confidence) >= 70;
}

// Dropshipping: ürün adıyla AliExpress'te ara; görsellerden biri İKİ modelce de "aynı ürün" denirse eşleşme var.
// (Test: tek model benzer ama farklı modelleri "aynı" sanabiliyor; iki modelin anlaşması şart.)
async function dropship(env, meter, ent, screen) {
  const q = String(ent.product).slice(0, 120);   // marka alanı bazen satıcı adı oluyor; sadece ürün adı
  const body = { query: q, search_depth: "basic", max_results: 5, include_domains: ["aliexpress.com"], include_images: true };
  const r = await fetch("https://api.tavily.com/search", { method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.TAVILY_API_KEY}` }, body: JSON.stringify(body) });
  meter.tavilyQueries++;
  if (!r.ok) return { searched: false };
  const d = await r.json();
  const results = d.results || [];
  meter.tavilyResults += results.length;
  const imgs = (d.images || []).map(x => typeof x === "string" ? x : x && x.url).filter(Boolean).slice(0, 3);
  const prices = [];
  for (const x of results) for (const m of String(x.content || "").matchAll(/(US\s?\$|\$|£|€)\s?(\d{1,4}(?:[.,]\d{1,2})?)/g)) {
    const v = Number(m[2].replace(",", ".")); if (v > 0) prices.push({ c: m[1].replace(/US\s?/, ""), v });
  }
  const cur = prices[0] && prices[0].c;
  const vs = prices.filter(p => p.c === cur).map(p => p.v).sort((a, b) => a - b);
  // Arama sonuçları farklı modelleri de içerir; en düşük fiyatı "…'den başlayan" olarak göster
  const priceText = vs.length ? `${cur}${vs[0]}+` : "";
  for (const u of imgs) {
    let uri; try { uri = await toDataUri(u); } catch { continue; }
    if (!(await isSame(env, meter, VISION_A, screen, uri).catch(() => false))) continue;
    if (await isSame(env, meter, VISION_B, screen, uri).catch(() => false)) {
      return { searched: true, match: true, image: u, url: results[0] && results[0].url, priceText, query: q };
    }
  }
  return { searched: true, match: false, compared: imgs.length, priceText: "", query: q };
}

// Yapay zekâ görsel sinyali: sadece yardımcı. Asla "görsel gerçek" demez.
async function aiImageSignal(env, meter, img, name) {
  if (/chatgpt|dall[-_ ]?e|midjourney|gemini_generated|ai[-_]generated|stable[-_]?diffusion|firefly|leonardo/i.test(name || "")) {
    return { flag: true, byName: true, name };
  }
  const o = await vision(env, meter, VISION_A, [{ type: "text", text:
    "This is a shopping page or product photo. Look ONLY at the main product photo. Is that product photo AI-generated " +
    "(synthetic render, melted text, impossible details, unnatural textures) rather than a real camera photo? " +
    "Reply ONLY JSON: {\"ai\": true|false, \"confidence\": 0-100}" }, { type: "image_url", image_url: { url: img } }], 60);
  const flag = o.ai === true && Number(o.confidence) >= 85;
  return { flag, byName: false, confidence: Number(o.confidence) || null };
}
