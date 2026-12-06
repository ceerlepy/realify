package com.example.sahteavcisi

import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.util.Base64
import java.io.ByteArrayOutputStream
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.view.WindowManager
import androidx.core.app.ServiceCompat
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/** Tek bir ekran görüntüsü alır -> OCR -> analiz -> sonuç bildirimi. */
class CaptureService : Service() {

    companion object {
        private const val EXTRA_CODE = "code"
        private const val EXTRA_DATA = "data"
        fun start(ctx: Context, code: Int, data: Intent) {
            ctx.startForegroundService(
                Intent(ctx, CaptureService::class.java)
                    .putExtra(EXTRA_CODE, code).putExtra(EXTRA_DATA, data)
            )
        }
    }

    private val handler = Handler(Looper.getMainLooper())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var projection: MediaProjection? = null
    private var display: VirtualDisplay? = null
    private var reader: ImageReader? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // startForeground, getMediaProjection'dan ÖNCE çağrılmalı (Android 10+)
        ServiceCompat.startForeground(
            this, Notifs.ID_CAPTURE, Notifs.checking(this),
            ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
        )
        val code = intent?.getIntExtra(EXTRA_CODE, 0) ?: 0
        val data: Intent? = if (Build.VERSION.SDK_INT >= 33)
            intent?.getParcelableExtra(EXTRA_DATA, Intent::class.java)
        else @Suppress("DEPRECATION") intent?.getParcelableExtra(EXTRA_DATA)
        if (data == null) { finishWithError(getString(R.string.err_capture_perm)); return START_NOT_STICKY }

        val mpm = getSystemService(MediaProjectionManager::class.java)
        val mp = try { mpm.getMediaProjection(code, data) } catch (e: Exception) { null }
        if (mp == null) { finishWithError(getString(R.string.err_capture_start)); return START_NOT_STICKY }
        projection = mp
        // Android 14+: createVirtualDisplay'den önce callback kaydı zorunlu
        mp.registerCallback(object : MediaProjection.Callback() {
            override fun onStop() { releaseCapture() }
        }, handler)

        // Onay penceresinin kapanması için kısa bekleme
        handler.postDelayed({ startCapture(mp) }, 600)
        return START_NOT_STICKY
    }

    private fun startCapture(mp: MediaProjection) {
        val (w, h) = screenSize()
        val dpi = resources.displayMetrics.densityDpi
        val r = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2)
        reader = r
        display = mp.createVirtualDisplay(
            "realify", w, h, dpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, r.surface, null, handler
        )
        grab(r, w, h, attempt = 0)
    }

    private fun grab(r: ImageReader, w: Int, h: Int, attempt: Int) {
        handler.postDelayed({
            val img = r.acquireLatestImage()
            if (img == null) {
                if (attempt < 8) grab(r, w, h, attempt + 1)
                else finishWithError(getString(R.string.err_screenshot))
                return@postDelayed
            }
            val plane = img.planes[0]
            val pixelStride = plane.pixelStride
            val rowPadding = plane.rowStride - pixelStride * w
            val padded = Bitmap.createBitmap(w + rowPadding / pixelStride, h, Bitmap.Config.ARGB_8888)
            padded.copyPixelsFromBuffer(plane.buffer)
            img.close()
            val bmp = Bitmap.createBitmap(padded, 0, 0, w, h)
            releaseCapture()   // tek kare yeterli; kayıt göstergesi hemen kapansın
            analyze(bmp)
        }, 250)
    }

    private fun analyze(bmp: Bitmap) = scope.launch {
        try {
            val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
            val text = Tasks.await(recognizer.process(InputImage.fromBitmap(bmp, 0))).text
            val link = AppState.clipLink.also { AppState.clipLink = null }
            if (text.isBlank() && link == null) throw IllegalStateException(getString(R.string.err_no_text))
            val app = TARGET_APPS[AppState.lastTarget] ?: getString(R.string.unknown_app)
            // Boş ekran (arama, ana sayfa...): sunucuya gitme, günlük hak harcanmasın
            if (link == null && !ProductGuard.looksLikeProduct(text)) {
                Notifs.info(this@CaptureService, getString(R.string.n_no_product), getString(R.string.n_no_product_text))
                return@launch
            }
            val result = Analyzer.analyze(this@CaptureService, app, text, link, jpegDataUri(bmp))
                .put("app", app).put("ts", System.currentTimeMillis())
            Notifs.result(this@CaptureService, result)
        } catch (e: Exception) {
            Notifs.error(this@CaptureService, e.message ?: e.toString())
        } finally {
            done()
        }
    }

    /** Ekran görüntüsünü 540 px genişliğe küçültüp JPEG data URI yapar (~60-120 KB). */
    private fun jpegDataUri(bmp: Bitmap): String? = runCatching {
        val w = 540
        val h = (bmp.height * w.toFloat() / bmp.width).toInt()
        val small = Bitmap.createScaledBitmap(bmp, w, h, true)
        val out = ByteArrayOutputStream()
        small.compress(Bitmap.CompressFormat.JPEG, 72, out)
        "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }.getOrNull()

    private fun screenSize(): Pair<Int, Int> =
        if (Build.VERSION.SDK_INT >= 30) {
            val b = getSystemService(WindowManager::class.java).maximumWindowMetrics.bounds
            b.width() to b.height()
        } else resources.displayMetrics.let { it.widthPixels to it.heightPixels }

    private fun releaseCapture() {
        display?.release(); display = null
        reader?.close(); reader = null
        projection?.let { p -> projection = null; runCatching { p.stop() } }
    }

    private fun finishWithError(msg: String) {
        releaseCapture()
        Notifs.error(this, msg)
        done()
    }

    private fun done() {
        AppState.busy = false
        handler.post {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
            getSystemService(NotificationManager::class.java).cancel(Notifs.ID_CAPTURE)
            stopSelf()
        }
    }

    override fun onDestroy() {
        releaseCapture()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
