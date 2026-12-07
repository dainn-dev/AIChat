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
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

@OptIn(ExperimentalCoroutinesApi::class)
class AiChatControllerTest {
    private class FakeEditor(var text: String? = "What is the capital of France?", var available: Boolean = true) : AiEditorPort {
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
        incognito: () -> Boolean = { false },
        failures: MutableList<ApiError?> = mutableListOf(),
        reports: MutableList<String> = mutableListOf(),
    ) = AiChatController(
        backend = backend,
        editor = editor,
        scope = this,
        isIncognito = incognito,
        onBackendFailure = { failures += it },
        reportContent = { reports += it },
    )

    private fun user(s: String) = KeyboardChatMessage(ChatRole.USER, s)
    private fun ai(s: String) = KeyboardChatMessage(ChatRole.ASSISTANT, s)

    @Test
    fun `send clears field, adds user and displays full answer`() = runTest {
        val editor = FakeEditor()
        val backend = FakeBackend(ApiResult.Success("A long, complete answer"))
        val c = chat(editor, backend)
        c.send()
        advanceUntilIdle()
        assertEquals(listOf(""), editor.replaced)
        assertEquals(listOf(user("What is the capital of France?"), ai("A long, complete answer")), c.state.value.turns)
        assertEquals(listOf(listOf(user("What is the capital of France?"))), backend.calls)
        assertFalse(c.state.value.pending)
        assertNull(c.state.value.failure)
    }

    @Test
    fun `empty unavailable and uneditable fields never call backend`() = runTest {
        val backend = FakeBackend()
        val empty = chat(FakeEditor(text = "  "), backend)
        empty.send()
        assertEquals(AiFailure.EMPTY_TEXT, empty.state.value.failure)
        assertEquals(0, backend.calls.size)

        val unavailableEditor = FakeEditor(available = false)
        val unavailable = chat(unavailableEditor, backend)
        unavailable.send()
        assertEquals(AiFailure.UNAVAILABLE, unavailable.state.value.failure)
        assertTrue(unavailableEditor.replaced.isEmpty())

        val unclearedEditor = FakeEditor().apply { replaceWorks = false }
        val uncleared = chat(unclearedEditor, backend)
        uncleared.send()
        assertEquals(AiFailure.UNAVAILABLE, uncleared.state.value.failure)
        assertEquals(0, backend.calls.size)
    }

    @Test
    fun `question is capped at 2000 utf16 units and NUL is removed safely`() = runTest {
        val backend = FakeBackend()
        val tooLong = chat(FakeEditor(text = "a".repeat(2_001)), backend)
        tooLong.send()
        assertEquals(AiFailure.TOO_LONG, tooLong.state.value.failure)
        assertEquals(0, backend.calls.size)

        val editor = FakeEditor(text = "A\u0000😀")
        val c = chat(editor, backend)
        c.send()
        advanceUntilIdle()
        assertEquals(user("A😀"), backend.calls.single().single())
    }

    @Test
    fun `requests preserve newest contiguous history and aggregate UTF16 budget`() = runTest {
        val turns = buildList {
            repeat(8) { i -> add(user("q$i")); add(ai("a$i")) }
            add(user("q8"))
        }
        val sent = AiChatController.run { boundedHistory(turns) }
        assertEquals(12, sent.size)
        assertEquals(turns.takeLast(12), sent)
        assertEquals(user("q8"), sent.last())

        val enormous = (0..12).map { user("😀".repeat(1_000)) }
        val bounded = AiChatController.run { boundedHistory(enormous) }
        assertEquals(6, bounded.size)
        assertTrue(bounded.all { it.content.length == 2_000 })
        assertEquals(12_000, bounded.sumOf { it.content.length })
        assertEquals(enormous.takeLast(6), bounded)
    }

