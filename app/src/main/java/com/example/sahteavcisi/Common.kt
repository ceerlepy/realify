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
)

/** Servisler arası paylaşılan basit durum (tek process). */
object AppState {
    @Volatile var busy = false            // yakalama/analiz sürüyor mu
    @Volatile var lastTarget: String? = null  // en son ön plandaki hedef uygulama
}

object Prefs {
    private const val FILE = "app"
    fun apiKey(ctx: Context): String =
        ctx.getSharedPreferences(FILE, 0).getString("api_key", "") ?: ""
    fun setApiKey(ctx: Context, v: String) =
        ctx.getSharedPreferences(FILE, 0).edit().putString("api_key", v.trim()).apply()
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
