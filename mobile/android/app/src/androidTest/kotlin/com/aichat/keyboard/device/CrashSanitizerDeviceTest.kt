package com.aichat.keyboard.device

import androidx.test.ext.junit.runners.AndroidJUnit4
import com.aichat.keyboard.telemetry.CrashSanitizer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * ART prints stack frames its own way (synthetic lambda classes, coroutine frames, framework frames). The crash
 * report must keep nearly all of them, since a frame that misses the backend pattern is dropped, and must still
 * carry no exception message.
 */
@RunWith(AndroidJUnit4::class)
class CrashSanitizerDeviceTest {
    private val secret = "Lan ơi 0912345678"

    private fun failInsideLambdaAndCoroutine(): Throwable = try {
        runBlocking {
            withContext(Dispatchers.Default) {
                listOf(1).map { error("Invalid input: $secret") }
            }
        }
        error("unreachable")
    } catch (e: IllegalStateException) {
        e
    }

    @Test
    fun keepsArtFramesAndNoMessage() {
        val error = failInsideLambdaAndCoroutine()
        val all = error.stackTrace.size.coerceAtMost(CrashSanitizer.MAX_FRAMES)

        val crash = CrashSanitizer.sanitize(error, isMainThread = false, at = 0)

        assertEquals("java.lang.IllegalStateException", crash.exceptions.first())
        val dropped = all - crash.frames.size
        assertTrue("dropped $dropped of $all frames: ${error.stackTrace.take(all)}", dropped <= all / 10)
        assertTrue(crash.frames.any { it.startsWith("com.aichat.keyboard.device.CrashSanitizerDeviceTest") })
        val everything = (crash.exceptions + crash.frames).joinToString("\n")
        assertFalse(everything, everything.contains("0912"))
    }
}
