package com.example.sahteavcisi

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.sahteavcisi.ui.Bg
import com.example.sahteavcisi.ui.Border
import com.example.sahteavcisi.ui.Brand
import com.example.sahteavcisi.ui.Card
import com.example.sahteavcisi.ui.Chip
import com.example.sahteavcisi.ui.Ink
import com.example.sahteavcisi.ui.Logo
import com.example.sahteavcisi.ui.Muted
import com.example.sahteavcisi.ui.Neutral
import com.example.sahteavcisi.ui.Orange
import com.example.sahteavcisi.ui.PaleBrand
import com.example.sahteavcisi.ui.PaleOrange
import com.example.sahteavcisi.ui.RealifyTheme
import com.example.sahteavcisi.ui.SectionTitle
import com.example.sahteavcisi.ui.verdictStyle
import org.json.JSONObject

class DetailActivity : ComponentActivity() {
    companion object { const val EXTRA_JSON = "json" }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val json = runCatching { JSONObject(intent.getStringExtra(EXTRA_JSON) ?: "{}") }.getOrDefault(JSONObject())
        setContent { RealifyTheme { Screen(json) } }
    }

    @Composable
    private fun Screen(j: JSONObject) {
        Column(Modifier.fillMaxSize().background(Bg).systemBarsPadding()) {
            // Üst çubuk: geri + logo
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                IconButton(onClick = { finish() }) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.back), tint = Ink)
                }
                Logo(30.dp)
                Spacer(Modifier.width(10.dp))
                Text(stringResource(R.string.detail_title), color = Ink, fontWeight = FontWeight.Bold, fontSize = 17.sp)
            }

            Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 18.dp)) {
                Hero(j)

                // Link gerekiyorsa (ekranda site adresi / satıcı yok): kullanıcıyı Paylaş'a yönlendir
                if (j.optJSONObject("meta")?.optBoolean("needLink") == true) {
                    Spacer(Modifier.height(12.dp))
                    Column(
                        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(PaleBrand).padding(14.dp),
                    ) {
                        Text(stringResource(R.string.needlink_title), color = Brand, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                        Spacer(Modifier.height(4.dp))
                        Text(stringResource(R.string.needlink_text), color = Ink, fontSize = 13.sp, lineHeight = 18.sp)
                    }
                }

                SectionTitle(stringResource(R.string.section_listing))
                Card {
                    InfoRow(stringResource(R.string.label_product), j.optString("product").ifBlank { "—" })
                    InfoRow(stringResource(R.string.label_seller), j.optString("seller").ifBlank { "—" })
                    j.optString("price").takeIf { it.isNotBlank() }?.let { InfoRow(stringResource(R.string.label_price), it) }
                    j.optString("domain").takeIf { it.isNotBlank() }?.let { InfoRow(stringResource(R.string.label_site), it) }
                    InfoRow(stringResource(R.string.label_app), j.optString("app").ifBlank { "—" })
                }

                j.optJSONObject("levels")?.let { lv ->
                    SectionTitle(stringResource(R.string.section_layers))
                    Card {
                        val rows = listOf(
                            "site" to stringResource(R.string.label_site),
                            "urun" to stringResource(R.string.label_product),
                            "satici" to stringResource(R.string.label_seller),
                            "kaynak" to stringResource(R.string.label_origin),
                            "gorsel" to stringResource(R.string.label_images),
                            "platform" to stringResource(R.string.label_platform),
                        ).filter { lv.optJSONObject(it.first) != null }
                        rows.forEachIndexed { i, (k, name) ->
                            val o = lv.optJSONObject(k) ?: return@forEachIndexed
                            LevelRow(name, o.optString("verdict"), o.optString("note"))
                            if (i < rows.lastIndex) Line()
                        }
                    }
                }

                // Site kontrolünün ölçülmüş verileri
                j.optJSONObject("checks")?.optJSONObject("site")?.let { s ->
                    SectionTitle(stringResource(R.string.section_site))
                    Card {
                        InfoRow(stringResource(R.string.label_site), s.optString("domain"))
                        InfoRow(stringResource(R.string.site_registered), s.optString("registered").takeIf { it.isNotBlank() && it != "null" } ?: "—")
                        val b = s.optString("radarBucket")
                        InfoRow("Radar", when {
                            b.isBlank() || b == "null" -> "—"
                            b.startsWith(">") -> stringResource(R.string.site_radar_out)
                            else -> stringResource(R.string.site_radar_in, b)
                        })
                        val tp = s.optJSONObject("trustpilot")
                        if (tp != null) {
                            val url = tp.optString("url")
                            Row(Modifier.fillMaxWidth().clickable { runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } }) {
                                InfoRow("Trustpilot", if (tp.isNull("score")) stringResource(R.string.site_tp_open) else "${tp.optDouble("score")}/5 ↗")
                            }
                        } else InfoRow("Trustpilot", stringResource(R.string.site_tp_none))
                        s.optJSONObject("scan")?.let { sc ->
                            InfoRow("URL Scanner", when {
                                sc.optBoolean("malicious") -> stringResource(R.string.site_scan_bad)
                                sc.optBoolean("scanned") -> stringResource(R.string.site_scan_ok)
                                else -> stringResource(R.string.site_scan_pending)
                            })
                        }
                    }
                }

                // Dropshipping eşleşmesi: AliExpress'teki aynı ürün
                j.optJSONObject("checks")?.optJSONObject("origin")?.takeIf { it.optBoolean("match") }?.let { o ->
                    SectionTitle(stringResource(R.string.section_origin))
                    Card {
                        Text(stringResource(R.string.origin_text), color = Ink, fontSize = 14.sp, lineHeight = 19.sp)
                        o.optString("priceText").takeIf { it.isNotBlank() }?.let {
                            InfoRow("AliExpress", stringResource(R.string.origin_from, it.removeSuffix("+")))
                        }
                        val url = o.optString("url")
                        if (url.isNotBlank()) {
                            Text(
                                stringResource(R.string.origin_open), color = Brand, fontWeight = FontWeight.Bold, fontSize = 14.sp,
                                modifier = Modifier.padding(top = 6.dp).clickable { runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } },
                            )
                        }
                    }
                }

                val reasons = j.optJSONArray("reasons")
                if (reasons != null && reasons.length() > 0) {
                    SectionTitle(stringResource(R.string.section_reasons))
                    Card {
                        for (i in 0 until reasons.length()) {
                            ReasonRow(reasons.optString(i))
                            if (i < reasons.length() - 1) Line()
                        }
                    }
                }

                val sources = j.optJSONArray("sources")
                SectionTitle(stringResource(R.string.section_sources))
                Card {
                    if (sources == null || sources.length() == 0) {
                        Text(
                            stringResource(R.string.no_sources),
                            color = Muted, fontSize = 13.sp, lineHeight = 18.sp,
                        )
                    } else {
                        for (i in 0 until sources.length()) {
                            val s = sources.optJSONObject(i) ?: continue
                            SourceRow(s)
                            if (i < sources.length() - 1) Line()
                        }
                    }
                }

                j.optJSONObject("meta")?.let { m ->
                    SectionTitle(stringResource(R.string.section_tech))
                    Card {
                        val neurons = m.optDouble("neurons", 0.0)
                        Meta("Workers AI", stringResource(R.string.tech_neurons, "%.0f".format(neurons)) + (if (m.optBoolean("neuronsEstimated")) stringResource(R.string.tech_estimated) else ""))
                        Meta("Tavily", stringResource(R.string.tech_tavily_val, m.optInt("tavilyQueries"), m.optInt("tavilyResults"), m.optInt("pagesRead")))
                        Meta(stringResource(R.string.tech_seller_sources), "${m.optInt("sellerSources")}")
                        Meta(stringResource(R.string.tech_vision), "${m.optInt("visionCalls")}")
                        if (m.optBoolean("siteCached")) Meta(stringResource(R.string.tech_cache), stringResource(R.string.tech_cache_val))
                        Meta(stringResource(R.string.tech_today), stringResource(R.string.tech_today_val, m.optInt("checksToday"), m.optInt("dailyLimit")))
                        Meta(stringResource(R.string.tech_time), stringResource(R.string.tech_time_val, "%.1f".format(m.optLong("ms") / 1000.0)))
                    }
                }

                Text(
                    stringResource(R.string.disclaimer),
                    color = Muted, fontSize = 11.sp, lineHeight = 15.sp,
                    modifier = Modifier.padding(start = 4.dp, end = 4.dp, top = 14.dp, bottom = 28.dp),
                )
            }
        }
    }

    private fun icon(v: String): ImageVector = when (v) {
        "riskli", "supheli" -> Icons.Filled.Warning
        "guvenilir" -> Icons.Filled.CheckCircle
        else -> Icons.Filled.Info
    }

    @Composable
    private fun Hero(j: JSONObject) {
        val v = j.optString("verdict")
        val st = verdictStyle(v)
        Column(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(st.bg).padding(18.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(icon(v), null, tint = st.fg, modifier = Modifier.size(26.dp))
                Spacer(Modifier.width(10.dp))
                Text(stringResource(st.label).uppercase(), color = st.fg, fontSize = 22.sp, fontWeight = FontWeight.Black)
            }
            j.optString("headline").takeIf { it.isNotBlank() }?.let {
                Spacer(Modifier.height(8.dp))
                Text(it, color = Ink, fontSize = 16.sp, fontWeight = FontWeight.Bold, lineHeight = 21.sp)
            }
            j.optString("summary").takeIf { it.isNotBlank() }?.let {
                Spacer(Modifier.height(6.dp))
                Text(it, color = Ink, fontSize = 14.sp, lineHeight = 20.sp)
            }
        }
    }

    @Composable
    private fun InfoRow(label: String, value: String) {
        Row(Modifier.padding(vertical = 5.dp)) {
            Text(label, color = Muted, fontSize = 13.sp, modifier = Modifier.width(84.dp))
            Text(value, color = Ink, fontSize = 14.sp, fontWeight = FontWeight.Bold)
        }
    }

    @Composable
    private fun LevelRow(name: String, verdict: String, note: String) {
        val st = verdictStyle(verdict)
        Column(Modifier.padding(vertical = 10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(8.dp).clip(CircleShape).background(st.fg))
                Spacer(Modifier.width(8.dp))
                Text(name, color = Ink, fontWeight = FontWeight.Bold, fontSize = 15.sp, modifier = Modifier.weight(1f))
                Chip(stringResource(st.short), st.fg, st.bg)
            }
            if (note.isNotBlank()) {
                Spacer(Modifier.height(4.dp))
                Text(note, color = Muted, fontSize = 13.sp, lineHeight = 18.sp, modifier = Modifier.padding(start = 16.dp))
            }
        }
    }

    @Composable
    private fun ReasonRow(raw: String) {
        val m = Regex("^\\s*\\[([^\\]]+)\\]\\s*").find(raw)
        val tag = m?.groupValues?.get(1)?.lowercase() ?: ""
        val text = if (m != null) raw.substring(m.range.last + 1) else raw
        Column(Modifier.padding(vertical = 8.dp)) {
            when {
                tag.startsWith("screen") || tag.startsWith("ekran") -> Chip(stringResource(R.string.tag_screen), Brand, PaleBrand)
                tag.startsWith("seller") || tag.startsWith("satıcı") || tag.startsWith("satici") -> Chip(stringResource(R.string.tag_seller), Orange, PaleOrange)
                tag.isNotBlank() -> Chip(stringResource(R.string.tag_general), Muted, Neutral)
            }
            if (tag.isNotBlank()) Spacer(Modifier.height(5.dp))
            Text(text, color = Ink, fontSize = 14.sp, lineHeight = 19.sp)
        }
    }

    @Composable
    private fun SourceRow(s: JSONObject) {
        val url = s.optString("url")
        val host = runCatching { Uri.parse(url).host?.removePrefix("www.") }.getOrNull() ?: url
        Row(
            Modifier.fillMaxWidth()
                .clickable { runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } }
                .padding(vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(
                    s.optString("title", url), color = Brand, fontSize = 14.sp, fontWeight = FontWeight.Bold,
                    maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
                Text(host, color = Muted, fontSize = 12.sp)
            }
            Spacer(Modifier.width(8.dp))
            if (s.optBoolean("aboutSeller")) Chip(stringResource(R.string.chip_this_seller), Orange, PaleOrange)
            else Chip(stringResource(R.string.chip_general), Muted, Neutral)
        }
    }

    @Composable
    private fun Meta(label: String, value: String) {
        Row(Modifier.padding(vertical = 3.dp)) {
            Text(label, color = Muted, fontSize = 12.sp, modifier = Modifier.weight(1f))
            Text(value, color = Ink, fontSize = 12.sp, fontWeight = FontWeight.Bold)
        }
    }

    @Composable
    private fun Line() {
        Box(Modifier.fillMaxWidth().height(1.dp).background(Border))
    }
}
