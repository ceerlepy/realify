package com.example.sahteavcisi

import android.content.ClipboardManager
import android.content.Context
import android.net.Uri
import android.os.Build

/** İlan linklerini bulma ve tanıma. */
object Links {
    private val HOSTS = listOf(
        Regex("(^|\\.)etsy\\.(com|me)$") to "Etsy",
        Regex("(^|\\.)(amazon\\.[a-z.]+|amzn\\.(to|eu)|a\\.co)$") to "Amazon",
        Regex("(^|\\.)temu\\.(com|to)$") to "Temu",
        Regex("(^|\\.)aliexpress\\.[a-z.]+$") to "AliExpress",
        Regex("(^|\\.)shein\\.[a-z.]+$") to "SHEIN",
        Regex("(^|\\.)ebay\\.[a-z.]+$") to "eBay",
        Regex("(^|\\.)(trendyol\\.com|ty\\.gl)$") to "Trendyol",
    )

    private val URL_RE = Regex("https?://[^\\s\"'<>]+")

    /**
     * Metindeki link (paylaşım metinleri "Şuna bak: https://..." gibi gelir). Önce desteklenen platform linki,
     * yoksa herhangi bir web sitesi linki (bağımsız mağazalar için sahte site kontrolü).
     */
    fun find(text: String?): String? {
        val all = URL_RE.findAll(text ?: "").map { it.value.trimEnd('.', ',', ')') }.toList()
        return all.firstOrNull { appFor(it) != null } ?: all.firstOrNull()
    }

    fun appFor(url: String): String? {
        val host = runCatching { Uri.parse(url).host?.lowercase() }.getOrNull() ?: return null
        return HOSTS.firstOrNull { it.first.containsMatchIn(host) }?.second
    }

    /**
     * Panodaki son kopyalanmış ilan linki. Sadece uygulama ön plandayken ve pencere odaktayken
     * okunabilir (Android 10+). Eski bir link yanlış ilana uygulanmasın diye 5 dakikadan eskiyse yok sayılır.
     */
    fun fromClipboard(ctx: Context, maxAgeMs: Long = 5 * 60_000L): String? {
        val cm = ctx.getSystemService(ClipboardManager::class.java) ?: return null
        val clip = runCatching { cm.primaryClip }.getOrNull() ?: return null
        val desc = clip.description
        if (Build.VERSION.SDK_INT >= 26 && desc != null && desc.timestamp > 0 &&
            System.currentTimeMillis() - desc.timestamp > maxAgeMs) return null
        for (i in 0 until clip.itemCount) {
            find(clip.getItemAt(i).coerceToText(ctx)?.toString())?.let { return it }
        }
        return null
    }
}
