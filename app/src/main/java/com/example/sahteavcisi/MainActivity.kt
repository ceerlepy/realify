package com.example.sahteavcisi

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.text.InputType
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

class MainActivity : Activity() {
    private lateinit var status: TextView
    private lateinit var toggle: Button

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Notifs.createChannels(this)
        val pad = dp(16)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad, pad, pad)
        }
        fun button(label: String, onClick: () -> Unit) =
            Button(this).apply { text = label; setOnClickListener { onClick() } }.also { root.addView(it) }

        root.addView(TextView(this).apply {
            text = "Alışveriş uygulamasında ürüne bakarken sağ üstteki 🛡️ baloncuğuna dokun; " +
                "ürün ve satıcı Reddit, Trustpilot, Google ve diğer kaynaklarda kontrol edilsin."
            textSize = 15f
            setPadding(0, 0, 0, pad)
        })
        status = TextView(this).apply { textSize = 14f; setPadding(0, 0, 0, pad) }
        root.addView(status)

        val keyInput = EditText(this).apply {
            hint = "Claude API anahtarı (sk-ant-…)"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            setText(Prefs.apiKey(this@MainActivity))
        }
        root.addView(keyInput)
        button("Anahtarı kaydet") { Prefs.setApiKey(this, keyInput.text.toString()); refresh() }

        button("1. Kullanım erişimi izni ver") {
            startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS))
        }
        button("2. Diğer uygulamaların üzerinde gösterme izni ver") {
            startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
        }
        button("3. Bildirim izni ver") {
            if (Build.VERSION.SDK_INT >= 33)
                requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        }
        button("4. Pil optimizasyonundan muaf tut (önerilir)") {
            startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
        }
        toggle = button("Korumayı başlat") {
            if (WatcherService.running) WatcherService.stop(this) else WatcherService.start(this)
            toggle.postDelayed({ refresh() }, 300)
        }
        setContentView(ScrollView(this).apply { fitsSystemWindows = true; addView(root) })
    }

    override fun onResume() { super.onResume(); refresh() }

    override fun onRequestPermissionsResult(rc: Int, p: Array<out String>, g: IntArray) {
        super.onRequestPermissionsResult(rc, p, g); refresh()
    }

    private fun refresh() {
        fun mark(ok: Boolean) = if (ok) "✅" else "❌"
        val notif = Build.VERSION.SDK_INT < 33 ||
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        val battery = getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)
        status.text = """
            ${mark(Prefs.apiKey(this).isNotBlank())} API anahtarı
            ${mark(Perms.usageAccess(this))} Kullanım erişimi
            ${mark(Perms.overlay(this))} Üstte gösterme
            ${mark(notif)} Bildirimler
            ${mark(battery)} Pil muafiyeti
            Koruma: ${if (WatcherService.running) "AÇIK" else "kapalı"}
        """.trimIndent()
        toggle.text = if (WatcherService.running) "Korumayı durdur" else "Korumayı başlat"
        toggle.isEnabled = Perms.usageAccess(this) && Perms.overlay(this)
    }
}
