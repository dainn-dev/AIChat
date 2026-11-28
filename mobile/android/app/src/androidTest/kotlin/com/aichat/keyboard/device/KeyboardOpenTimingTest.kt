package com.aichat.keyboard.device

import android.os.SystemClock
import android.util.Log
import android.view.inputmethod.InputMethodManager
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import com.aichat.keyboard.devtools.ImeTestActivity
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Times how long the device's default keyboard takes to appear after a text field asks for it: warm, plus cold
 * (keyboard process stopped first) only with `-e coldStart true`, since on some phones (vivo) stopping the default
 * keyboard can make the system switch to another one. Run with the release AIChat keyboard as the default.
 *
 * Results are logged under the tag `AiChatPerf` and printed by the test run. The asserts are only sanity bounds.
 */
@RunWith(AndroidJUnit4::class)
class KeyboardOpenTimingTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    private fun shell(command: String): String =
        instrumentation.uiAutomation.executeShellCommand(command).let { fd ->
            android.os.ParcelFileDescriptor.AutoCloseInputStream(fd).bufferedReader().use { it.readText() }
        }

    /** Milliseconds from showSoftInput() until the IME insets are visible. */
    private fun openOnce(activity: ImeTestActivity): Long {
        val shown = CountDownLatch(1)
        var started = 0L
        var finished = 0L
        instrumentation.runOnMainSync {
            val field = activity.field
            val decor = activity.window.decorView
            // Polled every frame from the root insets: a listener on the field would never fire, because the
            // fitsSystemWindows parent consumes the insets first.
            val poll = object : Runnable {
                override fun run() {
                    val visible = ViewCompat.getRootWindowInsets(decor)?.isVisible(WindowInsetsCompat.Type.ime()) == true
                    if (visible) {
                        finished = SystemClock.uptimeMillis()
                        shown.countDown()
                    } else if (shown.count > 0) {
                        decor.postOnAnimation(this)
                    }
                }
            }
            field.requestFocus()
            started = SystemClock.uptimeMillis()
            activity.getSystemService(InputMethodManager::class.java).showSoftInput(field, 0)
            decor.postOnAnimation(poll)
        }
        val appeared = shown.await(OPEN_TIMEOUT_S, TimeUnit.SECONDS)
        shown.countDown() // stops the poll on timeout
        assertTrue("keyboard never appeared", appeared)
        val elapsed = finished - started
        instrumentation.runOnMainSync {
            activity.getSystemService(InputMethodManager::class.java)
                .hideSoftInputFromWindow(activity.field.windowToken, 0)
            activity.field.clearFocus()
        }
        SystemClock.sleep(SETTLE_MS)
        return elapsed
    }

    @Test
    fun keyboardOpensQuickly() {
        val ime = shell("settings get secure default_input_method").trim()
        val imePackage = ime.substringBefore('/')
        // Force-stopping the app under test would kill this test (and the debug build's own keyboard is not what
        // users run): measure only another package's keyboard, normally the installed release build.
        assumeTrue(
            "default keyboard $ime is this test's own package; select the release keyboard to measure it",
            imePackage.isNotEmpty() && imePackage != instrumentation.targetContext.packageName,
        )
        val cold = mutableListOf<Long>()
        val warm = mutableListOf<Long>()
        val activity = launchTestActivity()
        try {
            instrumentation.waitForIdleSync()
            SystemClock.sleep(SETTLE_MS)
            // Cold runs force-stop the keyboard's process: opt-in (-e coldStart true), because on some phones (vivo)
            // that can make the system switch to another keyboard.
            val measureCold = InstrumentationRegistry.getArguments().getString("coldStart") == "true"
            repeat(RUNS) {
                if (measureCold) {
                    shell("am force-stop $imePackage")
                    SystemClock.sleep(SETTLE_MS)
                    cold += openOnce(activity)
                }
                warm += openOnce(activity)
            }
        } finally {
            activity.finish()
        }
        val coldPart = if (cold.isEmpty()) "cold=skipped " else "cold_ms=${cold.sorted()} median=${cold.median()} "
        val report = "ime=$ime ${coldPart}warm_ms=${warm.sorted()} median=${warm.median()}"
        Log.i("AiChatPerf", report)
        println("AiChatPerf $report")
        if (cold.isNotEmpty()) assertTrue(report, cold.median() < COLD_LIMIT_MS)
        assertTrue(report, warm.median() < WARM_LIMIT_MS)
    }

    /**
     * Started with `am start` from the shell, not from the test process: some phones (vivo) silently block activity
     * starts from the instrumentation process, and ActivityScenario also needs androidx.test's bootstrap activity
     * in the app manifest.
     */
    private fun launchTestActivity(): ImeTestActivity {
        val component = "${instrumentation.targetContext.packageName}/${ImeTestActivity::class.java.name}"
        shell("am start -W -n $component")
        val deadline = SystemClock.uptimeMillis() + LAUNCH_TIMEOUT_MS
        while (SystemClock.uptimeMillis() < deadline) {
            var found: ImeTestActivity? = null
            instrumentation.runOnMainSync {
                found = ActivityLifecycleMonitorRegistry.getInstance()
                    .getActivitiesInStage(Stage.RESUMED)
                    .filterIsInstance<ImeTestActivity>()
                    .firstOrNull()
            }
            found?.let { return it }
            SystemClock.sleep(100)
        }
        throw AssertionError("ImeTestActivity did not start")
    }

    private fun List<Long>.median(): Long = sorted()[size / 2]

    private companion object {
        const val RUNS = 5
        const val LAUNCH_TIMEOUT_MS = 10_000L
        const val OPEN_TIMEOUT_S = 10L
        const val SETTLE_MS = 800L
        const val COLD_LIMIT_MS = 3_000L
        const val WARM_LIMIT_MS = 1_000L
    }
}
