// Görsel karşılaştırma testi: Etsy ilanı vs AliExpress ürünü — aynı ürün mü?
const TAV = process.env.TAVILY_API_KEY, APP = process.env.REALIFY_APP_TOKEN;
const API = "https://realify-api.veyseltosun-vt.workers.dev";
const tav = async (path, body) => (await fetch(`https://api.tavily.com/${path}`, { method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${TAV}` }, body: JSON.stringify(body) })).json().catch(() => ({}));
const firstImg = (imgs, re) => (imgs || []).map(x => typeof x === "string" ? x : x.url).find(u => u && re.test(u));

// 1) Etsy ilanının ve AliExpress ürününün sayfasından ana görseli al
const pages = {
  etsy: "https://www.etsy.com/listing/4606608896/galaxy-star-projector-night-light-for",
  ali: "https://www.aliexpress.com/item/1005007508560456.html",
};
const imgs = {};
for (const [k, u] of Object.entries(pages)) {
  const e = await tav("extract", { urls: [u], extract_depth: "advanced", include_images: true });
  const list = e.results?.[0]?.images || [];
  imgs[k] = firstImg(list, k === "etsy" ? /etsystatic\.com\/.*il_(fullxfull|794xN|570xN)/ : /alicdn\.com/) || firstImg(list, k === "etsy" ? /etsystatic\.com\/.*il_/ : /alicdn\.com/);
  console.log(`${k}: ${list.length} gorsel, secilen: ${imgs[k] || "-"}  failed=${JSON.stringify(e.failed_results || []).slice(0, 100)}`);
}
// 2) Farklı ürün kontrolü: başka bir Etsy ürünü (kolye)
const neck = await tav("search", { query: "personalized name necklace gold", max_results: 3, include_domains: ["etsy.com"], include_images: true });
imgs.necklace = firstImg(neck.images, /etsystatic\.com/);
console.log(`necklace: ${imgs.necklace || "-"}`);
// 3) AliExpress'te ikinci bir galaxy projektör
const ali2 = await tav("search", { query: "galaxy star projector night light", max_results: 5, include_domains: ["aliexpress.com"], include_images: true });
console.log(`ali2 images: ${JSON.stringify((ali2.images || []).slice(0, 6)).slice(0, 600)}`);
imgs.ali2 = firstImg(ali2.images, /\.(jpe?g|png|webp)/i);
// AliExpress sayfası okunamıyorsa Temu'yu da dene
const temu = await tav("search", { query: "galaxy star projector night light", max_results: 5, include_domains: ["temu.com"], include_images: true });
console.log(`temu images: ${JSON.stringify((temu.images || []).slice(0, 6)).slice(0, 600)}`);
imgs.temu = firstImg(temu.images, /\.(jpe?g|png|webp)/i);
console.log(`ali2: ${imgs.ali2 || "-"}  temu: ${imgs.temu || "-"}`);

const pairs = [];
if (imgs.etsy && imgs.ali) pairs.push({ label: "Etsy projektor vs AliExpress projektor", a: imgs.etsy, b: imgs.ali });
if (imgs.etsy && imgs.ali2) pairs.push({ label: "Etsy projektor vs AliExpress projektor", a: imgs.etsy, b: imgs.ali2 });
if (imgs.etsy && imgs.temu) pairs.push({ label: "Etsy projektor vs Temu projektor", a: imgs.etsy, b: imgs.temu });
if (imgs.etsy && imgs.necklace) pairs.push({ label: "Etsy projektor vs kolye (FARKLI olmali)", a: imgs.etsy, b: imgs.necklace });
if (imgs.etsy) pairs.push({ label: "Ayni gorsel (AYNI olmali)", a: imgs.etsy, b: imgs.etsy });
const r = await fetch(`${API}/probe/compare`, { method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${APP}` },
  body: JSON.stringify({ pairs, models: ["@cf/meta/llama-4-scout-17b-16e-instruct", "@cf/mistralai/mistral-small-3.1-24b-instruct"] }) });
const j = await r.json().catch(async () => ({ raw: (await r.text()).slice(0, 300) }));
console.log(`HTTP ${r.status}`);
for (const x of j.results || []) console.log(`  [${x.label}] ${String(x.model || "").split("/").pop()}: ${x.error ? "ERR " + x.error : String(x.answer).replace(/\s+/g, " ")} (neurons=${Math.round(x.neurons ?? 0)})`);
if (!j.results) console.log(JSON.stringify(j).slice(0, 400));
