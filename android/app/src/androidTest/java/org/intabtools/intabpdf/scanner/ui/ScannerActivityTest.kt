package org.intabtools.intabpdf.scanner.ui

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.os.SystemClock
import android.view.KeyEvent
import android.view.accessibility.AccessibilityNodeInfo
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.intabtools.intabpdf.scanner.data.ScannerLaunchOptions
import org.intabtools.intabpdf.scanner.ui.camera.CameraBindState
import org.intabtools.intabpdf.scanner.ui.camera.CaptureFeedbackState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * Live Android device/emulator instrumentation tests verifying CameraX preview binding,
 * OpenCV frame analysis, auto-capture toggle default, full-resolution manual still capture
 * via CameraX virtualscene, background/foreground rebind, and Back cancellation.
 */
@RunWith(AndroidJUnit4::class)
class ScannerActivityTest {

    @Test
    fun liveCameraPreviewManualCaptureAndBackCancellation() {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        InstrumentationRegistry.getInstrumentation().uiAutomation.grantRuntimePermission(
            context.packageName,
            Manifest.permission.CAMERA,
        )

        val intent = ScannerLaunchOptions(autoCaptureDefault = true)
            .applyToIntent(Intent(context, ScannerActivity::class.java))

        ActivityScenario.launchActivityForResult<ScannerActivity>(intent).use { scenario ->
            val readyState = waitUntil(scenario, timeoutMs = 10_000L) {
                it.bindState is CameraBindState.Ready
            }
            assertTrue("Expected CameraX preview Ready, got ${readyState?.bindState}", readyState?.bindState is CameraBindState.Ready)
            assertTrue("Auto-Capture should default ON", readyState!!.autoCaptureEnabled)
            assertTrue("OpenCV runtime should initialize cleanly", readyState.openCvAvailable)

            scenario.onActivity { activity ->
                activity.onKeyDown(KeyEvent.KEYCODE_VOLUME_DOWN, KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_VOLUME_DOWN))
            }

            val capturedState = waitUntil(scenario, timeoutMs = 12_000L) {
                it.capturedCount >= 1 && it.captureFeedback !is CaptureFeedbackState.Capturing
            }
            assertNotNull("Expected manual still capture to complete", capturedState)
            assertEquals(1, capturedState!!.capturedCount)
            val savedPage = capturedState.lastCapturedPage
            assertNotNull("Expected persisted ScannedPageSource", savedPage)
            val sourceFile = File(savedPage!!.sourceFilePath)
            assertTrue("Full-resolution captured file must exist", sourceFile.exists() && sourceFile.length() > 1000L)
            assertFalse("Manual capture must mark autoCaptured = false", savedPage.autoCaptured)

            sourceFile.delete()

            scenario.onActivity { activity ->
                activity.onBackPressedDispatcher.onBackPressed()
            }
            assertEquals(Activity.RESULT_CANCELED, scenario.result.resultCode)
        }
    }

    @Test
    fun backgroundAndForegroundLifecycleUnbindsAndRebindsCamera() {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        InstrumentationRegistry.getInstrumentation().uiAutomation.grantRuntimePermission(
            context.packageName,
            Manifest.permission.CAMERA,
        )

        val intent = ScannerLaunchOptions(autoCaptureDefault = true)
            .applyToIntent(Intent(context, ScannerActivity::class.java))

        ActivityScenario.launch<ScannerActivity>(intent).use { scenario ->
            val initial = waitUntil(scenario, timeoutMs = 10_000L) {
                it.bindState is CameraBindState.Ready
            }
            assertTrue("Expected initial CameraX Ready state", initial?.bindState is CameraBindState.Ready)

            scenario.moveToState(Lifecycle.State.CREATED)
            val stopped = waitUntil(scenario, timeoutMs = 5_000L) {
                it.bindState !is CameraBindState.Ready
            }
            assertTrue("CameraX should unbind when stopped, got ${stopped?.bindState}", stopped?.bindState !is CameraBindState.Ready)
            assertFalse("No flash control without a bound camera", stopped!!.hasFlashUnit)
            assertFalse("Stopped camera cannot report a lit torch", stopped.isTorchEnabled)

            scenario.moveToState(Lifecycle.State.RESUMED)
            val resumed = waitUntil(scenario, timeoutMs = 10_000L) {
                it.bindState is CameraBindState.Ready
            }
            assertTrue("CameraX should rebind Ready after foreground resume, got ${resumed?.bindState}", resumed?.bindState is CameraBindState.Ready)
            assertEquals(initial!!.hasFlashUnit, resumed!!.hasFlashUnit)
            assertFalse("Rebinding must not turn on an unused torch", resumed.isTorchEnabled)
        }
    }

    @Test
    fun flashSwitchFollowsReportedTorchWithoutTakingPictures() {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        val automation = InstrumentationRegistry.getInstrumentation().uiAutomation
        automation.grantRuntimePermission(context.packageName, Manifest.permission.CAMERA)
        val intent = ScannerLaunchOptions(autoCaptureDefault = false)
            .applyToIntent(Intent(context, ScannerActivity::class.java))

        ActivityScenario.launch<ScannerActivity>(intent).use { scenario ->
            val ready = waitUntil(scenario, 10_000L) { it.bindState is CameraBindState.Ready }
            assertTrue(ready?.bindState is CameraBindState.Ready)
            val available = ready!!.hasFlashUnit
            // Compose exposes virtual children. Text search on the parent View
            // does not reliably include their content descriptions.
            fun findSwitch(node: AccessibilityNodeInfo, label: String): AccessibilityNodeInfo? {
                // Compose exposes the visible label beneath its checkable row.
                if (label == "Auto capture" && node.text?.toString() == label) {
                    return generateSequence(node) { it.parent }.firstOrNull { it.isCheckable }
                }
                if (label != "Auto capture" && node.contentDescription?.toString() == label) return node
                for (index in 0 until node.childCount) {
                    val child = node.getChild(index) ?: continue
                    findSwitch(child, label)?.let { return it }
                }
                return null
            }
            fun switch(checked: Boolean, label: String = if (available) "Flash" else "Flash unavailable"): AccessibilityNodeInfo {
                val deadline = SystemClock.uptimeMillis() + 5_000
                while (SystemClock.uptimeMillis() < deadline) {
                    val node = automation.rootInActiveWindow?.takeIf { it.packageName == context.packageName }
                        ?.let { findSwitch(it, label) }
                    if (node != null && node.isCheckable && node.isChecked == checked && node.isEnabled == (available || label == "Auto capture")) {
                        return node
                    }
                    Thread.sleep(100)
                }
                error("$label switch missing or wrong state (available=$available, checked=$checked)")
            }
            fun findModeSegment(root: AccessibilityNodeInfo, label: String): AccessibilityNodeInfo? {
                if (root.text?.toString() == label) {
                    return generateSequence(root) { it.parent }.firstOrNull { it.isCheckable }
                }
                for (i in 0 until root.childCount) {
                    val child = root.getChild(i) ?: continue
                    val match = findModeSegment(child, label)
                    if (match != null) return match
                }
                return null
            }
            fun modeSegment(label: String, selected: Boolean): AccessibilityNodeInfo {
                val end = SystemClock.uptimeMillis() + 5_000L
                var lastSeen = "none"
                while (SystemClock.uptimeMillis() < end) {
                    val root = automation.rootInActiveWindow?.takeIf { it.packageName == context.packageName }
                    val node = root?.let { findModeSegment(it, label) }
                    @Suppress("DEPRECATION")
                    if (node != null) {
                        node.refresh()
                        lastSeen = "checkable=${node.isCheckable}, checked=${node.isChecked}, selected=${node.isSelected}, clickable=${node.isClickable}, class=${node.className}"
                        if (node.isCheckable && node.isChecked == selected) return node
                    } else {
                        lastSeen = if (root == null) "root=null" else "not found"
                    }
                    Thread.sleep(100)
                }
                error("$label mode segment missing or wrong selected state (expected=$selected, lastSeen=$lastSeen)")
            }
            modeSegment("Manual", true)
            val auto = modeSegment("Auto", false)
            assertTrue(auto.performAction(AccessibilityNodeInfo.ACTION_CLICK))
            assertTrue(waitUntil(scenario, 2_000L) { it.autoCaptureEnabled }!!.autoCaptureEnabled)
            modeSegment("Auto", true)
            val manual = modeSegment("Manual", false)
            assertTrue(manual.performAction(AccessibilityNodeInfo.ACTION_CLICK))
            assertFalse(waitUntil(scenario, 2_000L) { !it.autoCaptureEnabled }!!.autoCaptureEnabled)
            modeSegment("Manual", true)
            val control = switch(false)
            if (available) {
                assertTrue(control.performAction(AccessibilityNodeInfo.ACTION_CLICK))
                assertTrue(waitUntil(scenario, 5_000L) { it.isTorchEnabled }!!.isTorchEnabled)
                assertTrue(switch(true).performAction(AccessibilityNodeInfo.ACTION_CLICK))
                assertFalse(waitUntil(scenario, 5_000L) { !it.isTorchEnabled }!!.isTorchEnabled)
                switch(false)
            }
            scenario.onActivity { assertEquals(0, it.currentUiStateForTest().capturedCount) }
        }
    }

    private fun waitUntil(
        scenario: ActivityScenario<ScannerActivity>,
        timeoutMs: Long,
        predicate: (org.intabtools.intabpdf.scanner.ui.camera.CameraUiState) -> Boolean,
    ): org.intabtools.intabpdf.scanner.ui.camera.CameraUiState? {
        val deadline = SystemClock.uptimeMillis() + timeoutMs
        var latest: org.intabtools.intabpdf.scanner.ui.camera.CameraUiState? = null
        while (SystemClock.uptimeMillis() < deadline) {
            scenario.onActivity { activity ->
                latest = activity.currentUiStateForTest()
            }
            val current = latest
            if (current != null && predicate(current)) {
                return current
            }
            Thread.sleep(150L)
        }
        return latest
    }
}
