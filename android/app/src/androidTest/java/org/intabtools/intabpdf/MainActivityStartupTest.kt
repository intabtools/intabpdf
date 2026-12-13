package org.intabtools.intabpdf

import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.view.ViewTreeObserver
import androidx.core.view.WindowCompat
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class MainActivityStartupTest {

    private fun assertHeaderAfterDraw(scenario: ActivityScenario<MainActivity>): Int {
        val drawn = CountDownLatch(1)
        val listener = ViewTreeObserver.OnDrawListener { drawn.countDown() }
        scenario.onActivity {
            it.bridge.webView.viewTreeObserver.addOnDrawListener(listener)
            it.bridge.webView.invalidate()
        }
        assertTrue("Header must be drawn", drawn.await(10, TimeUnit.SECONDS))
        val read = CountDownLatch(1)
        var header = ""
        scenario.onActivity {
            val webView = it.bridge.webView
            webView.viewTreeObserver.removeOnDrawListener(listener)
            webView.evaluateJavascript(
                "getComputedStyle(document.querySelector('.hdr')).backgroundColor"
            ) { result ->
                header = result
                read.countDown()
            }
        }
        assertTrue("Header color must be available", read.await(5, TimeUnit.SECONDS))
        val (r, g, b) = Regex("[0-9]+").findAll(header).map { it.value.toInt() }.toList()
        val color = Color.rgb(r, g, b)
        scenario.onActivity {
            val decor = it.window.decorView
            assertEquals(color, (decor.background as ColorDrawable).color)
            val bars = WindowCompat.getInsetsController(it.window, decor)
            val light = Color.luminance(color) > 0.5f
            assertEquals(light, bars.isAppearanceLightStatusBars)
            if (Build.VERSION.SDK_INT >= 26) assertEquals(light, bars.isAppearanceLightNavigationBars)
        }
        return color
    }

    @Test
    fun systemBarsMatchTheRenderedHeaderAfterRecreation() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            val header = assertHeaderAfterDraw(scenario)
            scenario.recreate()
            assertEquals(header, assertHeaderAfterDraw(scenario))
        }
    }

    @Test
    fun mainActivityHoldsUntilWebUiReadyAndDoesNotResetOnBackgroundReturn() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            // Wait for an actual draw, not just the JavaScript readiness signal.
            val drawn = CountDownLatch(1)
            val listener = ViewTreeObserver.OnDrawListener { drawn.countDown() }
            scenario.onActivity { activity ->
                val webView = activity.bridge.webView
                webView.viewTreeObserver.addOnDrawListener(listener)
                webView.invalidate()
            }
            try {
                assertTrue("Startup must allow the first frame", drawn.await(10, TimeUnit.SECONDS))
            } finally {
                scenario.onActivity { it.bridge.webView.viewTreeObserver.removeOnDrawListener(listener) }
            }
            scenario.onActivity { assertTrue("Web UI ready before reveal", it.isWebUiReadyForTest()) }

            scenario.moveToState(Lifecycle.State.CREATED)
            scenario.moveToState(Lifecycle.State.RESUMED)
            scenario.onActivity { assertTrue("Background return must stay ready", it.isWebUiReadyForTest()) }
        }
    }
}
