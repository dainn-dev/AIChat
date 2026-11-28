/*
 * Copyright (C) 2026 AIChat
 */

package com.aichat.keyboard.telemetry

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** What became of one upload attempt. */
enum class SendOutcome {
    /** Accepted, or rejected for good (signed out, invalid): the batch is done either way. */
    DONE,

    /** Offline or a server error: keep the batch for the next attempt. */
    RETRY,
}

/**
 * Buffers telemetry in memory and uploads it in batches. Pure coroutines, so the batching rules are unit-tested.
 *
 * - Nothing is kept while [isEnabled] is false, and turning it off drops what is queued at the next flush.
 * - At most [maxPending] events wait; the oldest are dropped first, so a long offline period cannot grow memory.
 * - A flush runs [flushDelayMs] after the first queued event, or at once when a full batch is waiting.
 * - Never throws: telemetry must not break the keyboard.
 */
class TelemetryReporter(
    private val scope: CoroutineScope,
    private val isEnabled: () -> Boolean,
    private val send: suspend (List<TelemetryEvent>) -> SendOutcome,
    private val flushDelayMs: Long = DEFAULT_FLUSH_DELAY_MS,
    private val batchSize: Int = BATCH_SIZE,
    private val maxPending: Int = MAX_PENDING,
) {
    private val lock = Any()
    private val pending = ArrayDeque<TelemetryEvent>()
    private val flushMutex = Mutex()
    private var scheduled: Job? = null

    val pendingCount: Int get() = synchronized(lock) { pending.size }

    fun record(event: TelemetryEvent) {
        if (!enabled()) return
        val full = synchronized(lock) {
            pending.addLast(event)
            while (pending.size > maxPending) pending.removeFirst()
            pending.size >= batchSize
        }
        if (full) flushNow() else schedule()
    }

    /** Uploads everything queued (in batches) as soon as possible. */
    fun flushNow() {
        synchronized(lock) {
            scheduled?.cancel()
            scheduled = null
        }
        scope.launch { flush() }
    }

    private fun schedule() {
        synchronized(lock) {
            if (scheduled?.isActive == true) return
            scheduled = scope.launch {
                delay(flushDelayMs)
                flush()
            }
        }
    }

    /** One flush at a time, so the same events are never sent twice. */
    suspend fun flush() = flushMutex.withLock {
        while (true) {
            if (!enabled()) {
                synchronized(lock) { pending.clear() }
                return@withLock
            }
            val batch = synchronized(lock) { List(minOf(batchSize, pending.size)) { pending.removeFirst() } }
            if (batch.isEmpty()) return@withLock
            val outcome = try {
                send(batch)
            } catch (e: kotlinx.coroutines.CancellationException) {
                requeue(batch)
                throw e
            } catch (@Suppress("TooGenericExceptionCaught") e: Exception) {
                SendOutcome.RETRY
            }
            if (outcome == SendOutcome.RETRY) {
                // Back in front, in order; the next record() schedules another try.
                requeue(batch)
                return@withLock
            }
        }
    }

    private fun requeue(batch: List<TelemetryEvent>) = synchronized(lock) {
        batch.asReversed().forEach { pending.addFirst(it) }
        while (pending.size > maxPending) pending.removeFirst()
    }

    private fun enabled(): Boolean = try {
        isEnabled()
    } catch (@Suppress("TooGenericExceptionCaught") e: Exception) {
        false
    }

    companion object {
        /** `@ArrayMaxSize(50)` on the backend's batch DTO. */
        const val BATCH_SIZE = 50
        const val MAX_PENDING = 200
        const val DEFAULT_FLUSH_DELAY_MS = 60_000L
    }
}
