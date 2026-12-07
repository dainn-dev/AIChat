/*
 * Copyright (C) 2026 AIChat
 */

package com.aichat.keyboard.ai

import android.content.Context
import android.util.Log
import android.view.inputmethod.InputConnection
import com.aichat.keyboard.core.network.AiChat
import com.aichat.keyboard.core.network.AiChatClient
import com.aichat.keyboard.core.network.error.ApiError
import com.aichat.keyboard.core.network.error.ApiResult
import com.aichat.keyboard.core.network.error.errorOrNull
import com.aichat.keyboard.core.network.error.map
import com.aichat.keyboard.core.network.model.AiContentReportRequest
import com.aichat.keyboard.core.network.model.KeyboardChatMessage
import com.aichat.keyboard.core.network.model.KeyboardChatRequest
import com.aichat.keyboard.core.network.model.KeyboardCorrectRequest
import com.aichat.keyboard.core.network.model.KeyboardReplyRequest
import com.aichat.keyboard.core.network.model.KeyboardRewriteRequest
import com.aichat.keyboard.core.network.model.KeyboardSummarizeRequest
import com.aichat.keyboard.core.network.model.KeyboardTextSummarizeRequest
import com.aichat.keyboard.core.network.model.KeyboardWriteRequest
import com.aichat.keyboard.core.network.model.OutputLang
import com.aichat.keyboard.core.network.model.Tone
import com.aichat.keyboard.reply.AccessibilityConversationProvider
import com.aichat.keyboard.reply.CaptureResult
import com.aichat.keyboard.reply.CapturedConversation
import com.aichat.keyboard.reply.ClipboardConversationProvider
import com.aichat.keyboard.reply.ConversationCapturer
import com.aichat.keyboard.core.network.model.KeyboardTranslateRequest
import com.aichat.keyboard.sticker.suggest.StickerSuggestLogic
import com.aichat.keyboard.telemetry.AiChatTelemetry
import dev.patrickgold.florisboard.FlorisImeService
import dev.patrickgold.florisboard.editorInstance
import dev.patrickgold.florisboard.ime.editor.EditorInstance
import dev.patrickgold.florisboard.ime.keyboard.KeyboardManager
import dev.patrickgold.florisboard.ime.text.key.KeyVariation
import dev.patrickgold.florisboard.keyboardManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

/**
 * Per-process entry point of the smartbar AI button. The controller lives as long as the app process, like
 * [AiChat]; [onFieldChanged] drops any running request when the user moves to another field.
 */
object AiAssist {
    @Volatile
    private var controller: AiAssistController? = null

    fun controller(context: Context): AiAssistController =
        controller ?: synchronized(this) {
            controller ?: create(context.applicationContext).also { controller = it }
        }

    @Volatile
    private var chatController: AiChatController? = null

    internal fun chat(context: Context): AiChatController =
        chatController ?: synchronized(this) {
            chatController ?: createChat(context.applicationContext).also { chatController = it }
        }

    private fun createChat(appContext: Context): AiChatController {
        val editorInstance by appContext.editorInstance()
        val keyboardManager by appContext.keyboardManager()
        val client = AiChat.client(appContext)
        val isIncognito = { keyboardManager.activeState.isIncognitoMode }
        return AiChatController(
            backend = AiChatTextBackend(client, isIncognito),
            editor = ImeAiEditorPort(editorInstance, keyboardManager),
            scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate),
            isIncognito = isIncognito,
            onBackendFailure = { AiChatTelemetry.onAiFailure(AiAction.Chat, it) },
            reportContent = { text -> client.reportAiContent(AiContentReportRequest("keyboard", "chat", text)) },
        )
    }

    /** New field or keyboard closed: a result must never land in a different field. */
    fun onFieldChanged() {
        controller?.reset()
    }

    private fun create(appContext: Context): AiAssistController {
        val editorInstance by appContext.editorInstance()
        val keyboardManager by appContext.keyboardManager()
        val clipboard = ClipboardConversationProvider(appContext)
        return AiAssistController(
            backend = AiChatTextBackend(
                client = AiChat.client(appContext),
                // Incognito keyboard (private fields / incognito mode): the backend must not store the chat.
                isIncognito = { keyboardManager.activeState.isIncognitoMode },
            ),
            editor = ImeAiEditorPort(editorInstance, keyboardManager),
            scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate),
            // Order matters: the first provider that finds the chat wins.
            capturer = ConversationCapturer(
                listOf(
                    AccessibilityConversationProvider(appContext, onAttempt = AiChatTelemetry::onCaptureAttempt),
                    clipboard,
                ),
            ),
            onBackendFailure = AiChatTelemetry::onAiFailure,
            reportContent = { report ->
                AiChat.client(appContext).reportAiContent(
                    AiContentReportRequest(surface = "keyboard", action = report.action.reportId(), content = report.content),
                )
            },
            // The translate button translates a message the user just copied, with the same checks (recent, plain
            // text, not a code or login, not the user's own draft) as replies to a copied message.
            copiedText = {
                (clipboard.capture() as? CaptureResult.Captured)?.conversation?.messages?.firstOrNull()?.content
            },
            copiedSummaryText = { clipboard.fullCopiedText(AiAssistController.SUMMARIZE_MAX_LENGTH) },
            onChatClosed = { chatController?.onClosed() },
            onChatReset = { chatController?.clear() },
        )
    }
}

