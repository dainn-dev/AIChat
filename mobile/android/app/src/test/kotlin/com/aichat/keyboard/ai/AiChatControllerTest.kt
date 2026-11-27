package com.aichat.keyboard.ai

import com.aichat.keyboard.core.network.error.ApiError
import com.aichat.keyboard.core.network.error.ApiResult
import com.aichat.keyboard.core.network.model.ChatRole
import com.aichat.keyboard.core.network.model.KeyboardChatMessage
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import java.io.IOException
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

@OptIn(ExperimentalCoroutinesApi::class)
class AiChatControllerTest {
    private class FakeEditor(var text: String? = "Thủ đô của Pháp?", var available: Boolean = true) : AiEditorPort {
        val replaced = mutableListOf<String>()
        val inserted = mutableListOf<String>()
        var replaceWorks = true
        var insertWorks = true
        override fun isAvailable() = available
        override fun readAllText(): FieldRead = text?.let { FieldRead.Text(it) } ?: FieldRead.Unreadable
        override fun replaceAllText(text: String): Boolean {
            if (!replaceWorks) return false
            replaced += text
            this.text = text
            return true
        }
        override fun insertAtCursor(text: String): Boolean {
            if (!insertWorks) return false
            inserted += text
            return true
        }
    }

    private class FakeBackend(var result: ApiResult<String> = ApiResult.Success("Paris")) : AiChatBackend {
        val calls = mutableListOf<List<KeyboardChatMessage>>()
        var gate: CompletableDeferred<Unit>? = null
        override suspend fun chat(turns: List<KeyboardChatMessage>): ApiResult<String> {
            calls += turns
            gate?.await()
            return result
        }
    }

    private fun TestScope.chat(
        editor: AiEditorPort,
        backend: AiChatBackend,
        incognito: Boolean = false,
    ) = AiChatController(backend, editor, this, isIncognito = { incognito })

    private fun user(s: String) = KeyboardChatMessage(ChatRole.USER, s)
    private fun ai(s: String) = KeyboardChatMessage(ChatRole.ASSISTANT, s)

    @Test
    fun `send moves the question from the field into the thread and appends the answer`() = runTest {
        val editor = FakeEditor()
        val backend = FakeBackend()
        val c = chat(editor, backend)
        c.send()
        advanceUntilIdle()
        assertEquals(listOf(""), editor.replaced)
        assertEquals(listOf(user("Thủ đô của Pháp?"), ai("Paris")), c.state.value.turns)
        assertEquals(listOf(listOf(user("Thủ đô của Pháp?"))), backend.calls)
        assertEquals(false, c.state.value.pending)
        assertNull(c.state.value.failure)
    }

    @Test
    fun `send with an empty field fails as empty prompt without calling the backend`() = runTest {
        val backend = FakeBackend()
        val c = chat(FakeEditor(text = "   "), backend)
        c.send()
        advanceUntilIdle()
        assertEquals(AiFailure.EMPTY_PROMPT, c.state.value.failure)
        assertEquals(emptyList(), c.state.value.turns)
        assertEquals(0, backend.calls.size)
    }

    @Test
    fun `send on an unavailable field such as a password never calls the backend`() = runTest {
        val backend = FakeBackend()
        val editor = FakeEditor(available = false)
        val c = chat(editor, backend)
        c.send()
        advanceUntilIdle()
        assertEquals(AiFailure.UNAVAILABLE, c.state.value.failure)
        assertEquals(0, backend.calls.size)
        assertEquals(emptyList(), editor.replaced)
    }

    @Test
    fun `send fails when the field cannot be cleared and sends nothing`() = runTest {
        val backend = FakeBackend()
        val editor = FakeEditor().apply { replaceWorks = false }
        val c = chat(editor, backend)
        c.send()
        advanceUntilIdle()
        assertEquals(AiFailure.UNAVAILABLE, c.state.value.failure)
        assertEquals(emptyList(), c.state.value.turns)
        assertEquals(0, backend.calls.size)
    }

