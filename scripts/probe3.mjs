// Sorgu ifadesinin dönen yorum parçasını değiştirip değiştirmediğini karşılaştırır
const key = process.env.TAVILY_API_KEY;
const shop = process.argv[2];
const clip = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);
for (const q of [`${shop} shop reviews`, `${shop} reviews disappointed not as pictured never arrived fake poor quality`]) {
  const r = await fetch("https://api.tavily.com/search", { method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({ query: q, search_depth: "basic", max_results: 6, include_domains: ["etsy.com"] }) });
  const j = await r.json();
  console.log(`\nQUERY: ${q}`);
  for (const h of j.results || []) if (/reviews/.test(h.url)) console.log(`  - ${h.url}\n    ${clip(h.content, 400)}`);
}
