package com.example.sahteavcisi

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import org.json.JSONObject

object Notifs {
    const val CH_WATCH = "watch"
    const val CH_RESULT = "result"
    const val ID_WATCH = 1
    const val ID_CAPTURE = 2

    fun createChannels(ctx: Context) {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CH_WATCH, ctx.getString(R.string.ch_watch), NotificationManager.IMPORTANCE_MIN)
        )
        nm.createNotificationChannel(
            NotificationChannel(CH_RESULT, ctx.getString(R.string.ch_result), NotificationManager.IMPORTANCE_HIGH)
        )
    }

    fun watching(ctx: Context): Notification =
        NotificationCompat.Builder(ctx, CH_WATCH)
            .setSmallIcon(R.drawable.ic_web)
            .setColor(0xFF0A4FB8.toInt())
            .setContentTitle(ctx.getString(R.string.n_watch_title))
            .setContentText(ctx.getString(R.string.n_watch_text))
            .setOngoing(true)
            .build()

    fun checking(ctx: Context): Notification =
        NotificationCompat.Builder(ctx, CH_WATCH)
            .setSmallIcon(R.drawable.ic_web)
            .setColor(0xFF0A4FB8.toInt())
            .setContentTitle(ctx.getString(R.string.n_checking))
            .setContentText(ctx.getString(R.string.n_checking_text))
            .setProgress(0, 0, true)
            .setOngoing(true)
            .build()

    fun result(ctx: Context, json: JSONObject) {
        History.add(ctx, json)
        val verdict = json.optString("verdict", "belirsiz")
        val levels = json.optJSONObject("levels")
        fun lv(k: String) = levels?.optJSONObject(k)?.optString("verdict") ?: "belirsiz"
        val title = ctx.getString(when {
            lv("site") == "riskli" -> R.string.n_site_risky
            lv("platform") == "riskli" -> R.string.n_platform_risky
            lv("satici") == "riskli" -> R.string.n_seller_risky
            lv("urun") == "riskli" -> R.string.n_product_risky
            lv("satici") == "supheli" -> R.string.n_seller_susp
            lv("urun") == "supheli" -> R.string.n_product_susp
            lv("site") == "supheli" -> R.string.n_site_susp
            lv("kaynak") == "supheli" -> R.string.n_dropship
            verdict == "riskli" -> R.string.n_product_risky
            verdict == "supheli" -> R.string.n_product_susp
            verdict == "guvenilir" -> R.string.n_clean
            else -> R.string.n_unknown
        })
        val headline = json.optString("headline")
        val summary = json.optString("summary")
        val open = Intent(ctx, DetailActivity::class.java)
            .putExtra(DetailActivity.EXTRA_JSON, json.toString())
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        val pi = PendingIntent.getActivity(
            ctx, System.currentTimeMillis().toInt(), open,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val n = NotificationCompat.Builder(ctx, CH_RESULT)
            .setSmallIcon(R.drawable.ic_web)
            .setColor(0xFF0A4FB8.toInt())
            .setContentTitle(title)
            .setContentText(headline.ifBlank { ctx.getString(R.string.n_tap) })
            .setStyle(NotificationCompat.BigTextStyle().bigText(summary + "\n\n" + ctx.getString(R.string.n_tap_sources)))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(pi)
            .setAutoCancel(true)
            .build()
        ctx.getSystemService(NotificationManager::class.java)
            .notify(System.currentTimeMillis().toInt(), n)
    }

    /** Bilgi bildirimi (ör. ekranda ürün yok) — hata değil, nötr renk. */
    fun info(ctx: Context, title: String, msg: String) {
        val n = NotificationCompat.Builder(ctx, CH_RESULT)
            .setSmallIcon(R.drawable.ic_web)
            .setColor(0xFF0A4FB8.toInt())
            .setContentTitle(title)
            .setContentText(msg)
            .setStyle(NotificationCompat.BigTextStyle().bigText(msg))
            .setAutoCancel(true)
            .build()
        ctx.getSystemService(NotificationManager::class.java)
            .notify(System.currentTimeMillis().toInt(), n)
    }

    fun error(ctx: Context, msg: String) {
        val n = NotificationCompat.Builder(ctx, CH_RESULT)
            .setSmallIcon(R.drawable.ic_web)
            .setColor(0xFFB64A3A.toInt())
            .setContentTitle(ctx.getString(R.string.n_error_title))
            .setContentText(msg)
            .setStyle(NotificationCompat.BigTextStyle().bigText(msg))
            .setAutoCancel(true)
            .build()
        ctx.getSystemService(NotificationManager::class.java)
            .notify(System.currentTimeMillis().toInt(), n)
    }
}
