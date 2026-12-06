// Gerçek testler: (A) yapay zekâ görseli, (B) sahte site sinyalleri, (C) dropshipping / AliExpress-Temu araması
const TAV = process.env.TAVILY_API_KEY, APP = process.env.REALIFY_APP_TOKEN;
const CF = process.env.CLOUDFLARE_API_TOKEN, ACC = process.env.CLOUDFLARE_ACCOUNT_ID;
const API = "https://realify-api.veyseltosun-vt.workers.dev";
const which = (process.argv[2] || "ABC").toUpperCase();
const clip = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);
const tav = async (path, body) => {
  const r = await fetch(`https://api.tavily.com/${path}`, { method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TAV}` }, body: JSON.stringify(body) });
  return r.json().catch(() => ({}));
};
const fp = (name) => `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(name)}?width=640`;

if (which.includes("A")) {
  console.log("\n######## A) YAPAY ZEKA GORSELI");
  const images = [
    { label: "AI: dinozor+bilgisayar (SD)", url: fp("Dinosaur using touchscreen computer for work.jpg") },
    { label: "AI: balonlar (SD)", url: fp("2023-11 SD Balloons and Wikipedia logo.png") },
    { label: "AI: fotogercekci kadin (SD 1.5)", url: fp("This AI-generated woman does not exist.png") },
    { label: "AI: cyborg elf (SD)", url: fp("Cyborg elf, science fantasy, Stable Diffusion AI art.png") },
    { label: "GERCEK: elma", url: fp("Red Apple.jpg") },
    { label: "GERCEK: aycicegi", url: fp("Sunflower sky backdrop.jpg") },
    { label: "GERCEK: kedi", url: fp("Cat03.jpg") },
    { label: "GERCEK: mango", url: fp("Hapus Mango.jpg") },
  ];
  const models = ["@cf/meta/llama-4-scout-17b-16e-instruct", "@cf/google/gemma-3-12b-it", "@cf/mistralai/mistral-small-3.1-24b-instruct"];
  const r = await fetch(`${API}/probe/vision`, { method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${APP}` }, body: JSON.stringify({ images, models }) });
  const j = await r.json().catch(async () => ({ raw: await r.text() }));
  console.log(`HTTP ${r.status}`);
  for (const x of j.results || []) console.log(`  [${x.label}] ${String(x.model || "").split("/").pop()}: ${x.error ? "ERR " + x.error : clip(x.answer, 200)}${x.usage ? "  usage=" + JSON.stringify(x.usage) : ""}`);
  if (!j.results) console.log(clip(JSON.stringify(j), 500));
}

