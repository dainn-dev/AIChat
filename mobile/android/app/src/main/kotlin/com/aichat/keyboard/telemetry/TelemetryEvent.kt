/*
 * Copyright (C) 2026 AIChat
 */

package com.aichat.keyboard.telemetry

import com.aichat.keyboard.capture.SupportedMessenger
import com.aichat.keyboard.core.network.model.TelemetryEventWire

/*
 * Anonymous app telemetry (backend/docs/telemetry-api.md). Every field is an enum id, a bounded number or a code
 * identifier: no message text, contact name, package name of an unknown app, or exception message is ever recorded.
 * Pure Kotlin, so the mapping rules are unit-tested.
 */

/** The chat app a read was attempted in: a known messenger, `other`, or `unknown` when nothing was read. */
enum class TelemetryApp(val wire: String) {
    MESSENGER("messenger"),
    ZALO("zalo"),
    WHATSAPP("whatsapp"),
    GMAIL("gmail"),
    GOOGLE_CHAT("google_chat"),
    OTHER("other"),
    UNKNOWN("unknown"),
    ;

    companion object {
        /** Never the package name itself: an unknown app's name could identify the user's apps. */
        fun of(packageName: String?): TelemetryApp {
            if (packageName == null) return UNKNOWN
            val platform = SupportedMessenger.fromPackage(packageName)?.platform ?: return OTHER
            return entries.firstOrNull { it.wire == platform } ?: OTHER
        }
    }
}

enum class CaptureResultKind(val wire: String) {
    FOUND("found"),
    NOTHING_FOUND("nothing_found"),
    UNSUPPORTED_APP("unsupported_app"),
    NOT_ENABLED("not_enabled"),
    NOT_CONNECTED("not_connected"),
    FAILED("failed"),
}

enum class AiActionKind(val wire: String) {
    REPLY("reply"),
    SUMMARIZE("summarize"),
    REWRITE("rewrite"),
    WRITE("write"),
    CORRECT("correct"),
    TRANSLATE("translate"),
    CHAT("chat"),
}

enum class AiErrorKind(val wire: String) {
    NETWORK("network"),
    TIMEOUT("timeout"),
    UNAUTHORIZED("unauthorized"),
    QUOTA("quota"),
    SPEND_CAP("spend_cap"),
    VALIDATION("validation"),
    UPSTREAM("upstream"),
    EMPTY("empty"),
    UNKNOWN("unknown"),
}

enum class CrashThread(val wire: String) {
    MAIN("main"),
    OTHER("other"),
}

sealed interface TelemetryEvent {
    /** Client time, epoch milliseconds. */
    val at: Long

    data class Capture(
        val app: TelemetryApp,
        val result: CaptureResultKind,
        /** Messages read, only for [CaptureResultKind.FOUND]. */
        val messages: Int? = null,
        override val at: Long,
    ) : TelemetryEvent

    data class AiError(
        val action: AiActionKind,
        val error: AiErrorKind,
        /** HTTP status when the server answered. */
        val status: Int? = null,
        override val at: Long,
    ) : TelemetryEvent

    data class Crash(
        /** Exception class names, outermost first, then each cause. */
        val exceptions: List<String>,
        /** Frames of the outermost exception, top first. */
        val frames: List<String>,
        val thread: CrashThread,
        override val at: Long,
    ) : TelemetryEvent
}

fun TelemetryEvent.toWire(): TelemetryEventWire = when (this) {
    is TelemetryEvent.Capture -> TelemetryEventWire(
        name = "capture",
        at = at,
        app = app.wire,
        result = result.wire,
        messages = messages?.coerceIn(0, MAX_MESSAGES),
    )
    is TelemetryEvent.AiError -> TelemetryEventWire(
        name = "ai_error",
        at = at,
        action = action.wire,
        error = error.wire,
        status = status?.takeIf { it in 100..599 },
    )
    is TelemetryEvent.Crash -> TelemetryEventWire(
        name = "crash",
        at = at,
        exceptions = exceptions,
        frames = frames,
        thread = thread.wire,
    )
}

/** The backend accepts up to 1000; the reply DTO keeps at most 100. */
private const val MAX_MESSAGES = 1000
