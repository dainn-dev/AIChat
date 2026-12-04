package com.aichat.keyboard.ai

import com.aichat.keyboard.core.network.error.ApiError
import com.aichat.keyboard.core.network.error.ApiResult
import com.aichat.keyboard.core.network.model.RewriteMode
import com.aichat.keyboard.core.network.model.Tone
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import java.io.IOException
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

@OptIn(ExperimentalCoroutinesApi::class)
class AiAssistControllerTest {
    private class FakeEditor(var text: String? = "xin chao", var available: Boolean = true) : AiEditorPort {
        val replaced = mutableListOf<String>()

        /** The field is longer than the read cap: only part of it is visible. */
        var truncated = false
        var replaceWorks = true
        var insertWorks = true
        val inserted = mutableListOf<String>()
        override fun insertAtCursor(text: String): Boolean {
            if (!insertWorks) return false
            inserted += text
            return true
        }
        override fun isAvailable() = available
        override fun readAllText(): FieldRead = when {
            truncated -> FieldRead.TooLong
            else -> text?.let { FieldRead.Text(it) } ?: FieldRead.Unreadable
        }
        override fun replaceAllText(text: String): Boolean {
            if (!replaceWorks || truncated) return false
            replaced += text
            this.text = text
            return true
        }
    }

    private class FakeBackend(var result: ApiResult<String> = ApiResult.Success("Xin chào!")) : AiTextBackend {
        val calls = mutableListOf<Pair<AiAction, String>>()
        var gate: CompletableDeferred<Unit>? = null
        override suspend fun run(action: AiAction, text: String): ApiResult<String> {
            calls += action to text
            gate?.await()
            return result
        }

        override suspend fun reply(
            conversation: com.aichat.keyboard.reply.CapturedConversation,
            tone: Tone,
        ): ApiResult<ReplySuggestions> = ApiResult.Success(ReplySuggestions(emptyList()))
    }

    private fun TestScope.controller(editor: AiEditorPort, backend: AiTextBackend) =
        AiAssistController(backend, editor, this)

    private fun TestScope.controller(editor: AiEditorPort, backend: AiTextBackend, copiedLong: String?) =
        AiAssistController(backend, editor, this, copiedLongText = { copiedLong })

    private val friendly = AiAction.Rewrite(Tone.FRIENDLY)

    @Test
    fun `toggle opens and closes the panel`() = runTest {
        val c = controller(FakeEditor(), FakeBackend())
        assertEquals(AiAssistState.Closed, c.state.value)
        c.toggle()
        assertEquals(AiAssistState.Ready, c.state.value)
        c.toggle()
        assertEquals(AiAssistState.Closed, c.state.value)
    }

    @Test
    fun `successful rewrite replaces the field text and offers undo`() = runTest {
        val editor = FakeEditor(text = "  xin chao  ")
        val backend = FakeBackend()
        val c = controller(editor, backend)
        c.toggle()

        c.run(friendly)
        advanceUntilIdle()

        assertEquals(listOf<Pair<AiAction, String>>(friendly to "xin chao"), backend.calls)
        assertEquals(listOf("Xin chào!"), editor.replaced)
        assertEquals(AiAssistState.Done(original = "  xin chao  ", applied = "Xin chào!"), c.state.value)
    }

    @Test
    fun `undo restores the original text and returns to ready`() = runTest {
        val editor = FakeEditor(text = "xin chao")
        val c = controller(editor, FakeBackend())
        c.run(friendly)
        advanceUntilIdle()

        c.undo()

        assertEquals("xin chao", editor.text)
        assertEquals(AiAssistState.Ready, c.state.value)
    }

    @Test
    fun `empty field fails without calling the backend`() = runTest {
        val backend = FakeBackend()
        val c = controller(FakeEditor(text = "   "), backend)
        c.run(friendly)
        advanceUntilIdle()
        assertEquals(AiAssistState.Failed(AiFailure.EMPTY_TEXT), c.state.value)
        assertTrue(backend.calls.isEmpty())
    }

