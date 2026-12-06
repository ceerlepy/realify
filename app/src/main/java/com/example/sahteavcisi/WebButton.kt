package com.example.sahteavcisi

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.view.WindowManager
import android.widget.ImageView
import kotlin.math.abs

/** 🕸️ Web: alışveriş uygulamasının üstünde duran, sürüklenebilir kontrol düğmesi. */
class WebButton(private val ctx: Context, private val onTap: () -> Unit) {
    private val wm = ctx.getSystemService(WindowManager::class.java)
    private val slop = ViewConfiguration.get(ctx).scaledTouchSlop
    var shown = false
        private set

    private val lp = WindowManager.LayoutParams(
        ctx.dp(56), ctx.dp(56),
        WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
        PixelFormat.TRANSLUCENT
    ).apply {
        gravity = Gravity.TOP or Gravity.END
        x = ctx.dp(12)
        y = ctx.dp(160)
    }

    @SuppressLint("ClickableViewAccessibility")
    private val view = ImageView(ctx).apply {
        setImageResource(R.drawable.ic_web)
        setColorFilter(0xFFFFFFFF.toInt())
        val pad = ctx.dp(13)
        setPadding(pad, pad, pad, pad)
        elevation = ctx.dp(6).toFloat()
        background = GradientDrawable(
            GradientDrawable.Orientation.TL_BR,
            intArrayOf(0xFF1A66D9.toInt(), 0xFF0A3A8C.toInt())
        ).apply { shape = GradientDrawable.OVAL }
        contentDescription = ctx.getString(R.string.web_desc)
        var startX = 0; var startY = 0; var downX = 0f; var downY = 0f; var moved = false
        setOnTouchListener { _, e ->
            when (e.action) {
                MotionEvent.ACTION_DOWN -> {
                    startX = lp.x; startY = lp.y; downX = e.rawX; downY = e.rawY; moved = false
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = e.rawX - downX; val dy = e.rawY - downY
                    if (abs(dx) > slop || abs(dy) > slop) moved = true
                    if (moved) {
                        lp.x = startX - dx.toInt()   // END gravity: x sağdan ölçülür
                        lp.y = startY + dy.toInt()
                        if (shown) wm.updateViewLayout(this, lp)
                    }
                }
                MotionEvent.ACTION_UP -> if (!moved) onTap()
            }
            true
        }
    }

    fun show() {
        if (!shown && Perms.overlay(ctx)) {
            wm.addView(view, lp); shown = true
        }
    }

    fun hide() {
        if (shown) {
            wm.removeView(view); shown = false
        }
    }
}
