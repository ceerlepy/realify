package com.example.sahteavcisi

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Ekrandan okunan metni Realify Worker'ına (Cloudflare, ücretsiz katman) gönderir.
 * Worker: Workers AI ile ürün/satıcıyı çıkarır, Tavily ile Reddit, Trustpilot vb. arar, karar verir.
 */
object Analyzer {
    fun analyze(app: String, screenText: String): JSONObject {
        val body = JSONObject().put("app", app).put("text", screenText.take(4000))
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
            throw IllegalStateException("Sunucu hatası $code: ${(msg ?: raw).take(200)}")
        }
        return JSONObject(raw)
    }
}
