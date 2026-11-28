/*
 * Copyright (C) 2026 AIChat
 */

package com.aichat.keyboard.telemetry

/**
 * Turns an uncaught [Throwable] into a [TelemetryEvent.Crash] that carries code locations only: the class names of
 * the exception and its causes, and the outermost exception's stack frames. Exception messages are never read,
 * because they can quote user text ("Invalid input: <message>"). Every kept string must match the same patterns
 * the backend enforces ([CLASS_NAME] / [FRAME]); anything else is dropped rather than sent.
 */
object CrashSanitizer {
    const val MAX_FRAMES = 40
    const val MAX_CHAIN = 5
    private const val MAX_CLASS_LENGTH = 200
    private const val MAX_FRAME_LENGTH = 300

    /** Mirrors `CLASS_NAME_PATTERN` in backend/src/telemetry/dto/telemetry-events.dto.ts. */
    private val CLASS_NAME = Regex("""^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$""")

    /** Mirrors `FRAME_PATTERN` in the same file. */
    private val FRAME = Regex("""^[A-Za-z_$][\w$.<>-]*\((?:[\w$.-]+(?::\d+)?|Native Method|Unknown Source(?::\d+)?)\)$""")

    fun sanitize(error: Throwable, isMainThread: Boolean, at: Long): TelemetryEvent.Crash {
        val chain = buildList {
            var current: Throwable? = error
            val seen = HashSet<Throwable>()
            while (current != null && size < MAX_CHAIN && seen.add(current)) {
                add(current.javaClass.name)
                current = current.cause
            }
        }.filter { it.length <= MAX_CLASS_LENGTH && CLASS_NAME.matches(it) }
        val frames = error.stackTrace.asSequence()
            .map(::frame)
            .filter { it.length <= MAX_FRAME_LENGTH && FRAME.matches(it) }
            .take(MAX_FRAMES)
            .toList()
        return TelemetryEvent.Crash(
            // A class name always matches; the fallback only guards a broken JVM.
            exceptions = chain.ifEmpty { listOf("java.lang.Throwable") },
            frames = frames,
            thread = if (isMainThread) CrashThread.MAIN else CrashThread.OTHER,
            at = at,
        )
    }

    /**
     * `pkg.Cls.method(File.kt:12)`, like [StackTraceElement.toString] but without the class loader and module
     * prefix that newer JVMs add.
     */
    fun frame(e: StackTraceElement): String {
        val location = when {
            e.isNativeMethod -> "Native Method"
            e.fileName == null -> if (e.lineNumber >= 0) "Unknown Source:${e.lineNumber}" else "Unknown Source"
            e.lineNumber >= 0 -> "${e.fileName}:${e.lineNumber}"
            else -> e.fileName
        }
        return "${e.className}.${e.methodName}($location)"
    }
}