    @Test
    fun `a question longer than the limit fails as too long`() = runTest {
        val backend = FakeBackend()
        val c = chat(FakeEditor(text = "a".repeat(AiAssistController.MAX_TEXT_LENGTH + 1)), backend)
        c.send()
        advanceUntilIdle()
        assertEquals(AiFailure.TOO_LONG, c.state.value.failure)
        assertEquals(0, backend.calls.size)
    }

    @Test
    fun `only the newest 12 turns are sent and the last is the question`() = runTest {
        val backend = FakeBackend()
        val editor = FakeEditor(text = "q0")
        val c = chat(editor, backend)
        repeat(8) { i ->
            editor.text = "q$i"
            c.send()
            advanceUntilIdle()
        }
        // 8 questions and 8 answers are 16 turns; the 8th request carried the newest 12 of the first 15.
        val last = backend.calls.last()
        assertEquals(AiChatController.MAX_SENT_TURNS, last.size)
        assertEquals(user("q7"), last.last())
        assertEquals(16, c.state.value.turns.size)
        assertEquals(c.state.value.turns.takeLast(13).dropLast(1), last)
    }

    @Test
    fun `a failed answer keeps the question and retry resends it`() = runTest {
        val backend = FakeBackend(ApiResult.Failure(ApiError.Network(IOException("x"))))
        val c = chat(FakeEditor(), backend)
        c.send()
        advanceUntilIdle()
        assertEquals(AiFailure.NETWORK, c.state.value.failure)
        assertEquals(listOf(user("Thủ đô của Pháp?")), c.state.value.turns)
        backend.result = ApiResult.Success("Paris")
        c.retry()
        advanceUntilIdle()
        assertNull(c.state.value.failure)
        assertEquals(listOf(user("Thủ đô của Pháp?"), ai("Paris")), c.state.value.turns)
        assertEquals(2, backend.calls.size)
    }

    @Test
    fun `a blank answer is a server failure without an assistant turn`() = runTest {
        val c = chat(FakeEditor(), FakeBackend(ApiResult.Success("  ")))
        c.send()
        advanceUntilIdle()
        assertEquals(AiFailure.SERVER, c.state.value.failure)
        assertEquals(1, c.state.value.turns.size)
    }

    @Test
    fun `insert puts the answer at the cursor`() = runTest {
        val editor = FakeEditor()
        val c = chat(editor, FakeBackend())
        c.insert("Paris")
        assertEquals(listOf("Paris"), editor.inserted)
        assertNull(c.state.value.failure)
        editor.insertWorks = false
        c.insert("Paris")
        assertEquals(AiFailure.UNAVAILABLE, c.state.value.failure)
    }

    @Test
    fun `closing in incognito clears the thread, otherwise it is kept`() = runTest {
        val kept = chat(FakeEditor(), FakeBackend())
        kept.send()
        advanceUntilIdle()
        kept.onClosed()
        assertEquals(2, kept.state.value.turns.size)

        val gone = chat(FakeEditor(), FakeBackend(), incognito = true)
        gone.send()
        advanceUntilIdle()
        gone.onClosed()
        assertEquals(emptyList(), gone.state.value.turns)
    }

    @Test
    fun `a second send while pending is ignored`() = runTest {
        val backend = FakeBackend().apply { gate = CompletableDeferred() }
        val editor = FakeEditor()
        val c = chat(editor, backend)
        c.send()
        advanceUntilIdle()
        assertEquals(true, c.state.value.pending)
        editor.text = "another"
        c.send()
        advanceUntilIdle()
        assertEquals(1, backend.calls.size)
        backend.gate!!.complete(Unit)
        advanceUntilIdle()
        assertEquals(2, c.state.value.turns.size)
    }

    @Test
    fun `clear cancels the request and empties the thread`() = runTest {
        val backend = FakeBackend().apply { gate = CompletableDeferred() }
        val c = chat(FakeEditor(), backend)
        c.send()
        advanceUntilIdle()
        c.clear()
        backend.gate!!.complete(Unit)
        advanceUntilIdle()
        assertEquals(AiChatState(), c.state.value)
    }
}