/** The `action` id of `POST /v1/ai/reports`. */
internal fun AiAction.reportId(): String = when (this) {
    is AiAction.Reply -> "reply"
    AiAction.Summarize, is AiAction.SummarizeText -> "summarize"
    is AiAction.Rewrite, is AiAction.Rephrase -> "rewrite"
    AiAction.Chat -> "chat"
    is AiAction.Write -> "write"
    AiAction.Correct -> "correct"
    is AiAction.Translate -> "translate"
}

/** The backend's keyboard endpoints (`/v1/keyboard/reply|summarize|rewrite|correct|translate`). */
internal class AiChatTextBackend(
    private val client: AiChatClient,
    private val isIncognito: () -> Boolean,
) : AiTextBackend, AiChatBackend {
    override suspend fun reply(conversation: CapturedConversation, tone: Tone): ApiResult<ReplySuggestions> {
        val request = KeyboardReplyRequest(
            conversation = conversation.messages,
            tone = tone,
            count = REPLY_COUNT,
            platform = conversation.platform,
            contactLabel = conversation.contactLabel,
            remember = if (isIncognito()) false else null,
        )
        val result = client.reply(request).map { response ->
            ReplySuggestions(
                replies = response.suggestions.map { it.text },
                // Unknown tag names (a newer backend) are dropped.
                stickerTags = StickerSuggestLogic.tagsFromWire(response.stickerTags),
            )
        }
        result.errorOrNull()?.let { Log.w(TAG, "Reply failed: ${it.logSummary()}") }
        return result
    }

    override suspend fun summarize(conversation: CapturedConversation, lang: OutputLang?): ApiResult<ConversationSummary> {
        // No platform or remember: a summary never stores the chat; the contact only scopes the memories read.
        val request = KeyboardSummarizeRequest(
            conversation = conversation.messages,
            lang = lang,
            contactLabel = conversation.contactLabel,
        )
        val result = client.summarize(request).map { response ->
            ConversationSummary(
                text = response.summary.trim().takeUnless { response.degraded || it.isEmpty() },
                interestScore = response.interestScore.coerceIn(0, 100),
                redFlags = response.redFlags.map { it.message.trim() }.filter { it.isNotEmpty() },
            )
        }
        result.errorOrNull()?.let { Log.w(TAG, "Summarize failed: ${it.logSummary()}") }
        return result
    }

    override suspend fun run(action: AiAction, text: String): ApiResult<String> {
        val result = when (action) {
            // `lang` omitted: the backend answers in the language of the text.
            is AiAction.Rewrite -> client.rewrite(KeyboardRewriteRequest(text = text, tone = action.tone)).map { it.text }
            is AiAction.Rephrase -> client.rewrite(KeyboardRewriteRequest(text = text, mode = action.mode)).map { it.text }
            is AiAction.SummarizeText -> client.summarizeText(KeyboardTextSummarizeRequest(text, action.lang)).map { it.text }
            is AiAction.Write -> client.write(KeyboardWriteRequest(instruction = text, lang = action.lang)).map { it.text }
            AiAction.Correct -> client.correct(KeyboardCorrectRequest(text = text)).map { it.text }
            is AiAction.Translate ->
                client.translate(KeyboardTranslateRequest(text = text, targetLang = action.targetLang)).map { it.text }
            // Replies go through reply(); the controller never routes them here.
            is AiAction.Reply -> error("Reply is not a text transform")
            AiAction.Summarize, AiAction.Chat -> error("Action has a separate backend method")
        }
        result.errorOrNull()?.let { Log.w(TAG, "${action::class.simpleName} failed: ${it.logSummary()}") }
        return result
    }

    override suspend fun chat(turns: List<KeyboardChatMessage>): ApiResult<String> =
        client.chat(KeyboardChatRequest(messages = turns)).map { it.text }

    /**
     * Error class and HTTP status only. The server's message and validation fields can echo request content, and
     * the user's text must never reach the log.
     */
    private fun ApiError.logSummary(): String {
        val status = when (this) {
            is ApiError.Unauthorized -> 401
            is ApiError.Upstream -> status
            is ApiError.Unknown -> status
            else -> null
        }
        val name = when (this) {
            is ApiError.Network -> "Network(${cause.javaClass.simpleName})"
            else -> javaClass.simpleName
        }
        return if (status != null) "$name status=$status" else name
    }

    private companion object {
        const val TAG = "AiAssist"
        const val REPLY_COUNT = 3
    }
}

