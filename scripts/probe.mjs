// Tavily'nin Etsy mağaza yorum sayfalarını gerçekten okuyup okuyamadığını test eder.
// Kullanım: TAVILY_API_KEY=... node scripts/probe.mjs Shop1 Shop2
const key = process.env.TAVILY_API_KEY;
if (!key) { console.error("TAVILY_API_KEY yok"); process.exit(1); }
const shops = process.argv.slice(2);

async function call(path, body) {
  const r = await fetch(`https://api.tavily.com/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
  });
  const t = await r.text();
  try { return { status: r.status, json: JSON.parse(t) }; } catch { return { status: r.status, text: t.slice(0, 300) }; }
}

const clip = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);

for (const shop of shops) {
  console.log(`\n================ ${shop} ================`);
  const url = `https://www.etsy.com/shop/${shop}/reviews`;
  const ex = await call("extract", { urls: [url], extract_depth: "basic" });
  console.log(`EXTRACT ${url} -> HTTP ${ex.status}`);
  const res = ex.json?.results?.[0];
  if (res?.raw_content) {
    const raw = res.raw_content;
    const low = raw.toLowerCase();
    console.log(`  length=${raw.length}  'out of 5'=${(low.match(/out of 5/g) || []).length}  'review'=${(low.match(/review/g) || []).length}`);
    console.log(`  has negative words: ${/(never (arrived|received)|scam|fake|disappoint|refund|not as (described|pictured)|poor quality)/i.test(raw)}`);
    const i = low.search(/out of 5|review/);
    console.log(`  excerpt: ${clip(raw.slice(Math.max(0, i - 100)), 900)}`);
  } else {
    console.log(`  no content. failed=${JSON.stringify(ex.json?.failed_results || ex.text || ex.json).slice(0, 300)}`);
  }
  const se = await call("search", { query: `${shop} shop reviews`, search_depth: "basic", max_results: 5, include_domains: ["etsy.com"] });
  console.log(`SEARCH etsy.com "${shop}" -> HTTP ${se.status}, ${se.json?.results?.length ?? 0} results`);
  for (const h of se.json?.results || []) console.log(`  - ${h.url}\n    ${clip(h.content, 200)}`);
}
