package com.example.sahteavcisi

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Ekrandan okunan metni Claude API'ye gönderir. Claude web aramasıyla Reddit, Trustpilot,
 * Google yorumları, Sitejabber, ScamAdviser ve platformun kendi yorumlarına bakıp JSON döner.
 *
 * NOT: Prototip için API anahtarı telefonda duruyor. Gerçek üründe bu çağrı kendi
 * backend'inde olmalı; anahtar asla APK içinde dağıtılmamalı.
 */
object Analyzer {
    // Gerekirse değiştir: model ve web arama aracı sürümü
    private const val MODEL = "claude-sonnet-5-5"
    private const val WEB_SEARCH_TOOL = "web_search_20250305"
    private const val ENDPOINT = "https://api.anthropic.com/v1/messages"

    private fun prompt(app: String, screenText: String) = """
Kullanıcı şu an telefonunda $app uygulamasında bir ürün sayfasına bakıyor. Aşağıda ekrandan OCR ile okunmuş metin var.

Görevin:
1. Metinden ürünü, markayı ve satıcıyı/mağazayı belirle.
2. Web aramasıyla bu ürün ve satıcı hakkında bağımsız kaynaklara bak: Reddit, Trustpilot, Google yorumları, Sitejabber, ScamAdviser, şikayet siteleri (ör. Şikayetvar) ve platformun kendi yorumları. Sahte/taklit ürün, dolandırıcılık, gönderilmeyen sipariş, fotoğraftan farklı ürün gibi şikayetleri ara.
3. Sadece gerçekten bulduğun bilgilere dayan. Uydurma. Yeterli veri yoksa "belirsiz" de.

Cevabın SADECE şu JSON olsun, başka hiçbir metin yazma:
{"verdict":"guvenilir|supheli|riskli|belirsiz","product":"...","seller":"...","headline":"en fazla 80 karakter, Türkçe","summary":"2-3 cümle Türkçe özet","reasons":["..."],"sources":[{"title":"...","url":"https://..."}]}

EKRAN METNİ:
$screenText
""".trimIndent()

    fun analyze(ctx: Context, app: String, screenText: String): JSONObject {
        val key = Prefs.apiKey(ctx)
        require(key.isNotBlank()) { "Uygulamada Claude API anahtarı girilmemiş" }

        val messages = JSONArray().put(
            JSONObject().put("role", "user").put("content", prompt(app, screenText.take(6000)))
        )
        var response: JSONObject
        var rounds = 0
        while (true) {
            response = call(key, messages)
            // Uzun web aramalarında API "pause_turn" ile durabilir; devam ettir
            if (response.optString("stop_reason") == "pause_turn" && rounds++ < 3) {
                messages.put(JSONObject().put("role", "assistant").put("content", response.getJSONArray("content")))
                continue
            }
            break
        }

        val text = StringBuilder()
        val content = response.getJSONArray("content")
        for (i in 0 until content.length()) {
            val block = content.getJSONObject(i)
            if (block.optString("type") == "text") text.append(block.optString("text"))
        }
        val s = text.toString()
        val start = s.indexOf('{'); val end = s.lastIndexOf('}')
        require(start >= 0 && end > start) { "Analiz sonucu okunamadı" }
        return JSONObject(s.substring(start, end + 1))
    }

    private fun call(key: String, messages: JSONArray): JSONObject {
        val body = JSONObject()
            .put("model", MODEL)
            .put("max_tokens", 2000)
            .put("tools", JSONArray().put(
                JSONObject().put("type", WEB_SEARCH_TOOL).put("name", "web_search").put("max_uses", 6)
            ))
            .put("messages", messages)

        val conn = (URL(ENDPOINT).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 15_000
            readTimeout = 120_000
            doOutput = true
            setRequestProperty("content-type", "application/json")
            setRequestProperty("x-api-key", key)
            setRequestProperty("anthropic-version", "2023-06-01")
        }
        conn.outputStream.use { it.write(body.toString().toByteArray()) }
        val code = conn.responseCode
        val raw = (if (code in 200..299) conn.inputStream else conn.errorStream)
            ?.bufferedReader()?.use { it.readText() } ?: ""
        conn.disconnect()
        if (code !in 200..299) throw IllegalStateException("API hatası $code: ${raw.take(300)}")
        return JSONObject(raw)
    }
}