/**
 * The whole focused field through the [InputConnection]: the text before the cursor, the selection and the text
 * after it. Reads are capped just above the backend limit; a read that hits the cap on either side is reported as
 * [FieldRead.TooLong] (and replace-all refuses it), so a long field is never cut or partly deleted.
 */
internal class ImeAiEditorPort(
    private val editorInstance: EditorInstance,
    private val keyboardManager: KeyboardManager,
) : AiEditorPort {
    override fun isAvailable(): Boolean =
        FlorisImeService.currentInputConnection() != null &&
            !editorInstance.activeInfo.isRawInputEditor &&
            keyboardManager.activeState.keyVariation != KeyVariation.PASSWORD

    override fun readAllText(): FieldRead = readText(READ_LIMIT)

    override fun readSummaryText(): FieldRead = readText(AiAssistController.SUMMARIZE_MAX_LENGTH + 1)

    private fun readText(limit: Int): FieldRead {
        val ic = FlorisImeService.currentInputConnection() ?: return FieldRead.Unreadable
        editorInstance.viInput.finishWord()
        ic.finishComposingText()
        val snapshot = ic.snapshot(limit) ?: return FieldRead.Unreadable
        return if (snapshot.isTruncated) FieldRead.TooLong else FieldRead.Text(snapshot.text)
    }

    override fun peekAllText(): FieldRead {
        val ic = FlorisImeService.currentInputConnection() ?: return FieldRead.Unreadable
        val snapshot = ic.snapshot() ?: return FieldRead.Unreadable
        return if (snapshot.isTruncated) FieldRead.TooLong else FieldRead.Text(snapshot.text)
    }

    override fun replaceAllText(text: String): Boolean {
        val ic = FlorisImeService.currentInputConnection() ?: return false
        editorInstance.viInput.reset()
        ic.beginBatchEdit()
        try {
            ic.finishComposingText()
            val snapshot = ic.snapshot() ?: return false
            // Deleting only the visible part of a longer field would lose text that undo cannot bring back.
            if (snapshot.isTruncated) return false
            if (snapshot.selected.isNotEmpty()) ic.commitText("", 1)
            ic.deleteSurroundingText(snapshot.before.length, snapshot.after.length)
            return ic.commitText(text, 1)
        } finally {
            ic.endBatchEdit()
        }
    }

    override fun insertAtCursor(text: String): Boolean {
        if (!isAvailable()) return false
        val ic = FlorisImeService.currentInputConnection() ?: return false
        editorInstance.viInput.finishWord()
        ic.finishComposingText()
        return ic.commitText(text, 1)
    }

    private class Snapshot(val before: String, val selected: String, val after: String, val limit: Int) {
        val text: String get() = before + selected + after

        /** A side read up to the cap may continue past it. */
        val isTruncated: Boolean get() = before.length >= limit || after.length >= limit
    }

    private fun InputConnection.snapshot(limit: Int = READ_LIMIT): Snapshot? {
        val before = getTextBeforeCursor(limit, 0)
        val after = getTextAfterCursor(limit, 0)
        if (before == null && after == null) return null
        return Snapshot(
            before = before?.toString().orEmpty(),
            selected = getSelectedText(0)?.toString().orEmpty(),
            after = after?.toString().orEmpty(),
            limit = limit,
        )
    }

    private companion object {
        const val READ_LIMIT = AiAssistController.MAX_TEXT_LENGTH + 1
    }
}
