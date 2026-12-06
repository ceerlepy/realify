# Realify

Android app that warns shoppers about fake products and scam sellers.
While a shopping app (Etsy, Amazon, Temu, AliExpress, SHEIN, eBay, Trendyol) is open, the 🕸️ **Web** button appears at the top right.
Tap it on a product page → one screenshot → on-device OCR → Cloudflare Worker judges product, seller and platform → notification with sources.

Languages: English (default) and Turkish (device language).

## Parts
- `app/` — Android app (Kotlin, Jetpack Compose)
- `worker/` — Cloudflare Worker `realify-api`: Workers AI (extraction 8B, verdict 70B) + Tavily search, daily limit via Durable Object

## Build & deploy
GitHub Actions:
- **Build APK** — every push to `main`, publishes `realify.apk` under Releases
- **Deploy Worker** — on changes under `worker/`

Secrets: `TAVILY_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `REALIFY_APP_TOKEN`.

## Cost guard
`DAILY_LIMIT` in `worker/wrangler.toml` caps checks per UTC day so Workers AI stays inside the free 10,000 neurons/day.
Note: that allowance is per Cloudflare account and shared with every other Worker on it.
