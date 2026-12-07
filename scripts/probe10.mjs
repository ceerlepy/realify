// Etsy satıcı yorum sayfası Tavily extract ile okunabiliyor mu (basic ve advanced)
const TAV = process.env.TAVILY_API_KEY;
const urls = ["https://www.etsy.com/shop/GrandBazaarExclusive/reviews", "https://www.etsy.com/shop/GrandBazaarExclusive/reviews?page=2", "https://www.etsy.com/shop/GrandBazaarExclusive?page=2#reviews", "https://www.etsy.com/shop/NobleTalisman/reviews?page=2"];
for (const depth of ["basic", "advanced"]) {
  const r = await fetch("https://api.tavily.com/extract", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${TAV}` },
    body: JSON.stringify({ urls, extract_depth: depth }) });
  const j = await r.json().catch(() => ({}));
  console.log(`\n== ${depth} HTTP ${r.status}`);
  for (const x of j.results || []) {
    const c = String(x.raw_content || "");
    const stars = (c.match(/out of 5 stars/gi) || []).length;
    console.log(`OK ${x.url} chars=${c.length} starMentions=${stars}`);
    console.log(c.replace(/\s+/g, " ").slice(0, 600));
  }
  for (const f of j.failed_results || []) console.log(`FAIL ${f.url}: ${f.error}`);
}