    @Test
    fun `failure retries only with unchanged empty editor`() = runTest {
        val failures = mutableListOf<ApiError?>()
        val backend = FakeBackend(ApiResult.Failure(ApiError.Network(IOException("offline"))))
        val editor = FakeEditor()
        val c = chat(editor, backend, failures = failures)
        c.send()
        advanceUntilIdle()
        assertEquals(AiFailure.NETWORK, c.state.value.failure)
        assertTrue(c.state.value.canRetry)
        assertEquals(listOf(user("What is the capital of France?")), c.state.value.turns)
        assertEquals(1, failures.size)

        editor.text = "a new draft"
        c.retry()
        assertEquals(AiFailure.TEXT_CHANGED, c.state.value.failure)
        assertEquals(1, backend.calls.size)

        editor.text = ""
        backend.result = ApiResult.Success("Paris")
        c.retry()
        advanceUntilIdle()
        assertEquals(listOf(user("What is the capital of France?"), ai("Paris")), c.state.value.turns)
        assertEquals(2, backend.calls.size)
    }

    @Test
    fun `blank response is reported as backend failure and is not appended`() = runTest {
        val failures = mutableListOf<ApiError?>()
        val c = chat(FakeEditor(), FakeBackend(ApiResult.Success(" \u0000 ")), failures = failures)
        c.send()
        advanceUntilIdle()
        assertEquals(AiFailure.SERVER, c.state.value.failure)
        assertEquals(1, c.state.value.turns.size)
        assertEquals(listOf<ApiError?>(null), failures)
    }

    @Test
    fun `insert and report accept only an answer from current thread`() = runTest {
        val editor = FakeEditor()
        val reports = mutableListOf<String>()
        val c = chat(editor, FakeBackend(), reports = reports)
        c.send()
        advanceUntilIdle()
        val answer = c.state.value.turns.last()
        assertTrue(c.reportAnswer(answer))
        advanceUntilIdle()
        assertEquals(listOf("Paris"), reports)
        c.insert(answer)
        assertEquals(listOf("Paris"), editor.inserted)

        c.clear()
        assertFalse(c.reportAnswer(answer))
        c.insert(answer)
        assertEquals(1, editor.inserted.size)
    }

    @Test
    fun `editor failure on insert is surfaced`() = runTest {
        val editor = FakeEditor().apply { insertWorks = false }
        val c = chat(editor, FakeBackend())
        c.send()
        advanceUntilIdle()
        c.insert(c.state.value.turns.last())
        assertEquals(AiFailure.UNAVAILABLE, c.state.value.failure)
    }

    @Test
    fun `closing cancels stale request and incognito close clears thread`() = runTest {
        val backend = FakeBackend().apply { gate = CompletableDeferred() }
        val c = chat(FakeEditor(), backend)
        c.send()
        advanceUntilIdle()
        c.onClosed()
        assertFalse(c.state.value.pending)
        backend.gate!!.complete(Unit)
        advanceUntilIdle()
        assertEquals(1, c.state.value.turns.size)

        val editor = FakeEditor()
        var incognito = true
        val private = chat(editor, FakeBackend(), incognito = { incognito })
        private.send()
        advanceUntilIdle()
        private.onClosed()
        assertEquals(AiChatState(), private.state.value)
        incognito = false
    }

    @Test
    fun `incognito mode change erases an existing thread`() = runTest {
        var incognito = false
        val c = chat(FakeEditor(), FakeBackend(), incognito = { incognito })
        c.send()
        advanceUntilIdle()
        incognito = true
        c.onPrivacyModeChanged()
        assertEquals(AiChatState(), c.state.value)
    }

    @Test
    fun `second send while pending is ignored`() = runTest {
        val backend = FakeBackend().apply { gate = CompletableDeferred() }
        val editor = FakeEditor()
        val c = chat(editor, backend)
        c.send()
        advanceUntilIdle()
        editor.text = "another question"
        c.send()
        assertEquals(1, backend.calls.size)
        backend.gate!!.complete(Unit)
        advanceUntilIdle()
        assertEquals(2, c.state.value.turns.size)
    }

    @Test
    fun `clear invalidates canceled request`() = runTest {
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
