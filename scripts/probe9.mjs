// Uçtan uca gerçek test: /check (sahte site, önbellek, dropshipping, yapay zekâ görsel, link isteme)
const TAV = process.env.TAVILY_API_KEY, APP = process.env.REALIFY_APP_TOKEN;
const API = "https://realify-api.veyseltosun-vt.workers.dev";
const check = async (label, body) => {
  const t = Date.now();
  const r = await fetch(`${API}/check`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${APP}` }, body: JSON.stringify({ lang: "tr", ...body }) });
  const j = await r.json().catch(() => ({}));
  console.log(`\n===== ${label}  HTTP ${r.status} ${((Date.now() - t) / 1000).toFixed(1)}s`);
  if (j.error) { console.log("HATA:", j.error); return; }
  console.log(`verdict=${j.verdict} product=${j.product} seller=${j.seller} domain=${j.domain} price=${j.price}`);
  console.log(`headline: ${j.headline}\nsummary: ${j.summary}`);
  for (const [k, v] of Object.entries(j.levels || {})) console.log(`  [${k}] ${v.verdict}: ${v.note}`);
  console.log("checks:", JSON.stringify(j.checks));
  const m = j.meta || {};
  console.log(`extract: ${m.extractLog} pagesRead=${m.pagesRead} sellerSources=${m.sellerSources}`);
  for (const x of j.sources || []) console.log(`  src: ${x.about || ""} ${x.url}`);
  console.log(`meta: neurons=${m.neurons} vision=${m.visionCalls} tavily=${m.tavilyQueries} needLink=${m.needLink} imageSent=${m.imageSent} siteCached=${m.siteCached} today=${m.checksToday}/${m.dailyLimit}`);
};
const toUri = async u => { const r = await fetch(u); return `data:${(r.headers.get("content-type") || "image/jpeg").split(";")[0]};base64,${Buffer.from(await r.arrayBuffer()).toString("base64")}`; };
const which = process.argv[2] || "all";

if (/all|1/.test(which)) await check("1) Shopify magaza linki (ChatGPT dosya adli gorsel)", { app: "Chrome", text: "", link: "https://www.dopedeals.co.in/products/galaxy" });
if (/all|2/.test(which)) await check("2) Bilinen marka linki", { app: "Chrome", text: "", link: "https://www.allbirds.com/products/mens-tree-runners" });
if (/all|3/.test(which)) await check("3) Chrome OCR, link yok", { app: "Chrome", text: "zapthyra.com/products/smart-watch\nZapthyra\nUltra Smart Watch 2026\n£19.99  £89.99  78% OFF\nOnly 3 left! Sale ends today\nAdd to cart" });
if (/all|4/.test(which)) await check("4) Instagram reklami, site adi yok", { app: "Instagram", text: "Sponsored\nGlow Lamp Co\nThe galaxy projector everyone is talking about ✨ 70% off today only\nShop now" });
if (/all|5/.test(which)) {
  const s = await (await fetch("https://api.tavily.com/search", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${TAV}` },
    body: JSON.stringify({ query: "astronaut galaxy star projector", max_results: 5, include_domains: ["aliexpress.com"], include_images: true }) })).json();
  const img = (s.images || []).map(x => typeof x === "string" ? x : x.url)[0];
  console.log("\n(5 icin ekran gorseli yerine AliExpress gorseli:", img, ")");
  await check("5) Amazon ekrani + ayni urunun gorseli (dropship eslesmeli)", { app: "Amazon", image: await toUri(img),
    text: "Astronaut Galaxy Star Projector Night Light, Nebula Ceiling Projector with Timer and Remote\n4.3 out of 5 stars 2,184 ratings\n$39.99\nShips from Amazon Sold by StarNest Direct\nAdd to Cart\nBuy Now" });
}
if (/7/.test(which)) await check("7) Etsy NobleTalisman (telefondaki test)", { app: "Etsy", text: "Black Onyx Ring Men, Ottoman Style Ring, 925 Sterling Silver Handmade Ring\nNobleTalisman\n4 out of 5 stars (2)\n£117.56\nAdd to basket\nBuy it now" });
if (/all|6/.test(which)) await check("6) Ayni magaza tekrar (onbellek)", { app: "Chrome", text: "", link: "https://www.dopedeals.co.in/products/galaxy" });
