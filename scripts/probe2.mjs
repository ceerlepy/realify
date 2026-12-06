// Okunamayan mağaza için alternatifler: search include_raw_content ve extract advanced
const key = process.env.TAVILY_API_KEY;
const shop = process.argv[2];
const call = async (path, body) => {
  const r = await fetch(`https://api.tavily.com/${path}`, { method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const clip = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);
const neg = /(never (arrived|received)|scam|fake|disappoint|refund|not as (described|pictured)|doesn'?t (look|match)|poor quality|1 out of 5|2 out of 5)/ig;

const s = await call("search", { query: `${shop} shop reviews`, search_depth: "basic", max_results: 5,
  include_domains: ["etsy.com"], include_raw_content: true });
console.log(`SEARCH+raw -> HTTP ${s.status}, credits? usage=${JSON.stringify(s.json?.usage || null)}`);
for (const h of s.json?.results || []) {
  const raw = h.raw_content || "";
  console.log(`  - ${h.url} raw_len=${raw.length} stars=${(raw.match(/out of 5/g) || []).length} neg=${JSON.stringify([...new Set((raw.match(neg) || []).map(x => x.toLowerCase()))])}`);
}
const best = (s.json?.results || []).find(h => /\/reviews/.test(h.url) && h.raw_content);
if (best) console.log(`  excerpt(${best.url}): ${clip(best.raw_content.slice(Math.max(0, best.raw_content.toLowerCase().indexOf("out of 5") - 80)), 1200)}`);

for (const depth of ["advanced"]) {
  const e = await call("extract", { urls: [`https://www.etsy.com/shop/${shop}/reviews`], extract_depth: depth });
  const r = e.json?.results?.[0];
  console.log(`EXTRACT ${depth} -> HTTP ${e.status} ok=${!!r?.raw_content} len=${r?.raw_content?.length || 0} failed=${JSON.stringify(e.json?.failed_results || []).slice(0, 200)}`);
}