    @Test
    fun `text over the backend limit fails without calling the backend`() = runTest {
        val backend = FakeBackend()
        val c = controller(FakeEditor(text = "a".repeat(AiAssistController.MAX_TEXT_LENGTH + 1)), backend)
        c.run(friendly)
        advanceUntilIdle()
        assertEquals(AiAssistState.Failed(AiFailure.TOO_LONG), c.state.value)
        assertTrue(backend.calls.isEmpty())
    }

    @Test
    fun `unavailable editor such as a password field never sends text`() = runTest {
        val backend = FakeBackend()
        val c = controller(FakeEditor(available = false), backend)
        c.run(friendly)
        advanceUntilIdle()
        assertEquals(AiAssistState.Failed(AiFailure.UNAVAILABLE), c.state.value)
        assertTrue(backend.calls.isEmpty())
    }

    @Test
    fun `backend errors map to user facing failures`() = runTest {
        val cases = listOf(
            ApiError.Unauthorized("x") to AiFailure.NOT_SIGNED_IN,
            ApiError.InsufficientBalance("x", 50L, 0L, "reply") to AiFailure.BALANCE,
            ApiError.QuotaExceeded("x", 20, "rewrite") to AiFailure.QUOTA,
            ApiError.Network(IOException("offline")) to AiFailure.NETWORK,
            // A slow model is not a dead network: the phone is online, the AI just took too long.
            ApiError.Network(java.net.SocketTimeoutException("timeout")) to AiFailure.TIMEOUT,
            ApiError.Upstream("x", 502) to AiFailure.SERVER,
            ApiError.Validation("x") to AiFailure.SERVER,
        )
        for ((error, expected) in cases) {
            val editor = FakeEditor()
            val c = controller(editor, FakeBackend(result = ApiResult.Failure(error)))
            c.run(friendly)
            advanceUntilIdle()
            assertEquals(AiAssistState.Failed(expected), c.state.value, "for $error")
            assertTrue(editor.replaced.isEmpty())
        }
    }

    @Test
    fun `result is dropped when the user edited the field while waiting`() = runTest {
        val editor = FakeEditor(text = "xin chao")
        val backend = FakeBackend().apply { gate = CompletableDeferred() }
        val c = controller(editor, backend)
        c.run(friendly)
        advanceUntilIdle()
        assertEquals(AiAssistState.Loading(friendly), c.state.value)

        editor.text = "xin chao ban"
        backend.gate!!.complete(Unit)
        advanceUntilIdle()

        assertTrue(editor.replaced.isEmpty())
        assertEquals(AiAssistState.Failed(AiFailure.TEXT_CHANGED), c.state.value)
    }

    @Test
    fun `a second action while loading is ignored`() = runTest {
        val backend = FakeBackend().apply { gate = CompletableDeferred() }
        val c = controller(FakeEditor(), backend)
        c.run(friendly)
        c.run(AiAction.Translate("en"))
        advanceUntilIdle()
        assertEquals(1, backend.calls.size)
        backend.gate!!.complete(Unit)
        advanceUntilIdle()
    }

    @Test
    fun `reset cancels a pending request and closes the panel`() = runTest {
        val editor = FakeEditor()
        val backend = FakeBackend().apply { gate = CompletableDeferred() }
        val c = controller(editor, backend)
        c.run(friendly)
        advanceUntilIdle()

        c.reset()
        backend.gate!!.complete(Unit)
        advanceUntilIdle()

        assertEquals(AiAssistState.Closed, c.state.value)
        assertTrue(editor.replaced.isEmpty())
    }
    @Test
    fun `a field longer than the read cap fails as too long without calling the backend`() = runTest {
        val backend = FakeBackend()
        val editor = FakeEditor().apply { truncated = true }
        val c = controller(editor, backend)
        c.run(friendly)
        advanceUntilIdle()
        assertEquals(AiAssistState.Failed(AiFailure.TOO_LONG), c.state.value)
        assertTrue(backend.calls.isEmpty())
        assertTrue(editor.replaced.isEmpty())
    }

