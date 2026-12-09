/*
 * Copyright (C) 2026 AIChat
 */

package com.aichat.keyboard.telemetry

import com.aichat.keyboard.ai.AiAction
import com.aichat.keyboard.core.network.error.ApiError
import com.aichat.keyboard.reply.AccessibilityAttempt
import com.aichat.keyboard.reply.AccessibilityConversationProvider.Outcome
import java.io.InterruptedIOException

/** Pure mappings from app types to telemetry events (unit-tested). */
object TelemetryMapping {
    fun capture(attempt: AccessibilityAttempt, at: Long): TelemetryEvent.Capture {
        val result = when (attempt.outcome) {
            Outcome.FOUND -> CaptureResultKind.FOUND
            Outcome.NOTHING_FOUND -> CaptureResultKind.NOTHING_FOUND
            Outcome.UNSUPPORTED_APP -> CaptureResultKind.UNSUPPORTED_APP
            Outcome.NOT_ENABLED -> CaptureResultKind.NOT_ENABLED
            Outcome.NOT_CONNECTED -> CaptureResultKind.NOT_CONNECTED
            Outcome.FAILED -> CaptureResultKind.FAILED
        }
        return TelemetryEvent.Capture(
            app = TelemetryApp.of(attempt.packageName),
            result = result,
            messages = attempt.messages.takeIf { attempt.outcome == Outcome.FOUND },
            at = at,
        )
    }

    /** [error] null: the call succeeded but gave nothing usable. */
    fun aiError(action: AiAction, error: ApiError?, at: Long): TelemetryEvent.AiError {
        val kind = when (error) {
            null -> AiErrorKind.EMPTY
            is ApiError.Unauthorized -> AiErrorKind.UNAUTHORIZED
            // Reuse the existing quota category so older telemetry servers still accept the event.
            is ApiError.InsufficientBalance -> AiErrorKind.QUOTA
            is ApiError.QuotaExceeded ->
                if (error.metric == SPEND_CAP_METRIC) AiErrorKind.SPEND_CAP else AiErrorKind.QUOTA
            is ApiError.Validation -> AiErrorKind.VALIDATION
            is ApiError.Upstream -> AiErrorKind.UPSTREAM
            is ApiError.Network -> if (error.cause is InterruptedIOException) AiErrorKind.TIMEOUT else AiErrorKind.NETWORK
            is ApiError.NotFound, is ApiError.Conflict, is ApiError.Unknown -> AiErrorKind.UNKNOWN
        }
        val status = when (error) {
            is ApiError.Upstream -> error.status
            is ApiError.Unknown -> error.status
            else -> null
        }
        return TelemetryEvent.AiError(action = action.kind(), error = kind, status = status, at = at)
    }

    private fun AiAction.kind(): AiActionKind = when (this) {
        is AiAction.Reply -> AiActionKind.REPLY
        AiAction.Summarize, is AiAction.SummarizeText -> AiActionKind.SUMMARIZE
        is AiAction.Rewrite, is AiAction.Rephrase -> AiActionKind.REWRITE
        AiAction.Chat -> AiActionKind.CHAT
        is AiAction.Write -> AiActionKind.WRITE
        AiAction.Correct -> AiActionKind.CORRECT
        is AiAction.Translate -> AiActionKind.TRANSLATE
    }

    /** `ErrorEnvelopeMapper` tags a 402 spend-cap stop with this metric. */
    private const val SPEND_CAP_METRIC = "spend_cap"
}
