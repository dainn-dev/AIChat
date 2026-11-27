/*
 * Copyright (C) 2026 AIChat
 */

package com.aichat.keyboard.ai

import com.aichat.keyboard.core.network.error.ApiResult
import com.aichat.keyboard.core.network.model.ChatRole
import com.aichat.keyboard.core.network.model.KeyboardChatMessage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/** The stateless chat endpoint (`POST /v1/keyboard/chat`): the answer to the newest turn of [turns]. */
interface AiChatBackend {
    suspend fun chat(turns: List<KeyboardChatMessage>): ApiResult<String>
}

/** The chat thread. It lives in process memory only; nothing is written to the device. */
data class AiChatState(
    val turns: List<KeyboardChatMessage> = emptyList(),
    val pending: Boolean = false,
    val failure: AiFailure? = null,
)

/**
 * The AI chat in the smartbar: the user types a question in the focused field, [send] moves it into the thread
 * (the field is cleared) and shows the answer, which [insert] puts at the cursor. Calls never throw.
 */
class AiChatController(
    private val backend: AiChatBackend,
    private val editor: AiEditorPort,
    private val scope: CoroutineScope,
    private val isIncognito: () -> Boolean,
) {
    private val _state = MutableStateFlow(AiChatState())
    val state: StateFlow<AiChatState> = _state.asStateFlow()

    private var job: Job? = null

    /** Sends the field's text as the next question; ignored while an answer is pending. */
    fun send() {
        if (_state.value.pending) return
        if (!editor.isAvailable()) return fail(AiFailure.UNAVAILABLE)
        val question = when (val read = editor.readAllText()) {
            FieldRead.TooLong -> return fail(AiFailure.TOO_LONG)
            FieldRead.Unreadable -> return fail(AiFailure.UNAVAILABLE)
            is FieldRead.Text -> read.text.trim()
        }
        if (question.isEmpty()) return fail(AiFailure.EMPTY_PROMPT)
        if (question.length > AiAssistController.MAX_TEXT_LENGTH) return fail(AiFailure.TOO_LONG)
        // The question moves into the thread; if the field cannot be cleared it would be sent twice.
        if (!editor.replaceAllText("")) return fail(AiFailure.UNAVAILABLE)
        _state.value = _state.value.copy(turns = _state.value.turns + KeyboardChatMessage(ChatRole.USER, question))
        ask()
    }

    /** Resends the thread after a failure; the last turn is the question that failed. */
    fun retry() {
        val s = _state.value
        if (s.failure == null || s.pending || s.turns.lastOrNull()?.role != ChatRole.USER) return
        ask()
    }

    /** Puts [answer] at the cursor. */
    fun insert(answer: String) {
        if (!editor.insertAtCursor(answer)) fail(AiFailure.UNAVAILABLE)
    }

    /** New chat: drops the thread and any running request. */
    fun clear() {
        job?.cancel()
        job = null
        _state.value = AiChatState()
    }

    /** The panel or keyboard closed: stops a request; an incognito keyboard also forgets the thread. */
    fun onClosed() {
        job?.cancel()
        job = null
        _state.value = if (isIncognito()) AiChatState() else _state.value.copy(pending = false)
    }

    private fun ask() {
        _state.value = _state.value.copy(pending = true, failure = null)
        val sent = _state.value.turns.takeLast(MAX_SENT_TURNS)
        job = scope.launch {
            val result = backend.chat(sent)
            _state.value = when (result) {
                is ApiResult.Failure -> _state.value.copy(pending = false, failure = result.error.toAiFailure())
                is ApiResult.Success ->
                    if (result.value.isBlank()) {
                        _state.value.copy(pending = false, failure = AiFailure.SERVER)
                    } else {
                        _state.value.copy(
                            turns = _state.value.turns + KeyboardChatMessage(ChatRole.ASSISTANT, result.value),
                            pending = false,
                        )
                    }
            }
        }
    }

    private fun fail(reason: AiFailure) {
        _state.value = _state.value.copy(failure = reason)
    }

    companion object {
        /** The backend accepts 1 to 12 turns. */
        const val MAX_SENT_TURNS = 12
    }
}