    @Test
    fun `undo does not overwrite text the user changed after the AI result`() = runTest {
        val editor = FakeEditor(text = "xin chao")
        val c = controller(editor, FakeBackend())
        c.run(friendly)
        advanceUntilIdle()

        editor.text = "Xin chào! hẹn gặp lại"
        c.undo()

        assertEquals("Xin chào! hẹn gặp lại", editor.text)
        assertEquals(AiAssistState.Failed(AiFailure.TEXT_CHANGED), c.state.value)
    }

    @Test
    fun `undo that cannot write the field reports unavailable`() = runTest {
        val editor = FakeEditor(text = "xin chao")
        val c = controller(editor, FakeBackend())
        c.run(friendly)
        advanceUntilIdle()

        editor.replaceWorks = false
        c.undo()

        assertEquals("Xin chào!", editor.text)
        assertEquals(AiAssistState.Failed(AiFailure.UNAVAILABLE), c.state.value)
    }

    @Test
    fun `undo with an unreadable field reports unavailable`() = runTest {
        val editor = FakeEditor(text = "xin chao")
        val c = controller(editor, FakeBackend())
        c.run(friendly)
        advanceUntilIdle()

        editor.text = null
        c.undo()

        assertEquals(AiAssistState.Failed(AiFailure.UNAVAILABLE), c.state.value)
    }

    @Test
    fun `tone chip opens the tone submenu and back returns to the main chips`() = runTest {
        val c = controller(FakeEditor(), FakeBackend())
        c.toggle()

        c.openMenu(AiMenu.TONE)
        assertEquals(AiAssistState.Submenu(AiMenu.TONE), c.state.value)

        c.dismissMessage()
        assertEquals(AiAssistState.Ready, c.state.value)
    }

    @Test
    fun `rephrase shorter replaces the field and offers undo`() = runTest {
        val editor = FakeEditor(text = "xin chao")
        val backend = FakeBackend()
        val c = controller(editor, backend)
        c.toggle()
        c.openMenu(AiMenu.REWRITE)

        val shorter = AiAction.Rephrase(RewriteMode.SHORTEN)
        c.run(shorter)
        advanceUntilIdle()

        assertEquals(listOf<Pair<AiAction, String>>(shorter to "xin chao"), backend.calls)
        assertEquals(AiAssistState.Done(original = "xin chao", applied = "Xin chào!"), c.state.value)
    }

    @Test
    fun `openMenu is ignored while loading`() = runTest {
        val backend = FakeBackend().apply { gate = CompletableDeferred() }
        val c = controller(FakeEditor(), backend)
        c.toggle()
        c.run(friendly)
        val loading = c.state.value
        assertTrue(loading is AiAssistState.Loading)

        c.openMenu(AiMenu.TONE)

        assertEquals(loading, c.state.value)
        backend.gate!!.complete(Unit)
        advanceUntilIdle()
    }

    @Test
    fun `fix grammar replaces the field and offers undo`() = runTest {
        val editor = FakeEditor(text = "xin chao ban")
        val backend = FakeBackend(ApiResult.Success("Xin chào bạn"))
        val c = controller(editor, backend)
        c.toggle()

        c.run(AiAction.FixGrammar)
        advanceUntilIdle()

        assertEquals(listOf<Pair<AiAction, String>>(AiAction.FixGrammar to "xin chao ban"), backend.calls)
        assertEquals(listOf("Xin chào bạn"), editor.replaced)
        assertEquals(AiAssistState.Done(original = "xin chao ban", applied = "Xin chào bạn"), c.state.value)
        c.undo()
        assertEquals("xin chao ban", editor.text)
    }

    @Test
    fun `fix grammar with nothing to fix reports no issues without editing`() = runTest {
        val editor = FakeEditor(text = "xin chao")
        val backend = FakeBackend(ApiResult.Success("xin chao"))
        val c = controller(editor, backend)
        c.toggle()

        c.run(AiAction.FixGrammar)
        advanceUntilIdle()

        assertTrue(editor.replaced.isEmpty())
        assertEquals(AiAssistState.NoIssues, c.state.value)
        c.dismissMessage()
        assertEquals(AiAssistState.Ready, c.state.value)
    }

