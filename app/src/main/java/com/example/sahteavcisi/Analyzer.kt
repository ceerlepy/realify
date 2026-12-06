package com.example.sahteavcisi

import android.content.Context
import org.json.JSONObject
import java.util.Locale
import java.net.HttpURLConnection
import java.net.URL

/**
 * Ekrandan okunan metni ve varsa ilan linkini Realify Worker'ına (Cloudflare) gönderir.
 * Worker: Workers AI ile ürün/satıcıyı çıkarır, Tavily ile Reddit, Trustpilot vb. arar, karar verir.
 */
object Analyzer {
    fun analyze(ctx: Context, app: String, screenText: String, link: String? = null, image: String? = null): JSONObject {
        // Sonuç metinleri cihaz diline göre: Türkçe cihazda TR, diğerlerinde EN
        val lang = if (Locale.getDefault().language == "tr") "tr" else "en"
        val body = JSONObject().put("app", app).put("text", screenText.take(4000)).put("lang", lang)
        // İlan linki (paylaş / pano / yapıştır): Worker ilan sayfasını ve satıcının kendi sayfasını okur
        if (!link.isNullOrBlank()) body.put("link", link)
        // Küçültülmüş ekran görüntüsü: dropshipping görsel eşleştirmesi ve yapay zekâ görsel sinyali için
        if (!image.isNullOrBlank()) body.put("image", image)
        val conn = (URL(BuildConfig.API_URL + "/check").openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 15_000
            readTimeout = 90_000
            doOutput = true
            setRequestProperty("content-type", "application/json")
            setRequestProperty("authorization", "Bearer " + BuildConfig.APP_TOKEN)
        }
        conn.outputStream.use { it.write(body.toString().toByteArray()) }
        val code = conn.responseCode
        val raw = (if (code in 200..299) conn.inputStream else conn.errorStream)
            ?.bufferedReader()?.use { it.readText() } ?: ""
        conn.disconnect()
        if (code !in 200..299) {
            val msg = runCatching { JSONObject(raw).optString("error") }.getOrNull()
            throw IllegalStateException(ctx.getString(R.string.err_server, code, (msg ?: raw).take(200)))
        }
        return JSONObject(raw)
    }
}
