/*
 * Copyright (C) 2026 AIChat
 */

package com.aichat.keyboard.ai

import com.aichat.keyboard.core.network.error.ApiError
import com.aichat.keyboard.core.network.error.ApiResult
import com.aichat.keyboard.core.network.model.ChatRole
import com.aichat.keyboard.core.network.model.KeyboardChatMessage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/** The stateless chat endpoint (`POST /v1/keyboard/chat`): answers the newest turn of [turns]. */
interface AiChatBackend {
    suspend fun chat(turns: List<KeyboardChatMessage>): ApiResult<String>
}

/** The full display thread is process-local; only a bounded window is sent with each question. */
data class AiChatState(
    val turns: List<KeyboardChatMessage> = emptyList(),
    val pending: Boolean = false,
    val failure: AiFailure? = null,
    /** A backend failure left an unanswered question that can be explicitly retried. */
    val canRetry: Boolean = false,
)

/**
 * Chat in the smartbar. The user types a question in the focused field, [send] moves it into the thread,
 * and [insert] puts an answer at the cursor. Use the IME thread for calls and [scope].
 */
class AiChatController(
    private val backend: AiChatBackend,
    private val editor: AiEditorPort,
    private val scope: CoroutineScope,
    private val isIncognito: () -> Boolean,
    /** Called for a failed backend call (null means an unusable response or unexpected exception). */
    private val onBackendFailure: (ApiError?) -> Unit = {},
    /** Reports just the chosen assistant answer. Map the action to `chat`. */
    private val reportContent: suspend (String) -> Unit = {},
) {
    private val _state = MutableStateFlow(AiChatState())
    val state: StateFlow<AiChatState> = _state.asStateFlow()

    private var job: Job? = null
    private var requestId = 0L
    private var incognito = isIncognito()

    /** Reads the focused field as the next question. A failed clear never sends anything. */
    fun send() {
        onPrivacyModeChanged()
        val s = state.value
        if (s.pending) return
        if (!editor.isAvailable()) return fail(AiFailure.UNAVAILABLE)
        val raw = when (val read = editor.readAllText()) {
            FieldRead.TooLong -> return fail(AiFailure.TOO_LONG)
            FieldRead.Unreadable -> return fail(AiFailure.UNAVAILABLE)
            is FieldRead.Text -> read.text
        }
        val question = raw.withoutNulAndInvalidSurrogates().trim()
        if (question.isEmpty()) return fail(AiFailure.EMPTY_TEXT)
        if (question.length > MAX_TURN_LENGTH) return fail(AiFailure.TOO_LONG)
        // Never clear a newer draft or re-send an unanswered question as part of a new request.
        if (editor.peekAllText() != FieldRead.Text(raw)) return fail(AiFailure.TEXT_CHANGED)
        if (!editor.replaceAllText("")) return fail(AiFailure.UNAVAILABLE)
        val previous = if (s.turns.lastOrNull()?.role == ChatRole.USER) s.turns.dropLast(1) else s.turns
        ask(previous + KeyboardChatMessage(ChatRole.USER, question))
    }

    /** Retry only in an available, still-empty field; do not touch a new draft. */
    fun retry() {
        onPrivacyModeChanged()
        val s = state.value
        if (!s.canRetry || s.pending) return
        if (!editor.isAvailable()) return fail(AiFailure.UNAVAILABLE)
        when (val read = editor.peekAllText()) {
            is FieldRead.Text -> if (read.text.isNotEmpty()) return fail(AiFailure.TEXT_CHANGED)
            FieldRead.TooLong -> return fail(AiFailure.TOO_LONG)
            FieldRead.Unreadable -> return fail(AiFailure.UNAVAILABLE)
        }
        ask(s.turns)
    }

    /** Insert the selected, still-current answer rather than something captured by a stale panel callback. */
    fun insert(turn: KeyboardChatMessage) {
        onPrivacyModeChanged()
        if (state.value.pending || !containsAnswer(turn)) return
        if (!editor.isAvailable() || !editor.insertAtCursor(turn.content)) {
            fail(AiFailure.UNAVAILABLE)
        } else if (!state.value.canRetry) {
            _state.value = state.value.copy(failure = null)
        }
    }

    /** Queues a user-initiated report. Like other keyboard AI reports, this is best effort. */
    fun reportAnswer(turn: KeyboardChatMessage): Boolean {
        onPrivacyModeChanged()
        if (!editor.isAvailable() || !containsAnswer(turn)) return false
        val content = turn.content.trim().takeUtf16Safe(MAX_REPORT_LENGTH)
        if (content.isBlank()) return false
        scope.launch {
            if (!editor.isAvailable()) return@launch
            try {
                reportContent(content)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // Reporting does not block chat or change the displayed answer.
            }
        }
        return true
    }

    /** New chat or editor context change: forget the thread and invalidate in-flight work. */
    fun clear() {
        cancelRequest()
        _state.value = AiChatState()
    }

    /** Closing normally keeps the thread in this field. Incognito always erases it on close. */
    fun onClosed() {
        onPrivacyModeChanged()
        if (incognito) {
            clear()
        } else {
            cancelRequest()
            _state.value = state.value.copy(pending = false)
        }
    }

    internal fun onPrivacyModeChanged() {
        val now = isIncognito()
        if (incognito == now) return
        incognito = now
        clear()
    }

    private fun containsAnswer(turn: KeyboardChatMessage): Boolean =
        turn.role == ChatRole.ASSISTANT && state.value.turns.any { it === turn }

    private fun ask(turns: List<KeyboardChatMessage>) {
        val sent = boundedHistory(turns)
        val id = ++requestId
        _state.value = AiChatState(turns = turns, pending = true)
        job = scope.launch {
            if (!editor.isAvailable()) {
                _state.value = AiChatState(turns = turns, failure = AiFailure.UNAVAILABLE)
                return@launch
            }
            try {
                val result = backend.chat(sent)
                ensureActive()
                if (!isCurrent(id)) return@launch
                when (result) {
                    is ApiResult.Failure -> backendFailed(result.error)
                    is ApiResult.Success -> {
                        val answer = result.value.withoutNulAndInvalidSurrogates()
                        if (answer.isBlank()) {
                            backendFailed(null)
                        } else {
                            _state.value = AiChatState(turns + KeyboardChatMessage(ChatRole.ASSISTANT, answer))
                        }
                    }
                }
            } catch (e: CancellationException) {
                if (isCurrent(id)) _state.value = state.value.copy(pending = false)
                throw e
            } catch (_: Exception) {
                if (isCurrent(id)) backendFailed(null)
            }
        }
    }

    private fun backendFailed(error: ApiError?) {
        _state.value = state.value.copy(pending = false, failure = error?.toAiFailure() ?: AiFailure.SERVER, canRetry = true)
        try {
            onBackendFailure(error)
        } catch (_: Exception) {
            // Telemetry must not affect the result or prevent retry.
        }
    }

    private fun isCurrent(id: Long): Boolean {
        onPrivacyModeChanged()
        return requestId == id
    }

    private fun cancelRequest() {
        requestId++
        job?.cancel()
        job = null
    }

    private fun fail(reason: AiFailure) {
        _state.value = state.value.copy(failure = reason)
    }

    companion object {
        private const val MAX_SENT_TURNS = 12
        private const val MAX_TURN_LENGTH = 2_000
        private const val MAX_HISTORY_LENGTH = 12_000
        private const val MAX_REPORT_LENGTH = 4_000

        /** Keep the newest contiguous window. The editor's validated last question is always preserved. */
        internal fun boundedHistory(turns: List<KeyboardChatMessage>): List<KeyboardChatMessage> {
            val newestFirst = mutableListOf<KeyboardChatMessage>()
            var used = 0
            for (turn in turns.asReversed().take(MAX_SENT_TURNS)) {
                // Bound both the per-turn and aggregate sizes in UTF-16, never splitting a surrogate pair.
                val content = turn.content.takeUtf16Safe(MAX_TURN_LENGTH)
                if (used + content.length > MAX_HISTORY_LENGTH) break
                newestFirst += turn.copy(content = content)
                used += content.length
            }
            return newestFirst.asReversed()
        }
    }
}

/** Strip NUL and lone surrogates, retaining valid supplementary code points. */
private fun String.withoutNulAndInvalidSurrogates(): String = buildString(length) {
    var i = 0
    while (i < this@withoutNulAndInvalidSurrogates.length) {
        val c = this@withoutNulAndInvalidSurrogates[i++]
        when {
            c == '\u0000' || c.isLowSurrogate() -> Unit
            !c.isHighSurrogate() -> append(c)
            i < this@withoutNulAndInvalidSurrogates.length && this@withoutNulAndInvalidSurrogates[i].isLowSurrogate() -> {
                append(c)
                append(this@withoutNulAndInvalidSurrogates[i++])
            }
        }
    }
}

private fun String.takeUtf16Safe(limit: Int): String {
    if (length <= limit) return this
    val end = if (this[limit - 1].isHighSurrogate() && this[limit].isLowSurrogate()) limit - 1 else limit
    return substring(0, end)
}
