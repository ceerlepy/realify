package com.example.sahteavcisi

import android.app.Activity
import android.content.Intent
import android.media.projection.MediaProjectionConfig
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle

/**
 * Görünmez ekran: önce panoda kopyalanmış bir ilan linki var mı bakar (pano ancak pencere odaktayken
 * okunabilir), sonra sistemin "ekranı paylaş" onayını ister ve CaptureService'i başlatır.
 */
class CaptureActivity : Activity() {
    private val req = 42
    private var asked = false

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (!hasFocus || asked) return
        asked = true
        AppState.clipLink = runCatching { Links.fromClipboard(this) }.getOrNull()
        requestCapture()
    }

    private fun requestCapture() {
        val mpm = getSystemService(MediaProjectionManager::class.java)
        val intent = if (Build.VERSION.SDK_INT >= 34)
            // Tüm ekranı yakala; "tek uygulama" seçim ekranını atla
            mpm.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay())
        else mpm.createScreenCaptureIntent()
        @Suppress("DEPRECATION")
        startActivityForResult(intent, req)
    }

    @Deprecated("Activity API")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == req && resultCode == RESULT_OK && data != null) {
            CaptureService.start(this, resultCode, data)
        } else {
            AppState.busy = false
        }
        finish()
        @Suppress("DEPRECATION")
        overridePendingTransition(0, 0)
    }
}
