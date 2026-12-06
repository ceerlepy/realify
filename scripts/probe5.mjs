// Amazon ilan sayfası: basic vs advanced, .com vs .co.uk — yorumlar ve satıcı geliyor mu?
const key = process.env.TAVILY_API_KEY;
const asin = process.argv[2];
const clip = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);
for (const host of ["www.amazon.co.uk", "www.amazon.com"]) {
  for (const depth of ["advanced"]) {
    const url = `https://${host}/dp/${asin}`;
    const r = await fetch("https://api.tavily.com/extract", { method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({ urls: [url], extract_depth: depth }) });
    const j = await r.json().catch(() => null);
    const raw = j?.results?.[0]?.raw_content || "";
    const low = raw.toLowerCase();
    const sellerId = (raw.match(/[?&;]seller=([A-Z0-9]{10,16})/) || [])[1];
    console.log(`\n${depth} ${url}: ok=${!!raw} len=${raw.length} reviewed_in=${(low.match(/reviewed in/g) || []).length} out_of_5=${(low.match(/out of 5 stars/g) || []).length} sign_in_to_see=${low.includes("sign in to see")} soldBy=${/sold by|dispatches from|ships from/i.test(raw)} sellerId=${sellerId || "-"} failed=${JSON.stringify(j?.failed_results || []).slice(0, 120)}`);
    const i = low.indexOf("reviewed in");
    if (i >= 0) console.log(`  review excerpt: ${clip(raw.slice(Math.max(0, i - 250)), 600)}`);
    const k = low.search(/sold by|dispatches from|ships from/);
    if (k >= 0) console.log(`  seller excerpt: ${clip(raw.slice(Math.max(0, k - 50)), 250)}`);
  }
}
