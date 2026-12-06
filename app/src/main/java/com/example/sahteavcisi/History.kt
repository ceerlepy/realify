package com.example.sahteavcisi

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** Son kontrol sonuçları (telefonda, en fazla 30 kayıt). */
object History {
    private const val FILE = "history"
    private const val KEY = "items"
    private const val MAX = 30

    fun add(ctx: Context, result: JSONObject) {
        val prefs = ctx.getSharedPreferences(FILE, 0)
        val old = runCatching { JSONArray(prefs.getString(KEY, "[]")) }.getOrDefault(JSONArray())
        val next = JSONArray().put(result)
        for (i in 0 until minOf(old.length(), MAX - 1)) next.put(old.get(i))
        prefs.edit().putString(KEY, next.toString()).apply()

        // Günlük kota bilgisini sakla (ana ekranda "bugün X/Y" göstermek için)
        result.optJSONObject("meta")?.let { m ->
            prefs.edit()
                .putString("quota_day", today())
                .putInt("quota_used", m.optInt("checksToday", 0))
                .putInt("quota_max", m.optInt("dailyLimit", 0))
                .apply()
        }
    }

    fun list(ctx: Context): List<JSONObject> {
        val arr = runCatching {
            JSONArray(ctx.getSharedPreferences(FILE, 0).getString(KEY, "[]"))
        }.getOrDefault(JSONArray())
        return (0 until arr.length()).mapNotNull { arr.optJSONObject(it) }
    }

    /** Bugünkü kullanım (used, max); bugün kontrol yapılmadıysa null. */
    fun quotaToday(ctx: Context): Pair<Int, Int>? {
        val p = ctx.getSharedPreferences(FILE, 0)
        if (p.getString("quota_day", "") != today()) return null
        val max = p.getInt("quota_max", 0)
        return if (max > 0) p.getInt("quota_used", 0) to max else null
    }

    // Worker'ın sayacı UTC gününe göre sıfırlanır
    private fun today(): String = java.time.LocalDate.now(java.time.ZoneOffset.UTC).toString()
}
