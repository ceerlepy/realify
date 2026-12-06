// Amazon: ürün adından ilan linkini bulabiliyor muyuz, ilan sayfası okunuyor mu, satıcı ID'si çıkıyor mu?
const key = process.env.TAVILY_API_KEY;
const title = process.argv.slice(2).join(" ");
const call = async (path, body) => {
  const r = await fetch(`https://api.tavily.com/${path}`, { method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const clip = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);
const s = await call("search", { query: title, search_depth: "basic", max_results: 5, include_domains: ["amazon.co.uk", "amazon.com"] });
console.log(`SEARCH "${title}" -> ${s.status}`);
for (const h of s.json?.results || []) console.log(`  - ${h.url}\n    ${clip(h.content, 160)}`);
const listing = (s.json?.results || []).map(h => h.url).find(u => /\/(dp|gp\/product)\//.test(u));
console.log(`LISTING: ${listing || "(yok)"}`);
if (listing) {
  for (const depth of ["basic", "advanced"]) {
    const e = await call("extract", { urls: [listing], extract_depth: depth });
    const raw = e.json?.results?.[0]?.raw_content || "";
    const seller = (raw.match(/[?&;]seller=([A-Z0-9]{10,16})/) || [])[1];
    console.log(`EXTRACT ${depth}: ok=${!!raw} len=${raw.length} sellerId=${seller || "-"} soldBy=${clip((raw.match(/Sold by[^\n]{0,80}/i) || [""])[0], 100)} failed=${JSON.stringify(e.json?.failed_results || []).slice(0, 150)}`);
    if (raw) { console.log(`  excerpt: ${clip(raw, 300)}`); break; }
  }
}
