package com.example.sahteavcisi

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import org.json.JSONObject

class DetailActivity : Activity() {
    companion object { const val EXTRA_JSON = "json" }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val json = JSONObject(intent.getStringExtra(EXTRA_JSON) ?: "{}")
        val pad = dp(16)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setPadding(pad, pad, pad, pad)
        }
        fun text(s: String, size: Float = 15f, color: Int? = null, bold: Boolean = false) =
            TextView(this).apply {
                text = s; textSize = size; setPadding(0, dp(4), 0, dp(8))
                color?.let { setTextColor(it) }
                if (bold) setTypeface(typeface, android.graphics.Typeface.BOLD)
            }.also { root.addView(it) }

        val (label, color) = when (json.optString("verdict")) {
            "riskli" -> "RİSKLİ" to Color.rgb(198, 40, 40)
            "supheli" -> "ŞÜPHELİ" to Color.rgb(239, 108, 0)
            "guvenilir" -> "SORUN BULUNAMADI" to Color.rgb(46, 125, 50)
            else -> "BELİRSİZ" to Color.DKGRAY
        }
        title = "Kontrol sonucu"
        text(label, 22f, color, bold = true)
        json.optString("product").takeIf { it.isNotBlank() }?.let { text("Ürün: $it") }
        json.optString("seller").takeIf { it.isNotBlank() }?.let { text("Satıcı: $it") }
        text(json.optString("summary"), 16f)

        json.optJSONObject("levels")?.let { lv ->
            text("Katmanlar", 17f, bold = true)
            for ((key, name) in listOf("urun" to "Ürün", "satici" to "Satıcı", "platform" to "Platform")) {
                val o = lv.optJSONObject(key) ?: continue
                val (mark, c) = when (o.optString("verdict")) {
                    "riskli" -> "⛔ Riskli" to Color.rgb(198, 40, 40)
                    "supheli" -> "🟠 Şüpheli" to Color.rgb(239, 108, 0)
                    "guvenilir" -> "✅ Sorun yok" to Color.rgb(46, 125, 50)
                    else -> "➖ Belirsiz" to Color.DKGRAY
                }
                val note = o.optString("note").takeIf { it.isNotBlank() }?.let { " — $it" } ?: ""
                text("$name: $mark$note", 15f, c)
            }
        }

        json.optJSONArray("reasons")?.let { arr ->
            if (arr.length() > 0) text("Neden?", 17f, bold = true)
            for (i in 0 until arr.length()) text("• " + arr.optString(i))
        }
        json.optJSONArray("sources")?.let { arr ->
            if (arr.length() > 0) text("Kaynaklar", 17f, bold = true)
            for (i in 0 until arr.length()) {
                val src = arr.optJSONObject(i) ?: continue
                val url = src.optString("url")
                text("🔗 " + src.optString("title", url), 15f, Color.rgb(21, 101, 192)).setOnClickListener {
                    runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
                }
            }
        }
        text("Bu otomatik bir değerlendirmedir; kaynakları kendin de kontrol et.", 12f, Color.GRAY)
        setContentView(ScrollView(this).apply { fitsSystemWindows = true; addView(root) })
    }
}
