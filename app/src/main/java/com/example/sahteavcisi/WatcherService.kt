package com.example.sahteavcisi

import android.app.Service
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Ön plandaki uygulamayı izler; hedef bir alışveriş uygulaması açıkken 🕸️ Web düğmesini gösterir.
 *
 * Pil: Android'de "şu uygulama açıldı" diye haber veren (push) bir public API yok,
 * o yüzden sorgulama (polling) yapıyoruz. Masrafı düşük tutmak için:
 *  - Ekran kapalıyken sorgulama tamamen durur (SCREEN_OFF/ON yayınları).
 *  - queryEvents sadece son birkaç saniyelik olayları okur; çok ucuz bir sistem çağrısı.
 *  - Hedef uygulama açık değilken aralık uzar (adaptive interval).
 */
class WatcherService : Service() {

    companion object {
        fun start(ctx: Context) =
            ctx.startForegroundService(Intent(ctx, WatcherService::class.java))
        fun stop(ctx: Context) =
            ctx.stopService(Intent(ctx, WatcherService::class.java))
        @Volatile var running = false
    }

    private val handler = Handler(Looper.getMainLooper())
    private lateinit var web: WebButton
    private var foregroundPkg: String? = null
    private var foregroundCls: String? = null

    private val poll = object : Runnable {
        override fun run() {
            check()
            val inTarget = foregroundPkg in TARGET_APPS
            handler.postDelayed(this, if (inTarget) 1000L else 2000L)
        }
    }

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            when (i.action) {
                Intent.ACTION_SCREEN_OFF -> { handler.removeCallbacks(poll); web.hide() }
                Intent.ACTION_SCREEN_ON -> { handler.removeCallbacks(poll); handler.post(poll) }
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        running = true
        Notifs.createChannels(this)
        ServiceCompat.startForeground(
            this, Notifs.ID_WATCH, Notifs.watching(this),
            if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0
        )
        web = WebButton(this) { onWebTap() }
        ContextCompat.registerReceiver(this, screenReceiver, IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_OFF); addAction(Intent.ACTION_SCREEN_ON)
        }, ContextCompat.RECEIVER_NOT_EXPORTED)
        if (getSystemService(PowerManager::class.java).isInteractive) handler.post(poll)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int) = START_STICKY

    private fun check() {
        latestResumed()?.let { (p, c) ->
            if (p != packageName) {
                foregroundPkg = p; foregroundCls = c
                if (p in TARGET_APPS && c != null) ScreenLog.add(this, p, c)
            }
        }
        val pkg = foregroundPkg
        val screenOk = PRODUCT_SCREENS[pkg]?.let { re -> foregroundCls?.let { re.containsMatchIn(it) } ?: true } ?: true
        if (AppState.busy || pkg !in TARGET_APPS || !screenOk) {
            web.hide()
        } else {
            AppState.lastTarget = pkg
            web.show()
        }
    }

    /** Son 10 sn içinde ön plana gelen son activity'nin paketi ve ekran (sınıf) adı; olay yoksa null. */
    private fun latestResumed(): Pair<String, String?>? {
        val usm = getSystemService(UsageStatsManager::class.java)
        val end = System.currentTimeMillis()
        val events = usm.queryEvents(end - 10_000, end)
        val e = UsageEvents.Event()
        var last: Pair<String, String?>? = null
        while (events.hasNextEvent()) {
            events.getNextEvent(e)
            if (e.eventType == UsageEvents.Event.ACTIVITY_RESUMED) last = e.packageName to e.className
        }
        return last
    }

    private fun onWebTap() {
        AppState.busy = true
        web.hide()   // 🕸️ Web ekran görüntüsüne girmesin
        startActivity(
            Intent(this, CaptureActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        )
    }

    override fun onDestroy() {
        running = false
        handler.removeCallbacks(poll)
        runCatching { unregisterReceiver(screenReceiver) }
        web.hide()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