    @Test
    fun `write with AI uses the field as the instruction`() = runTest {
        val editor = FakeEditor(text = "  birthday wish for my boss ")
        val backend = FakeBackend(ApiResult.Success("Happy birthday!"))
        val c = controller(editor, backend)
        c.toggle()

        c.run(AiAction.Compose)
        advanceUntilIdle()

        assertEquals(listOf<Pair<AiAction, String>>(AiAction.Compose to "birthday wish for my boss"), backend.calls)
        assertEquals(listOf("Happy birthday!"), editor.replaced)
        assertEquals(
            AiAssistState.Done(original = "  birthday wish for my boss ", applied = "Happy birthday!"),
            c.state.value,
        )
    }

    @Test
    fun `write with AI on an empty field asks for an instruction`() = runTest {
        val backend = FakeBackend()
        val c = controller(FakeEditor(text = "   "), backend)
        c.toggle()

        c.run(AiAction.Compose)
        advanceUntilIdle()

        assertEquals(AiAssistState.Failed(AiFailure.EMPTY_PROMPT), c.state.value)
        assertTrue(backend.calls.isEmpty())
    }

    @Test
    fun `a grammar result is dropped when the user edited the field while waiting`() = runTest {
        val editor = FakeEditor(text = "xin chao")
        val backend = FakeBackend(ApiResult.Success("xin chao")).apply { gate = CompletableDeferred() }
        val c = controller(editor, backend)
        c.toggle()
        c.run(AiAction.FixGrammar)

        editor.text = "xin chao ban"
        backend.gate!!.complete(Unit)
        advanceUntilIdle()

        assertEquals(AiAssistState.Failed(AiFailure.TEXT_CHANGED), c.state.value)
        assertTrue(editor.replaced.isEmpty())
    }

    @Test
    fun `summarize prefers the copied text and shows the result without editing`() = runTest {
        val editor = FakeEditor(text = "my draft")
        val backend = FakeBackend(ApiResult.Success("Short summary"))
        val c = controller(editor, backend, copiedLong = "  a long article  ")
        c.toggle()

        c.summarize()
        assertEquals(AiAssistState.Loading(AiAction.Summarize), c.state.value)
        advanceUntilIdle()

        assertEquals(listOf<Pair<AiAction, String>>(AiAction.Summarize to "a long article"), backend.calls)
        assertEquals(AiAssistState.Result("Short summary"), c.state.value)
        assertTrue(editor.replaced.isEmpty())
        assertTrue(editor.inserted.isEmpty())
        c.dismissMessage()
        assertEquals(AiAssistState.Ready, c.state.value)
    }

    @Test
    fun `summarize falls back to the field when nothing was copied`() = runTest {
        val backend = FakeBackend(ApiResult.Success("Short summary"))
        val c = controller(FakeEditor(text = " field text "), backend, copiedLong = null)
        c.toggle()

        c.summarize()
        advanceUntilIdle()

        assertEquals(listOf<Pair<AiAction, String>>(AiAction.Summarize to "field text"), backend.calls)
        assertEquals(AiAssistState.Result("Short summary"), c.state.value)
    }

    @Test
    fun `summarize reports an empty field, an unavailable editor and a too long field`() = runTest {
        val backend = FakeBackend()
        val empty = controller(FakeEditor(text = "  "), backend, copiedLong = "   ")
        empty.summarize()
        advanceUntilIdle()
        assertEquals(AiAssistState.Failed(AiFailure.EMPTY_TEXT), empty.state.value)

        val unavailable = controller(FakeEditor(available = false), backend, copiedLong = null)
        unavailable.summarize()
        advanceUntilIdle()
        assertEquals(AiAssistState.Failed(AiFailure.UNAVAILABLE), unavailable.state.value)

        val long = controller(FakeEditor().apply { truncated = true }, backend, copiedLong = null)
        long.summarize()
        advanceUntilIdle()
        assertEquals(AiAssistState.Failed(AiFailure.TOO_LONG), long.state.value)
        assertTrue(backend.calls.isEmpty())
    }

