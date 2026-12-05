# Realify (prototip)

Alışveriş uygulaması (Etsy, Amazon, Temu, AliExpress, SHEIN, eBay, Trendyol) açıkken sağ üstte 🛡️ baloncuğu çıkar.
Ürün sayfasında baloncuğa dokun → ekran tek kare yakalanır → cihazda OCR → Claude web aramasıyla
Reddit, Trustpilot, Google yorumları, Sitejabber, ScamAdviser, Şikayetvar ve platform yorumlarına bakar → sonuç bildirimi.

## APK
Her `main` push'unda GitHub Actions APK'yı derleyip **Releases** sayfasına `realify.apk` olarak koyar.

## Yerel derleme
Android Studio → Open → bu klasör → Run ▶. Ya da `gradle assembleDebug` → `app/build/outputs/apk/debug/app-debug.apk`

## Kullanım
1. Uygulamayı aç, Claude API anahtarını gir (console.anthropic.com).
2. 1–4 arası izinleri ver, "Korumayı başlat".
3. Etsy'de bir ürün aç → 🛡️ → "Ekranı paylaş" onayı → birkaç saniye sonra bildirim.

## Notlar
- Android 14+ her yakalamada sistem onayı ister (kaldırılamaz).
- Pil: ekran kapalıyken izleme durur; hedef uygulama dışında 2 sn, içinde 1 sn aralıkla çok hafif sorgu.
- API anahtarı prototip için telefonda. Ürünleşirken analiz kendi backend'ine taşınmalı.
- Model / web arama aracı adı `Analyzer.kt` başında sabit; gerekirse güncelle.
