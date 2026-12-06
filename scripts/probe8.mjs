// og:image testi: her platformdan gerçek bir ilan linki bul, Worker'dan sayfayı çekip ana görseli al
const TAV = process.env.TAVILY_API_KEY, APP = process.env.REALIFY_APP_TOKEN;
const API = "https://realify-api.veyseltosun-vt.workers.dev";
const tav = async (body) => (await fetch("https://api.tavily.com/search", { method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${TAV}` }, body: JSON.stringify(body) })).json().catch(() => ({}));
const sites = [
  ["etsy.com", /etsy\.com\/(\w+\/)?listing\/\d+/], ["amazon.com", /amazon\.com\/.*(dp|gp\/product)\/[A-Z0-9]{10}/],
  ["amazon.co.uk", /amazon\.co\.uk\/.*(dp|gp\/product)\/[A-Z0-9]{10}/], ["ebay.com", /ebay\.com\/itm\/\d+/],
  ["aliexpress.com", /aliexpress\.\w+\/item\/\d+/], ["temu.com", /temu\.com\/.*-g-\d+/],
  ["trendyol.com", /trendyol\.com\/.*-p-\d+/], ["myshopify.com", /\/products\//],
];
const urls = [];
for (const [d, re] of sites) {
  const r = await tav({ query: "star galaxy projector night light", max_results: 10, include_domains: [d] });
  const hit = (r.results || []).map(x => x.url).find(u => re.test(u));
  console.log(`${d}: ${hit || "ilan linki bulunamadi"}`);
  if (hit) urls.push(hit);
}
const res = await (await fetch(`${API}/probe/og`, { method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${APP}` }, body: JSON.stringify({ urls }) })).json();
for (const x of res) console.log("\n" + JSON.stringify(x, null, 1));
