// og:image testi: her platformdan gerçek bir ilan linki bul, Worker'dan sayfayı çekip ana görseli al
const TAV = process.env.TAVILY_API_KEY, APP = process.env.REALIFY_APP_TOKEN;
const API = "https://realify-api.veyseltosun-vt.workers.dev";
const tav = async (body) => (await fetch("https://api.tavily.com/search", { method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${TAV}` }, body: JSON.stringify(body) })).json().catch(() => ({}));
const sites = [
  ["etsy.com", /etsy\.com\/(\w+\/)?listing\/\d+/], ["amazon.com", /amazon\.com\/.*(dp|gp\/product)\/[A-Z0-9]{10}/],
  ["amazon.co.uk", /amazon\.co\.uk\/.*(dp|gp\/product)\/[A-Z0-9]{10}/], ["ebay.com", /ebay\.com\/itm\/\d+/],
  ["aliexpress.com", /aliexpress\.\w+\/item\/\d+/], ["temu.com", /temu\.com\/.*-g-\d+/],
  ["trendyol.com", /trendyol\.com\/.*-p-\d+/], ["myshopify.com", /\/products\//], ["", /\/products\//],
];
const urls = [];
for (const [d, re] of sites) {
  const r = await tav({ query: "star galaxy projector night light", max_results: 10, ...(d ? { include_domains: [d] } : { query: "galaxy star projector buy now free shipping store products" }) });
  const hits = (r.results || []).map(x => x.url).filter(u => re.test(u) && (d || !/amazon|etsy|ebay|aliexpress|temu|walmart|trendyol/.test(u)));
  const hit = hits[0];
  if (d === "myshopify.com" || d === "") urls.push(...hits.slice(1, 3));
  console.log(`${d}: ${hit || "ilan linki bulunamadi"}`);
  if (hit) urls.push(hit);
}
const res = await (await fetch(`${API}/probe/og`, { method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${APP}` }, body: JSON.stringify({ urls }) })).json();
for (const x of res) console.log("\n" + JSON.stringify(x, null, 1));
