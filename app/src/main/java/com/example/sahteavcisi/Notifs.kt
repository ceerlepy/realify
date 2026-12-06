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
            NotificationChannel(CH_WATCH, "Arka plan koruması", NotificationManager.IMPORTANCE_MIN)
        )
        nm.createNotificationChannel(
            NotificationChannel(CH_RESULT, "Ürün kontrol sonuçları", NotificationManager.IMPORTANCE_HIGH)
        )
    }

    fun watching(ctx: Context): Notification =
        NotificationCompat.Builder(ctx, CH_WATCH)
            .setSmallIcon(R.drawable.ic_web)
            .setContentTitle("Realify açık")
            .setContentText("Alışveriş uygulamalarında kontrol baloncuğu gösterilecek")
            .setOngoing(true)
            .build()

    fun checking(ctx: Context): Notification =
        NotificationCompat.Builder(ctx, CH_WATCH)
            .setSmallIcon(R.drawable.ic_web)
            .setColor(0xFF0A4FB8.toInt())
            .setContentTitle("Ürün kontrol ediliyor…")
            .setContentText("Yorumlar ve şikâyetler taranıyor")
            .setProgress(0, 0, true)
            .setOngoing(true)
            .build()

    fun result(ctx: Context, json: JSONObject) {
        History.add(ctx, json)
        val verdict = json.optString("verdict", "belirsiz")
        val levels = json.optJSONObject("levels")
        fun lv(k: String) = levels?.optJSONObject(k)?.optString("verdict") ?: "belirsiz"
        val title = when {
            lv("platform") == "riskli" -> "⛔ Dikkat: bu site/platform riskli görünüyor"
            lv("satici") == "riskli" -> "⚠️ Dikkat: satıcı riskli görünüyor"
            lv("urun") == "riskli" -> "⚠️ Dikkat: ürün sahte olabilir"
            lv("satici") == "supheli" -> "🟠 Satıcıyla ilgili şüpheler var"
            lv("urun") == "supheli" -> "🟠 Bu ürünle ilgili bazı şüpheler var"
            else -> when (verdict) {
            "riskli" -> "⚠️ Dikkat: bu ürün riskli görünüyor"
            "supheli" -> "🟠 Bu ürünle ilgili bazı şüpheler var"
            "guvenilir" -> "✅ Belirgin bir sorun bulunamadı"
            else -> "ℹ️ Yeterli bilgi bulunamadı"
            }
        }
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
            .setContentText(headline.ifBlank { "Detaylar için dokunun" })
            .setStyle(NotificationCompat.BigTextStyle().bigText("$summary\n\nDetaylar ve kaynaklar için dokunun."))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(pi)
            .setAutoCancel(true)
            .build()
        ctx.getSystemService(NotificationManager::class.java)
            .notify(System.currentTimeMillis().toInt(), n)
    }

    fun error(ctx: Context, msg: String) {
        val n = NotificationCompat.Builder(ctx, CH_RESULT)
            .setSmallIcon(R.drawable.ic_web)
            .setColor(0xFFB64A3A.toInt())
            .setContentTitle("Kontrol yapılamadı")
            .setContentText(msg)
            .setStyle(NotificationCompat.BigTextStyle().bigText(msg))
            .setAutoCancel(true)
            .build()
        ctx.getSystemService(NotificationManager::class.java)
            .notify(System.currentTimeMillis().toInt(), n)
    }
}