    @Test
    fun `a copied text over 8000 chars fails as too long without calling the backend`() = runTest {
        val backend = FakeBackend()
        val c = controller(FakeEditor(), backend, copiedLong = "a".repeat(AiAssistController.SUMMARIZE_MAX_LENGTH + 1))

        c.summarize()
        advanceUntilIdle()

        assertEquals(AiAssistState.Failed(AiFailure.TOO_LONG), c.state.value)
        assertTrue(backend.calls.isEmpty())
    }

    @Test
    fun `summarize with a blank result or a backend failure fails`() = runTest {
        val blank = controller(FakeEditor(), FakeBackend(ApiResult.Success("  ")), copiedLong = "text")
        blank.summarize()
        advanceUntilIdle()
        assertEquals(AiAssistState.Failed(AiFailure.SERVER), blank.state.value)

        val failing = controller(FakeEditor(), FakeBackend(ApiResult.Failure(ApiError.Network(IOException()))), copiedLong = "text")
        failing.summarize()
        advanceUntilIdle()
        assertEquals(AiAssistState.Failed(AiFailure.NETWORK), failing.state.value)
    }

    @Test
    fun `summarize is ignored while loading`() = runTest {
        val gate = CompletableDeferred<Unit>()
        val backend = FakeBackend().apply { this.gate = gate }
        val c = controller(FakeEditor(), backend, copiedLong = "text")
        c.summarize()
        c.summarize()
        advanceUntilIdle()
        assertEquals(1, backend.calls.size)
        gate.complete(Unit)
        advanceUntilIdle()
    }

    @Test
    fun `insert puts the summary at the cursor and closes the panel`() = runTest {
        val editor = FakeEditor(text = "draft")
        val c = controller(editor, FakeBackend(ApiResult.Success("Summary")), copiedLong = "text")
        c.toggle()
        c.summarize()
        advanceUntilIdle()

        c.insertResult()

        assertEquals(listOf("Summary"), editor.inserted)
        assertTrue(editor.replaced.isEmpty())
        assertEquals(AiAssistState.Closed, c.state.value)
    }

    @Test
    fun `insert that the editor refuses fails as unavailable, and only acts on a result`() = runTest {
        val editor = FakeEditor().apply { insertWorks = false }
        val c = controller(editor, FakeBackend(ApiResult.Success("Summary")), copiedLong = "text")
        c.insertResult()
        assertEquals(AiAssistState.Closed, c.state.value)

        c.summarize()
        advanceUntilIdle()
        c.insertResult()
        assertEquals(AiAssistState.Failed(AiFailure.UNAVAILABLE), c.state.value)
    }

    @Test
    fun `a copied text over the limit is too long even with whitespace or an emoji at the boundary`() = runTest {
        val limit = AiAssistController.SUMMARIZE_MAX_LENGTH
        listOf(
            "a".repeat(limit) + " " + "b".repeat(1000),
            "a".repeat(limit - 1) + "\uD83D\uDE00" + "b".repeat(1000),
            "a".repeat(limit + 1) + "   ",
        ).forEach { clip ->
            val backend = FakeBackend()
            val c = controller(FakeEditor(), backend, copiedLong = clip)
            c.summarize()
            advanceUntilIdle()
            assertEquals(AiAssistState.Failed(AiFailure.TOO_LONG), c.state.value)
            assertTrue(backend.calls.isEmpty())
        }
    }

    @Test
    fun `summarize with an unavailable editor never reads the copied text or calls the backend`() = runTest {
        val backend = FakeBackend()
        var copiedRead = false
        val c = AiAssistController(
            backend,
            FakeEditor(available = false),
            this,
            copiedLongText = {
                copiedRead = true
                "copied"
            },
        )

        c.summarize()
        advanceUntilIdle()

        assertEquals(AiAssistState.Failed(AiFailure.UNAVAILABLE), c.state.value)
        assertTrue(backend.calls.isEmpty())
        assertTrue(!copiedRead)
    }
}