if (which.includes("B")) {
  console.log("\n######## B) SAHTE SITE SINYALLERI");
  const domains = ["riotbold.com", "howa.shop", "zapthyra.com", "dottyservices.online", "gymshark.com", "allbirds.com"];
  for (const d of domains) {
    console.log(`\n=== ${d}`);
    // RDAP: IANA bootstrap ile alan adının resmi kayıt sunucusu, oradan kayıt tarihi (ücretsiz)
    try {
      globalThis.__boot ??= await (await fetch("https://data.iana.org/rdap/dns.json")).json();
      const tld = d.split(".").pop();
      const base = __boot.services.find(([tlds]) => tlds.includes(tld))?.[1]?.[0];
      const r = await fetch(`${base.replace(/\/$/, "")}/domain/${d}`, { headers: { accept: "application/rdap+json" } });
      const j = await r.json();
      const reg = (j.events || []).find(e => e.eventAction === "registration")?.eventDate;
      const days = reg ? Math.round((Date.now() - Date.parse(reg)) / 864e5) : null;
      console.log(`  RDAP(${base}): kayit=${reg || "?"} yas=${days ?? "?"} gun`);
    } catch (e) { console.log(`  RDAP hata: ${e.message}`); }
    // Cloudflare Radar: alan adının popülerlik sırası (ücretsiz, mevcut token ile)
    if (CF) {
      const rr = await fetch(`https://api.cloudflare.com/client/v4/radar/ranking/domain/${d}`, { headers: { authorization: `Bearer ${CF}` } });
      const rj = await rr.json().catch(() => ({}));
      console.log(`  RADAR: ${JSON.stringify(rj.result?.details_0 || rj.errors || null)}`);
    }
    if (which.includes("R")) continue;   // sadece RDAP + Radar
    // Dış şikayetler
    const s = await tav("search", { query: `"${d}" reviews scam`, search_depth: "basic", max_results: 5,
      include_domains: ["trustpilot.com", "scamadviser.com", "reddit.com", "sitejabber.com"] });
    for (const h of s.results || []) {
      const ts = (h.content || "").match(/TrustScore\s*([\d.]+)|([\d.]+)\s*(?:out of 5|\/\s*5)|trust score[^\d]{0,20}(\d{1,3})/i);
      console.log(`  - ${h.url}  ${ts ? "[" + ts[0] + "]" : ""}\n      ${clip(h.content, 160)}`);
    }
    // Ana sayfanın kendisi
    const e = await tav("extract", { urls: [`https://${d}`], extract_depth: "basic" });
    const raw = e.results?.[0]?.raw_content || "";
    const sig = {
      len: raw.length,
      email: /[\w.+-]+@[\w-]+\.[\w.]+/.test(raw),
      phone: /\+?\d[\d\s().-]{8,}\d/.test(raw),
      address: /\b(street|st\.|road|avenue|suite|ltd|limited|inc\.|llc|gmbh|company number|registered)\b/i.test(raw),
      bigDiscount: (raw.match(/(\d{2})\s?%\s?off/ig) || []).filter(x => parseInt(x) >= 50).length,
      urgency: /(limited time|ends (soon|today)|only \d+ left|hurry|countdown)/i.test(raw),
      refund: /refund|return policy/i.test(raw),
    };
    console.log(`  ANA SAYFA: ${raw ? JSON.stringify(sig) : "okunamadi " + clip(JSON.stringify(e.failed_results || e), 120)}`);
  }
  // Cloudflare URL Scanner ve Radar (mevcut token'ın yetkisi var mı?)
  if (CF && ACC) {
    const us = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACC}/urlscanner/v2/scan`, { method: "POST",
      headers: { authorization: `Bearer ${CF}`, "content-type": "application/json" }, body: JSON.stringify({ url: "https://riotbold.com" }) });
    console.log(`\n  CF URL Scanner: HTTP ${us.status} ${clip(await us.text(), 200)}`);
    const rr = await fetch(`https://api.cloudflare.com/client/v4/radar/ranking/domain/gymshark.com`, { headers: { authorization: `Bearer ${CF}` } });
    console.log(`  CF Radar rank: HTTP ${rr.status} ${clip(await rr.text(), 200)}`);
  }
}

if (which.includes("C")) {
  console.log("\n######## C) DROPSHIPPING");
  for (const q of ["galaxy star projector night light", "personalized name necklace gold"]) {
    const et = await tav("search", { query: q, search_depth: "basic", max_results: 5, include_domains: ["etsy.com"] });
    const listing = (et.results || []).find(h => /\/listing\//.test(h.url));
    if (!listing) { console.log(`  ${q}: Etsy ilani bulunamadi`); continue; }
    const etPrice = (listing.content || "").match(/[£$€]\s?\d+[.,]?\d*/g);
    const title = clip(listing.title.replace(/\s*-\s*Etsy.*$/i, ""), 90);
    console.log(`\n  ETSY: ${title}\n    ${listing.url}\n    fiyat(snippet): ${etPrice ? etPrice.slice(0, 3).join(" ") : "?"}`);
    for (const dom of ["aliexpress.com", "temu.com"]) {
      const r = await tav("search", { query: title.split(" ").slice(0, 9).join(" "), search_depth: "basic", max_results: 4, include_domains: [dom] });
      console.log(`    ${dom}: ${(r.results || []).length} sonuc`);
      for (const h of r.results || []) {
        const p = (h.content || "").match(/(US\s?)?[£$€]\s?\d+[.,]?\d*/g);
        console.log(`      - ${clip(h.title, 80)}\n        ${h.url}\n        fiyat: ${p ? p.slice(0, 3).join(" ") : "?"}`);
      }
    }
  }
}
