package com.aichat.keyboard.telemetry

import com.aichat.keyboard.ai.AiAction
import com.aichat.keyboard.core.network.error.ApiError
import com.aichat.keyboard.core.network.model.Tone
import com.aichat.keyboard.reply.AccessibilityAttempt
import com.aichat.keyboard.reply.AccessibilityConversationProvider.Outcome
import java.io.IOException
import java.net.SocketTimeoutException
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class TelemetryMappingTest {
    @Test
    fun `known messengers keep their id, any other app is just other`() {
        assertEquals(TelemetryApp.ZALO, TelemetryApp.of("com.zing.zalo"))
        assertEquals(TelemetryApp.MESSENGER, TelemetryApp.of("com.facebook.orca"))
        // WhatsApp Business shares the whatsapp platform id.
        assertEquals(TelemetryApp.WHATSAPP, TelemetryApp.of("com.whatsapp.w4b"))
        assertEquals(TelemetryApp.OTHER, TelemetryApp.of("com.mybank.secret"))
        assertEquals(TelemetryApp.UNKNOWN, TelemetryApp.of(null))
    }

    @Test
    fun `a capture attempt maps to app, result and the message count only when found`() {
        assertEquals(
            TelemetryEvent.Capture(TelemetryApp.ZALO, CaptureResultKind.FOUND, messages = 12, at = 7),
            TelemetryMapping.capture(AccessibilityAttempt("com.zing.zalo", Outcome.FOUND, 12), at = 7),
        )
        val missed = TelemetryMapping.capture(AccessibilityAttempt("com.zing.zalo", Outcome.NOTHING_FOUND), at = 7)
        assertEquals(CaptureResultKind.NOTHING_FOUND, missed.result)
        assertNull(missed.messages)
        assertEquals(
            CaptureResultKind.NOT_CONNECTED,
            TelemetryMapping.capture(AccessibilityAttempt(null, Outcome.NOT_CONNECTED), 0).result,
        )
    }

    @Test
    fun `api errors map to coarse kinds with the HTTP status when there was one`() {
        fun map(error: ApiError?) = TelemetryMapping.aiError(AiAction.Reply(Tone.FLIRTY), error, 0)

        assertEquals(AiErrorKind.EMPTY, map(null).error)
        assertEquals(AiErrorKind.UNAUTHORIZED, map(ApiError.Unauthorized("x")).error)
        assertEquals(AiErrorKind.QUOTA, map(ApiError.QuotaExceeded("x", 20, "reply")).error)
        assertEquals(AiErrorKind.QUOTA, map(ApiError.InsufficientBalance("x", 150, 0, "reply")).error)
        assertEquals(AiErrorKind.SPEND_CAP, map(ApiError.QuotaExceeded("x", null, "spend_cap")).error)
        assertEquals(AiErrorKind.VALIDATION, map(ApiError.Validation("x")).error)
        assertEquals(AiErrorKind.NETWORK, map(ApiError.Network(IOException("x"))).error)
        assertEquals(AiErrorKind.TIMEOUT, map(ApiError.Network(SocketTimeoutException("x"))).error)
        assertEquals(AiErrorKind.UNKNOWN, map(ApiError.Conflict("x")).error)
        map(ApiError.Upstream("x", 502)).let {
            assertEquals(AiErrorKind.UPSTREAM, it.error)
            assertEquals(502, it.status)
        }
        assertNull(map(ApiError.Unauthorized("x")).status)
    }

    @Test
    fun `every action has its own wire id`() {
        val actions = listOf(
            AiAction.Reply(Tone.FUNNY) to "reply",
            AiAction.Summarize to "summarize",
            AiAction.Rewrite(Tone.FUNNY) to "rewrite",
            AiAction.Write() to "write",
            AiAction.Correct to "correct",
            AiAction.Translate("en") to "translate",
        )
        for ((action, wire) in actions) {
            assertEquals(wire, TelemetryMapping.aiError(action, null, 0).action.wire)
        }
    }

    @Test
    fun `wire events carry only their own type's fields`() {
        val capture = TelemetryEvent.Capture(TelemetryApp.ZALO, CaptureResultKind.FOUND, 3, at = 1).toWire()
        assertEquals("capture", capture.name)
        assertEquals("zalo", capture.app)
        assertNull(capture.action)
        assertNull(capture.exceptions)

        val crash = TelemetryEvent.Crash(listOf("E"), listOf("a.b(C.kt:1)"), CrashThread.MAIN, at = 1).toWire()
        assertEquals("crash", crash.name)
        assertEquals("main", crash.thread)
        assertNull(crash.app)
    }

    @Test
    fun `reports need both the AI and the reports switch`() {
        assertEquals(true, TelemetryGate.isEnabled(aiEnabled = true, telemetryEnabled = true))
        assertEquals(false, TelemetryGate.isEnabled(aiEnabled = false, telemetryEnabled = true))
        assertEquals(false, TelemetryGate.isEnabled(aiEnabled = true, telemetryEnabled = false))
    }
}
