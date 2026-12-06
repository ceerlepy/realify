// Görsel karşılaştırma testi v2: görselleri tarif et + gerçek "aynı ürün" çiftleri
const TAV = process.env.TAVILY_API_KEY, APP = process.env.REALIFY_APP_TOKEN;
const API = "https://realify-api.veyseltosun-vt.workers.dev";
const tav = async (path, body) => (await fetch(`https://api.tavily.com/${path}`, { method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${TAV}` }, body: JSON.stringify(body) })).json().catch(() => ({}));
const imgsOf = r => (r.images || []).map(x => typeof x === "string" ? x : x.url).filter(Boolean);

const q = "astronaut galaxy star projector";
const ali = imgsOf(await tav("search", { query: q, max_results: 5, include_domains: ["aliexpress.com"], include_images: true }));
const temu = imgsOf(await tav("search", { query: q, max_results: 5, include_domains: ["temu.com"], include_images: true }));
const etsyEx = await tav("extract", { urls: ["https://www.etsy.com/listing/4606608896/galaxy-star-projector-night-light-for"], extract_depth: "advanced", include_images: true });
const etsy = (etsyEx.results?.[0]?.images || []).map(x => typeof x === "string" ? x : x.url).filter(u => /etsystatic\.com\/.*\/il\//.test(u));
console.log(`ali=${ali.length} temu=${temu.length} etsy=${etsy.length}`);
console.log(`etsy first 4: ${etsy.slice(0, 4).join(" | ")}`);
const neck = imgsOf(await tav("search", { query: "personalized name necklace gold", max_results: 3, include_domains: ["etsy.com"], include_images: true }));

const describe = [
  { label: "ali[0]", url: ali[0] }, { label: "ali[1]", url: ali[1] },
  { label: "temu[0]", url: temu[0] }, { label: "temu[1]", url: temu[1] },
  { label: "etsy[0]", url: etsy[0] }, { label: "etsy[1]", url: etsy[1] },
].filter(d => d.url);
const pairs = [
  { label: "AliExpress astronot vs Temu astronot", a: ali[0], b: temu[0] },
  { label: "AliExpress astronot[0] vs [1]", a: ali[0], b: ali[1] },
  { label: "Temu astronot[0] vs [1]", a: temu[0], b: temu[1] },
  { label: "Etsy ilan gorseli vs AliExpress astronot", a: etsy[0], b: ali[0] },
  { label: "AliExpress astronot vs kolye (FARKLI olmali)", a: ali[0], b: neck[0] },
].filter(p => p.a && p.b);
const r = await fetch(`${API}/probe/compare`, { method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${APP}` },
  body: JSON.stringify({ describe, pairs, models: ["@cf/meta/llama-4-scout-17b-16e-instruct", "@cf/mistralai/mistral-small-3.1-24b-instruct"] }) });
const j = await r.json().catch(async () => ({ raw: (await r.text()).slice(0, 300) }));
console.log(`HTTP ${r.status}`);
for (const x of j.results || []) console.log(`  [${x.label}] ${String(x.model || "").split("/").pop()}: ${x.error ? "ERR " + x.error : String(x.answer).replace(/\s+/g, " ")}${x.neurons ? " (neurons=" + Math.round(x.neurons) + ")" : ""}`);
if (!j.results) console.log(JSON.stringify(j).slice(0, 400));
