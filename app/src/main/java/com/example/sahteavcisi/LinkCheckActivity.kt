package com.example.sahteavcisi

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.scale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.lifecycleScope
import com.example.sahteavcisi.ui.Bg
import com.example.sahteavcisi.ui.Brand
import com.example.sahteavcisi.ui.Ink
import com.example.sahteavcisi.ui.Logo
import com.example.sahteavcisi.ui.Muted
import com.example.sahteavcisi.ui.Red
import com.example.sahteavcisi.ui.RealifyTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Linkle kontrol: Paylaş menüsünden (Realify 🕸️) ya da ana ekrandaki link kutusundan açılır.
 * Ekran görüntüsü gerekmez; Worker ilan sayfasını ve satıcının kendi sayfasını okur.
 */
class LinkCheckActivity : ComponentActivity() {
    companion object { const val EXTRA_LINK = "link" }

    private var error by mutableStateOf<String?>(null)
    private var link by mutableStateOf<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val raw = intent.getStringExtra(EXTRA_LINK)
            ?: intent.getStringExtra(Intent.EXTRA_TEXT)
            ?: intent.dataString
        link = Links.find(raw)
        setContent { RealifyTheme { Screen() } }
        if (link == null) error = getString(R.string.link_unsupported)
        else if (savedInstanceState == null) run(link!!)
    }

    private fun run(url: String) {
        lifecycleScope.launch {
            try {
                val app = Links.appFor(url) ?: getString(R.string.unknown_app)
                val result = withContext(Dispatchers.IO) {
                    Analyzer.analyze(this@LinkCheckActivity, app, "", url)
                }
                result.put("app", app).put("ts", System.currentTimeMillis())
                History.add(this@LinkCheckActivity, result)
                startActivity(
                    Intent(this@LinkCheckActivity, DetailActivity::class.java)
                        .putExtra(DetailActivity.EXTRA_JSON, result.toString())
                )
                finish()
            } catch (e: Exception) {
                error = e.message ?: e.toString()
            }
        }
    }

    @Composable
    private fun Screen() {
        val pulse = rememberInfiniteTransition(label = "pulse")
        val s by pulse.animateFloat(
            initialValue = 0.92f, targetValue = 1.08f,
            animationSpec = infiniteRepeatable(tween(700, easing = LinearEasing), RepeatMode.Reverse),
            label = "scale",
        )
        Column(
            Modifier.fillMaxSize().background(Bg).padding(32.dp),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Column(Modifier.scale(if (error == null) s else 1f)) { Logo(84.dp) }
            Spacer(Modifier.height(24.dp))
            if (error == null) {
                Text(stringResource(R.string.link_checking), color = Ink, fontSize = 20.sp, fontWeight = FontWeight.Black)
                Spacer(Modifier.height(6.dp))
                Text(
                    stringResource(R.string.link_checking_text), color = Muted, fontSize = 14.sp,
                    textAlign = TextAlign.Center, lineHeight = 19.sp,
                )
                Spacer(Modifier.height(14.dp))
                Text(link ?: "", color = Muted, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            } else {
                Text(stringResource(R.string.n_error_title), color = Red, fontSize = 20.sp, fontWeight = FontWeight.Black)
                Spacer(Modifier.height(6.dp))
                Text(error ?: "", color = Ink, fontSize = 14.sp, textAlign = TextAlign.Center, lineHeight = 19.sp)
                Spacer(Modifier.height(20.dp))
                Button(
                    onClick = { finish() },
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = Brand),
                    modifier = Modifier.fillMaxWidth().height(48.dp),
                ) { Text(stringResource(R.string.close), fontWeight = FontWeight.Bold) }
            }
        }
    }
}
