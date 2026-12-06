const key = process.env.TAVILY_API_KEY;
const clip = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);
const ex = async (url) => {
  const r = await fetch("https://api.tavily.com/extract", { method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({ urls: [url], extract_depth: "advanced" }) });
  const j = await r.json().catch(() => null);
  return { raw: j?.results?.[0]?.raw_content || "", failed: j?.failed_results };
};
// 1) İlan sayfasında yorum metni var mı?
const a = await ex(`https://www.amazon.com/dp/${process.argv[2]}`);
const low = a.raw.toLowerCase();
const idx = [...low.matchAll(/out of 5 stars/g)].map(m => m.index);
console.log(`LISTING len=${a.raw.length} out_of_5=${idx.length} 'customers say'=${low.includes("customers say")} 'top reviews'=${low.includes("top reviews")} neg=${JSON.stringify([...new Set((a.raw.match(/(stopped working|broke|fake|counterfeit|refund|returned it|disappoint|overheat)/ig) || []).map(x => x.toLowerCase()))])}`);
for (const i of idx.slice(-3)) console.log(`  @${i}: ${clip(a.raw.slice(i - 60, i + 260), 320)}`);
const cs = low.indexOf("customers say");
if (cs >= 0) console.log(`  customers say: ${clip(a.raw.slice(cs, cs + 500), 500)}`);
// 2) Satıcı profil sayfası
const sid = (a.raw.match(/[?&;]seller=([A-Z0-9]{10,16})/) || [])[1];
console.log(`LISTING sellerId=${sid || "-"} reviewed_in=${(low.match(/reviewed in/g) || []).length} sign_in=${low.includes("sign in to see")}`);
const ri = low.indexOf("reviewed in");
if (ri >= 0) console.log(`  review text: ${clip(a.raw.slice(Math.max(0, ri - 200), ri + 500), 700)}`);
if (!process.argv[3]) process.exit(0);
const s = await ex(`https://www.amazon.com/sp?seller=${process.argv[3]}`);
const sl = s.raw.toLowerCase();
console.log(`SELLER PAGE len=${s.raw.length} failed=${JSON.stringify(s.failed || []).slice(0, 120)} positive=${clip((s.raw.match(/\d+% positive[^\n]{0,60}/i) || [""])[0], 90)} ratings=${clip((s.raw.match(/[\d,]+ ratings/i) || [""])[0], 30)}`);
const f = sl.search(/positive|feedback/);
if (f >= 0) console.log(`  excerpt: ${clip(s.raw.slice(Math.max(0, f - 100)), 600)}`);
