package com.example.sahteavcisi

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.text.format.DateUtils
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.KeyboardArrowRight
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.material3.OutlinedTextField
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.sahteavcisi.ui.Border
import com.example.sahteavcisi.ui.Brand
import com.example.sahteavcisi.ui.Brand2
import com.example.sahteavcisi.ui.BrandDeep
import com.example.sahteavcisi.ui.Card
import com.example.sahteavcisi.ui.Chip
import com.example.sahteavcisi.ui.Ink
import com.example.sahteavcisi.ui.Logo
import com.example.sahteavcisi.ui.Muted
import com.example.sahteavcisi.ui.PaleBrand
import com.example.sahteavcisi.ui.PaleSignalGreen
import com.example.sahteavcisi.ui.RealifyTheme
import com.example.sahteavcisi.ui.SectionTitle
import com.example.sahteavcisi.ui.SignalGreen
import com.example.sahteavcisi.ui.verdictStyle
import org.json.JSONObject

class MainActivity : ComponentActivity() {
    // onResume'da artar; Compose izinleri ve geçmişi yeniden okur
    private var tick by mutableIntStateOf(0)

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        Notifs.createChannels(this)
        setContent { RealifyTheme { Home(tick) } }
    }

    override fun onResume() { super.onResume(); tick++ }

    private data class Step(val title: String, val hint: String, val ok: Boolean, val optional: Boolean, val action: () -> Unit)

    private fun steps(): List<Step> {
        val notif = Build.VERSION.SDK_INT < 33 ||
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        val battery = getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)
        return listOf(
            Step(getString(R.string.step_usage_title), getString(R.string.step_usage_hint), Perms.usageAccess(this), false) {
                startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS))
            },
            Step(getString(R.string.step_overlay_title), getString(R.string.step_overlay_hint), Perms.overlay(this), false) {
                startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
            },
            Step(getString(R.string.step_notif_title), getString(R.string.step_notif_hint), notif, false) {
                if (Build.VERSION.SDK_INT >= 33) requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
            },
            Step(getString(R.string.step_battery_title), getString(R.string.step_battery_hint), battery, true) {
                startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
            },
        )
    }

    @Composable
    private fun Home(tick: Int) {
        // tick'i okumak bu fonksiyonu onResume'da yeniden çalıştırır
        val t = tick
        val steps = steps()
        val ready = steps.filter { !it.optional }.all { it.ok }
        val running = WatcherService.running
        val history = History.list(this)
        val quota = History.quotaToday(this)

        LazyColumn(
            Modifier
                .fillMaxSize()
                .background(com.example.sahteavcisi.ui.Bg)
                .systemBarsPadding()
                .padding(horizontal = 18.dp),
        ) {
            item(key = "header$t") { Header() }
            item { Hero(running, ready, quota) }
            item { SectionTitle(stringResource(R.string.section_link)) }
            item { LinkBox() }

            if (!ready || steps.any { !it.ok }) {
                item { SectionTitle(stringResource(R.string.section_setup)) }
                item {
                    Card {
                        steps.forEachIndexed { i, s ->
                            StepRow(i + 1, s)
                            if (i < steps.lastIndex) Divider()
                        }
                    }
                }
            }

            item { SectionTitle(stringResource(R.string.section_recent)) }
            if (history.isEmpty()) {
                item {
                    Card {
                        Text(stringResource(R.string.empty_title), fontWeight = FontWeight.Bold, color = Ink)
                        Spacer(Modifier.height(4.dp))
                        Text(
                            stringResource(R.string.empty_text),
                            color = Muted, style = androidx.compose.material3.MaterialTheme.typography.bodyMedium,
                        )
                    }
                }
            } else {
                item {
                    Card(Modifier) {
                        history.take(10).forEachIndexed { i, h ->
                            HistoryRow(h)
                            if (i < minOf(history.size, 10) - 1) Divider()
                        }
                    }
                }
            }

            // Tanı: hedef uygulamalarda görülen ekran adları (🕸️ Web'i sadece ürün ekranında göstermek için)
            item { SectionTitle(stringResource(R.string.section_diag)) }
            item { Diag() }

            item { SectionTitle(stringResource(R.string.section_how)) }
            item {
                Card {
                    HowRow("1", stringResource(R.string.how1_title), stringResource(R.string.how1_text))
                    HowRow("2", stringResource(R.string.how2_title), stringResource(R.string.how2_text))
                    HowRow("3", stringResource(R.string.how3_title), stringResource(R.string.how3_text))
                    HowRow("★", stringResource(R.string.how4_title), stringResource(R.string.how4_text))
                }
            }
            item {
                Text(
                    stringResource(R.string.disclaimer),
                    color = Muted, fontSize = 11.sp, lineHeight = 15.sp,
                    modifier = Modifier.padding(start = 4.dp, end = 4.dp, top = 14.dp, bottom = 28.dp),
                )
            }
        }
    }

    @Composable
    private fun Diag() {
        var shown by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(ScreenLog.list(this@MainActivity)) }
        Card {
            Text(stringResource(R.string.diag_text), color = Muted, fontSize = 13.sp, lineHeight = 18.sp)
            Spacer(Modifier.height(8.dp))
            if (shown.isEmpty()) {
                Text(stringResource(R.string.diag_empty), color = Ink, fontSize = 13.sp)
            } else {
                shown.take(15).forEach { Text(it, color = Ink, fontSize = 12.sp, lineHeight = 16.sp) }
                Spacer(Modifier.height(8.dp))
                Row {
                    androidx.compose.material3.TextButton(onClick = {
                        val cm = getSystemService(android.content.ClipboardManager::class.java)
                        cm.setPrimaryClip(android.content.ClipData.newPlainText("realify-screens", shown.joinToString("\n")))
                        android.widget.Toast.makeText(this@MainActivity, getString(R.string.diag_copied), android.widget.Toast.LENGTH_SHORT).show()
                    }) { Text(stringResource(R.string.diag_copy)) }
                    androidx.compose.material3.TextButton(onClick = { ScreenLog.clear(this@MainActivity); shown = emptyList() }) {
                        Text(stringResource(R.string.diag_clear))
                    }
                }
            }
        }
    }

    @Composable
    private fun Header() {
        Row(Modifier.padding(top = 14.dp, bottom = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            Logo(44.dp)
            Spacer(Modifier.width(12.dp))
            Column {
                Text("Realify", style = androidx.compose.material3.MaterialTheme.typography.titleLarge, color = Ink)
                Text(stringResource(R.string.tagline), color = Muted, fontSize = 13.sp)
            }
        }
    }

    @Composable
    private fun Hero(running: Boolean, ready: Boolean, quota: Pair<Int, Int>?) {
        Column(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(18.dp))
                .background(Brush.linearGradient(listOf(Brand2, BrandDeep)))
                .padding(18.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    Modifier.size(10.dp).clip(CircleShape)
                        .background(if (running) Color(0xFF7CE3A8) else Color(0x66FFFFFF)),
                )
                Spacer(Modifier.width(8.dp))
                Text(
                    stringResource(if (running) R.string.status_on else R.string.status_off),
                    color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.8.sp,
                )
                Spacer(Modifier.weight(1f))
                quota?.let { (u, m) ->
                    Text(stringResource(R.string.quota_today, u, m), color = Color(0xCCFFFFFF), fontSize = 11.sp, fontWeight = FontWeight.Bold)
                }
            }
            Spacer(Modifier.height(10.dp))
            Text(
                when {
                    running -> stringResource(R.string.hero_running)
                    ready -> stringResource(R.string.hero_ready)
                    else -> stringResource(R.string.hero_setup)
                },
                color = Color.White, fontSize = 19.sp, fontWeight = FontWeight.Black, lineHeight = 24.sp,
            )
            Spacer(Modifier.height(4.dp))
            Text(
                stringResource(R.string.hero_apps),
                color = Color(0xCCFFFFFF), fontSize = 13.sp,
            )
            Spacer(Modifier.height(14.dp))
            Button(
                onClick = {
                    if (running) WatcherService.stop(this@MainActivity) else WatcherService.start(this@MainActivity)
                    window.decorView.postDelayed({ tick++ }, 300)
                },
                enabled = ready,
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = Color.White, contentColor = Brand,
                    disabledContainerColor = Color(0x33FFFFFF), disabledContentColor = Color(0x99FFFFFF),
                ),
                modifier = Modifier.fillMaxWidth().height(48.dp),
            ) {
                Text(stringResource(if (running) R.string.btn_stop else R.string.btn_start), fontWeight = FontWeight.Bold, fontSize = 15.sp)
            }
        }
    }

    @Composable
    private fun LinkBox() {
        var text by remember { mutableStateOf("") }
        val ok = Links.find(text) != null
        Card {
            OutlinedTextField(
                value = text,
                onValueChange = { text = it },
                placeholder = { Text(stringResource(R.string.link_hint), fontSize = 13.sp) },
                singleLine = true,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(10.dp))
            Button(
                onClick = {
                    startActivity(Intent(this@MainActivity, LinkCheckActivity::class.java)
                        .putExtra(LinkCheckActivity.EXTRA_LINK, text))
                    text = ""
                },
                enabled = ok,
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(containerColor = Brand),
                modifier = Modifier.fillMaxWidth().height(46.dp),
            ) { Text(stringResource(R.string.link_button), fontWeight = FontWeight.Bold) }
            Spacer(Modifier.height(8.dp))
            Text(stringResource(R.string.link_tip), color = Muted, fontSize = 12.sp, lineHeight = 16.sp)
        }
    }

    @Composable
    private fun StepRow(n: Int, s: Step) {
        Row(
            Modifier.fillMaxWidth().clickable(enabled = !s.ok) { s.action() }.padding(vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                Modifier.size(28.dp).clip(CircleShape).background(if (s.ok) PaleSignalGreen else PaleBrand),
                contentAlignment = Alignment.Center,
            ) {
                if (s.ok) Icon(Icons.Filled.Check, null, tint = SignalGreen, modifier = Modifier.size(16.dp))
                else Text("$n", color = Brand, fontWeight = FontWeight.Black, fontSize = 13.sp)
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(s.title, color = Ink, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                Text(s.hint, color = Muted, fontSize = 12.sp, lineHeight = 16.sp)
            }
            Spacer(Modifier.width(8.dp))
            if (s.ok) Chip(stringResource(R.string.chip_done), SignalGreen, PaleSignalGreen)
            else Chip(stringResource(R.string.chip_grant), Brand, PaleBrand)
        }
    }

    @Composable
    private fun HistoryRow(h: JSONObject) {
        val st = verdictStyle(h.optString("verdict"))
        val ts = h.optLong("ts", 0L)
        val sub = listOf(h.optString("seller"), h.optString("app"))
            .filter { it.isNotBlank() }.joinToString(" · ") +
            (if (ts > 0) " · " + DateUtils.getRelativeTimeSpanString(ts) else "")
        Row(
            Modifier.fillMaxWidth().clickable {
                startActivity(Intent(this@MainActivity, DetailActivity::class.java)
                    .putExtra(DetailActivity.EXTRA_JSON, h.toString()))
            }.padding(vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(
                    h.optString("product").ifBlank { stringResource(R.string.unknown_product) },
                    color = Ink, fontWeight = FontWeight.Bold, fontSize = 14.sp,
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                Text(sub, color = Muted, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Spacer(Modifier.width(8.dp))
            Chip(stringResource(st.short), st.fg, st.bg)
            Icon(Icons.Filled.KeyboardArrowRight, null, tint = Muted, modifier = Modifier.size(20.dp))
        }
    }

    @Composable
    private fun HowRow(n: String, title: String, text: String) {
        Row(Modifier.padding(vertical = 6.dp)) {
            Box(
                Modifier.size(22.dp).clip(CircleShape).background(PaleBrand),
                contentAlignment = Alignment.Center,
            ) { Text(n, color = Brand, fontWeight = FontWeight.Black, fontSize = 11.sp) }
            Spacer(Modifier.width(10.dp))
            Column {
                Text(title, color = Ink, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                Text(text, color = Muted, fontSize = 12.sp, lineHeight = 16.sp)
            }
        }
    }

    @Composable
    private fun Divider() {
        Box(Modifier.fillMaxWidth().height(1.dp).background(Border))
    }
}
