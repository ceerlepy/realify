package com.example.sahteavcisi

/**
 * Ekranda ürün var mı? (cihazda, sunucuya gitmeden). Fiyat, alışveriş düğmesi veya bir site adresi
 * görünmüyorsa büyük ihtimalle arama / ana ekran / akış ekranıdır.
 */
object ProductGuard {
    private val PRICE = Regex("""(?:[${'$'}£€₺]|\bUS\s?\${'$'}|\b(?:TL|TRY|USD|EUR|GBP)\b)\s?\d|\d[\d.,]*\s?(?:[${'$'}£€₺]|\b(?:TL|TRY|USD|EUR|GBP)\b)""", RegexOption.IGNORE_CASE)
    private val BUY = Regex("""add to (cart|basket|bag)|buy (it )?now|shop now|sepete ekle|hemen al|satın al|sipariş ver|in den warenkorb|ajouter au panier""", RegexOption.IGNORE_CASE)
    private val DOMAIN = Regex("""\b[a-z0-9-]{2,}\.(?:com|shop|store|net|co|uk|de|fr|online|site|xyz|top|us|eu|io|me|tr|in|au|ca|club|vip|life|boutique|fashion)\b""", RegexOption.IGNORE_CASE)

    fun looksLikeProduct(text: String): Boolean =
        PRICE.containsMatchIn(text) || BUY.containsMatchIn(text) || DOMAIN.containsMatchIn(text)
}
