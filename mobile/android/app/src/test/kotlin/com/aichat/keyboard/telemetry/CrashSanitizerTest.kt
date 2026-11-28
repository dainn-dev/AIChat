package com.aichat.keyboard.telemetry

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class CrashSanitizerTest {
    private val secret = "Lan ơi anh nhớ em 0912345678"

    @Test
    fun `keeps the exception class chain and drops every message`() {
        val error = IllegalStateException("Invalid input: $secret", java.io.IOException(secret))

        val crash = CrashSanitizer.sanitize(error, isMainThread = true, at = 42)

        assertEquals(listOf("java.lang.IllegalStateException", "java.io.IOException"), crash.exceptions)
        assertEquals(CrashThread.MAIN, crash.thread)
        assertEquals(42, crash.at)
        val everything = (crash.exceptions + crash.frames).joinToString("\n")
        assertFalse(everything.contains("Lan"), everything)
        assertFalse(everything.contains("0912"), everything)
    }

    @Test
    fun `frames look like the JVM's own trace, top first, and match the backend pattern`() {
        val error = RuntimeException("x").apply {
            stackTrace = arrayOf(
                StackTraceElement("com.aichat.keyboard.ai.AiAssistController", "apply", "AiAssistController.kt", 539),
                StackTraceElement("a.b", "c", "SourceFile", 3),
                StackTraceElement("java.lang.Thread", "run", null, -1),
                StackTraceElement("dalvik.system.VMStack", "getThreadStackTrace", null, -2),
                StackTraceElement("com.x.Y", "z", "Y.kt", -1),
            )
        }

        val crash = CrashSanitizer.sanitize(error, isMainThread = false, at = 0)

        assertEquals(
            listOf(
                "com.aichat.keyboard.ai.AiAssistController.apply(AiAssistController.kt:539)",
                "a.b.c(SourceFile:3)",
                "java.lang.Thread.run(Unknown Source)",
                "dalvik.system.VMStack.getThreadStackTrace(Native Method)",
                "com.x.Y.z(Y.kt)",
            ),
            crash.frames,
        )
        assertEquals(CrashThread.OTHER, crash.thread)
    }

    @Test
    fun `a frame that does not match the code pattern is dropped, not sent`() {
        val error = RuntimeException().apply {
            stackTrace = arrayOf(
                StackTraceElement("com.x.Y", "method with $secret", "Y.kt", 1),
                StackTraceElement("com.x.Y", "ok", "Y.kt", 2),
            )
        }
        assertEquals(listOf("com.x.Y.ok(Y.kt:2)"), CrashSanitizer.sanitize(error, true, 0).frames)
    }

    @Test
    fun `bounds the cause chain, survives a cause cycle and caps the frames`() {
        val a = RuntimeException()
        val b = IllegalArgumentException(a)
        a.initCause(b)
        a.stackTrace = Array(100) { StackTraceElement("com.x.Y", "m$it", "Y.kt", it) }

        val crash = CrashSanitizer.sanitize(a, true, 0)

        assertEquals(listOf("java.lang.RuntimeException", "java.lang.IllegalArgumentException"), crash.exceptions)
        assertEquals(CrashSanitizer.MAX_FRAMES, crash.frames.size)
        assertTrue(crash.frames.first().startsWith("com.x.Y.m0("))
    }

    @Test
    fun `a long cause chain keeps the outermost classes only`() {
        var error: Throwable = Error("root")
        repeat(10) { error = RuntimeException(error) }
        assertEquals(CrashSanitizer.MAX_CHAIN, CrashSanitizer.sanitize(error, true, 0).exceptions.size)
    }
}
