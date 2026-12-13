package org.intabtools.intabpdf

import android.view.ViewTreeObserver
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class MainActivityStartupTest {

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
