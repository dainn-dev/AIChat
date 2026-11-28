/*
 * Copyright (C) 2026 AIChat
 */

package com.aichat.keyboard.reply

import android.content.Context
import com.aichat.keyboard.capture.ChatCaptureService
import com.aichat.keyboard.capture.ChatTranscriptParser
import com.aichat.keyboard.capture.ChatWindowSnapshot
import com.aichat.keyboard.capture.SnapshotOutcome
import com.aichat.keyboard.capture.SupportedMessenger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Reads the visible chat of the app in front through [ChatCaptureService], only when the user asks for reply
 * suggestions. Never throws: every failure maps to an [UnavailableReason]. When an app other than a
 * [SupportedMessenger] shows nothing the parser recognises as a chat, that is [UnavailableReason.UNSUPPORTED_APP], so
 * the clipboard may stand in; in a known messenger it stays [UnavailableReason.NOTHING_FOUND].
 */
class AccessibilityConversationProvider internal constructor(
    private val isServiceEnabled: () -> Boolean,
    private val snapshotSource: suspend () -> SnapshotOutcome,
    private val parse: (ChatWindowSnapshot) -> CapturedConversation? = ChatTranscriptParser::parse,
    /** Told how every read ended (for anonymous telemetry); must not throw or block. */
    private val onAttempt: (AccessibilityAttempt) -> Unit = {},
) : ConversationProvider {
    constructor(context: Context, onAttempt: (AccessibilityAttempt) -> Unit = {}) : this(
        isServiceEnabled = { ChatCaptureService.isEnabled(context.applicationContext) },
        snapshotSource = { ChatCaptureService.requestSnapshot() },
        onAttempt = onAttempt,
    )

    override val id = ID

    override suspend fun capture(): CaptureResult {
        val (result, attempt) = read()
        try {
            onAttempt(attempt)
        } catch (@Suppress("TooGenericExceptionCaught") e: Exception) {
            // Reporting never affects the capture.
        }
        return result
    }

    private suspend fun read(): Pair<CaptureResult, AccessibilityAttempt> {
        val enabled = try {
            isServiceEnabled()
        } catch (@Suppress("TooGenericExceptionCaught") e: Exception) {
            false
        }
        if (!enabled) return unavailable(UnavailableReason.NOT_ENABLED) to AccessibilityAttempt(null, Outcome.NOT_ENABLED)

        val outcome = try {
            withTimeoutOrNull(SNAPSHOT_TIMEOUT_MS) { snapshotSource() } ?: SnapshotOutcome.Failed
        } catch (e: CancellationException) {
            throw e
        } catch (@Suppress("TooGenericExceptionCaught") e: Exception) {
            SnapshotOutcome.Failed
        }

        return when (outcome) {
            // Enabled in settings but not connected: the user has to switch it off and on again.
            SnapshotOutcome.NotRunning ->
                unavailable(UnavailableReason.NOT_CONNECTED) to AccessibilityAttempt(null, Outcome.NOT_CONNECTED)
            // AIChat itself is in front: not a chat-app read worth counting per app.
            SnapshotOutcome.UnsupportedApp ->
                unavailable(UnavailableReason.UNSUPPORTED_APP) to AccessibilityAttempt(null, Outcome.UNSUPPORTED_APP)
            SnapshotOutcome.Failed ->
                unavailable(UnavailableReason.NOTHING_FOUND) to AccessibilityAttempt(null, Outcome.FAILED)
            is SnapshotOutcome.Snapshot -> {
                val app = outcome.snapshot.packageName
                val conversation = try {
                    parse(outcome.snapshot)
                } catch (@Suppress("TooGenericExceptionCaught") e: Exception) {
                    null
                }
                when {
                    conversation != null ->
                        CaptureResult.Captured(conversation) to
                            AccessibilityAttempt(app, Outcome.FOUND, conversation.messages.size)
                    SupportedMessenger.fromPackage(app) == null ->
                        unavailable(UnavailableReason.UNSUPPORTED_APP) to
                            AccessibilityAttempt(app, Outcome.UNSUPPORTED_APP)
                    else -> unavailable(UnavailableReason.NOTHING_FOUND) to AccessibilityAttempt(app, Outcome.NOTHING_FOUND)
                }
            }
        }
    }

    private fun unavailable(reason: UnavailableReason) = CaptureResult.Unavailable(reason)

    /** How one read ended. [FAILED]: the window could not be read at all (no tree, timeout). */
    enum class Outcome { FOUND, NOTHING_FOUND, UNSUPPORTED_APP, NOT_ENABLED, NOT_CONNECTED, FAILED }

    companion object {
        const val ID = "accessibility"

        /** Reading a chat window takes tens of milliseconds; give up well before the user notices. */
        internal const val SNAPSHOT_TIMEOUT_MS = 1_500L
    }
}

/**
 * One chat-reader read, without content: the app in front ([packageName], null when nothing was read), how it
 * ended, and how many messages were found.
 */
data class AccessibilityAttempt(
    val packageName: String?,
    val outcome: AccessibilityConversationProvider.Outcome,
    val messages: Int = 0,
)
