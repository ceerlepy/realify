package com.example.sahteavcisi

import android.app.AppOpsManager
import android.content.Context
import android.os.Process
import android.provider.Settings

/** İzlenen alışveriş uygulamaları: paket adı -> görünen ad */
val TARGET_APPS = mapOf(
    "com.etsy.android" to "Etsy",
    "com.amazon.mShop.android.shopping" to "Amazon",
    "com.einnovation.temu" to "Temu",
    "com.alibaba.aliexpresshd" to "AliExpress",
    "com.zzkko" to "SHEIN",
    "com.ebay.mobile" to "eBay",
    "trendyol.com" to "Trendyol",
    // Tarayıcı ve sosyal medya: reklamdan girilen bağımsız mağaza siteleri (sahte site kontrolü)
    "com.android.chrome" to "Chrome",
    "com.sec.android.app.sbrowser" to "Samsung Internet",
    "org.mozilla.firefox" to "Firefox",
    "com.instagram.android" to "Instagram",
    "com.zhiliaoapp.musically" to "TikTok",
    "com.ss.android.ugc.trill" to "TikTok",
    "com.facebook.katana" to "Facebook",
)

/**
 * Ürün ekranının adı (activity) biliniyorsa 🕸️ Web sadece orada görünür. Bilinmeyen uygulamada her ekranda görünür.
 * Tanı modundaki ekran adlarıyla doldurulacak (uygulamalar sürüm sürüm değişebiliyor).
 */
val PRODUCT_SCREENS: Map<String, Regex> = emptyMap()

/** Tanı: hedef uygulamalarda görülen ekran adları (son 40). */
object ScreenLog {
    private const val P = "screenlog"
    fun add(ctx: Context, pkg: String, cls: String) {
        val sp = ctx.getSharedPreferences(P, Context.MODE_PRIVATE)
        val list = (sp.getString("l", "") ?: "").split("\n").filter { it.isNotBlank() }.toMutableList()
        val e = "${TARGET_APPS[pkg] ?: pkg}: ${cls.removePrefix(pkg)}"
        if (list.firstOrNull() == e) return
        list.remove(e); list.add(0, e)
        sp.edit().putString("l", list.take(40).joinToString("\n")).apply()
    }
    fun list(ctx: Context): List<String> =
        (ctx.getSharedPreferences(P, Context.MODE_PRIVATE).getString("l", "") ?: "").split("\n").filter { it.isNotBlank() }
    fun clear(ctx: Context) = ctx.getSharedPreferences(P, Context.MODE_PRIVATE).edit().clear().apply()
}

/** Servisler arası paylaşılan basit durum (tek process). */
object AppState {
    @Volatile var busy = false            // yakalama/analiz sürüyor mu
    @Volatile var lastTarget: String? = null  // en son ön plandaki hedef uygulama
    @Volatile var clipLink: String? = null    // 🕸️ Web'e dokunurken panoda olan ilan linki
}

object Perms {
    fun usageAccess(ctx: Context): Boolean {
        val ops = ctx.getSystemService(AppOpsManager::class.java)
        val mode = ops.unsafeCheckOpNoThrow(
            AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), ctx.packageName
        )
        return mode == AppOpsManager.MODE_ALLOWED
    }
    fun overlay(ctx: Context) = Settings.canDrawOverlays(ctx)
}

fun Context.dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()
