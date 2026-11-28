package com.aichat.keyboard.telemetry

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals

@OptIn(ExperimentalCoroutinesApi::class)
class TelemetryReporterTest {
    private fun event(i: Int): TelemetryEvent = TelemetryEvent.AiError(AiActionKind.REPLY, AiErrorKind.NETWORK, at = i.toLong())

    private class FakeSender(var outcome: SendOutcome = SendOutcome.DONE) {
        val batches = mutableListOf<List<TelemetryEvent>>()
        suspend fun send(events: List<TelemetryEvent>): SendOutcome {
            batches += events
            return outcome
        }
    }

    private fun TestScope.reporter(
        sender: FakeSender,
        enabled: () -> Boolean = { true },
        batchSize: Int = 3,
        maxPending: Int = 10,
    ) = TelemetryReporter(
        scope = backgroundScope,
        isEnabled = enabled,
        send = sender::send,
        flushDelayMs = 1_000,
        batchSize = batchSize,
        maxPending = maxPending,
    )

    @Test
    fun `nothing is queued while disabled`() = runTest {
        val sender = FakeSender()
        val r = reporter(sender, enabled = { false })
        r.record(event(1))
        advanceTimeBy(2_000)
        runCurrent()
        assertEquals(0, r.pendingCount)
        assertEquals(emptyList<List<TelemetryEvent>>(), sender.batches)
    }

    @Test
    fun `events are sent together after the flush delay`() = runTest {
        val sender = FakeSender()
        val r = reporter(sender)
        r.record(event(1))
        r.record(event(2))
        advanceTimeBy(999)
        runCurrent()
        assertEquals(emptyList<List<TelemetryEvent>>(), sender.batches)
        advanceTimeBy(2)
        runCurrent()
        assertEquals(listOf(listOf(event(1), event(2))), sender.batches)
        assertEquals(0, r.pendingCount)
    }

    @Test
    fun `a full batch is sent at once and larger queues go out in batches`() = runTest {
        val sender = FakeSender()
        val r = reporter(sender, batchSize = 3)
        (1..3).forEach { r.record(event(it)) }
        runCurrent()
        assertEquals(listOf((1..3).map(::event)), sender.batches)
    }

    @Test
    fun `a retryable failure keeps the events in order for the next flush`() = runTest {
        val sender = FakeSender(SendOutcome.RETRY)
        val r = reporter(sender)
        r.record(event(1))
        r.record(event(2))
        advanceTimeBy(2_000)
        runCurrent()
        assertEquals(2, r.pendingCount)

        sender.outcome = SendOutcome.DONE
        r.record(event(3))
        advanceTimeBy(2_000)
        runCurrent()
        assertEquals(listOf(event(1), event(2), event(3)), sender.batches.last())
        assertEquals(0, r.pendingCount)
    }

    @Test
    fun `the queue is bounded and drops the oldest events first`() = runTest {
        val sender = FakeSender(SendOutcome.RETRY)
        val r = reporter(sender, batchSize = 50, maxPending = 4)
        (1..6).forEach { r.record(event(it)) }
        assertEquals(4, r.pendingCount)
        sender.outcome = SendOutcome.DONE
        r.flush()
        assertEquals(listOf((3..6).map(::event)), sender.batches)
    }

    @Test
    fun `switching off drops what is queued at the next flush`() = runTest {
        var enabled = true
        val sender = FakeSender()
        val r = reporter(sender, enabled = { enabled })
        r.record(event(1))
        enabled = false
        advanceTimeBy(2_000)
        runCurrent()
        assertEquals(emptyList<List<TelemetryEvent>>(), sender.batches)
        assertEquals(0, r.pendingCount)
    }

    @Test
    fun `a throwing sender or gate never escapes`() = runTest {
        val r = TelemetryReporter(
            scope = backgroundScope,
            isEnabled = { true },
            send = { error("boom") },
            flushDelayMs = 1,
        )
        r.record(event(1))
        advanceTimeBy(2_000)
        runCurrent()
        assertEquals(1, r.pendingCount) // kept for a retry

        val broken = TelemetryReporter(backgroundScope, isEnabled = { error("prefs") }, send = { SendOutcome.DONE })
        broken.record(event(1))
        assertEquals(0, broken.pendingCount)
    }
}
