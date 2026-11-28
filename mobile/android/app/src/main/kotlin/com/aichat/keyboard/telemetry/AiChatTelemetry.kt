/*
 * Copyright (C) 2026 AIChat
 */

package com.aichat.keyboard.telemetry

import android.app.Application
import android.content.Context
import android.os.Build
import android.os.Looper
import android.util.Log
import com.aichat.keyboard.ai.AiAction
import com.aichat.keyboard.core.network.AiChat
import com.aichat.keyboard.core.network.error.ApiError
import com.aichat.keyboard.core.network.error.ApiResult
import com.aichat.keyboard.core.network.model.TelemetryBatchRequest
import com.aichat.keyboard.core.network.model.TelemetryEventWire
import com.aichat.keyboard.reply.AccessibilityAttempt
import dev.patrickgold.florisboard.BuildConfig
import dev.patrickgold.florisboard.app.FlorisPreferenceStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import java.io.File
import java.util.UUID

/**
 * Anonymous app telemetry (backend/docs/telemetry-api.md): chat-reader read outcomes per chat app, failed AI
 * calls, and crashes. Sent to the AIChat backend only, and only while both "Trợ lý AI" and "Gửi báo cáo ẩn danh"
 * are on ([TelemetryGate]). Events carry a random install id, never the account, and no user text. Turning the
 * switch off drops everything queued, the saved crash and the install id.
 */
object AiChatTelemetry {
    private const val TAG = "AiChatTelemetry"
    private const val DIR = "aichat_telemetry"
    private const val CRASH_FILE = "crashes.json"
    private const val PREFS = "aichat_telemetry"
    private const val KEY_INSTALL_ID = "install_id"

    /** Crashes kept on disk until the next start: a crash loop must not fill the disk. */
    private const val MAX_SAVED_CRASHES = 3

    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }
    private val wireList = ListSerializer(TelemetryEventWire.serializer())

    @Volatile
    private var appContext: Context? = null

    private const val STARTUP_DELAY_MS = 10_000L

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private val reporter: TelemetryReporter by lazy {
        TelemetryReporter(
            scope = scope,
            isEnabled = ::isEnabled,
            send = ::send,
        )
    }

    /** Call once from `Application.onCreate`, after FlorisBoard's crash handler is installed. */
    fun install(application: Application) {
        appContext = application.applicationContext
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            saveCrash(thread, error)
            previous?.uncaughtException(thread, error)
        }
        // Last run's crashes are queued once the preferences have loaded (they load asynchronously at start; read
        // too early, the gate would look off and drop them).
        scope.launch {
            delay(STARTUP_DELAY_MS)
            takeSavedCrashes().forEach(reporter::record)
        }
    }

    fun onCaptureAttempt(attempt: AccessibilityAttempt) {
        reporter.record(TelemetryMapping.capture(attempt, System.currentTimeMillis()))
    }

    fun onAiFailure(action: AiAction, error: ApiError?) {
        reporter.record(TelemetryMapping.aiError(action, error, System.currentTimeMillis()))
    }

    private fun isEnabled(): Boolean {
        val prefs by FlorisPreferenceStore
        val enabled = TelemetryGate.isEnabled(
            aiEnabled = prefs.aichatAi.enabled.get(),
            telemetryEnabled = prefs.aichatTelemetry.enabled.get(),
        )
        if (!enabled) forgetInstall()
        return enabled
    }

    private suspend fun send(events: List<TelemetryEvent>): SendOutcome {
        val context = appContext ?: return SendOutcome.DONE
        val request = TelemetryBatchRequest(
            installId = installId(context),
            appVersion = BuildConfig.VERSION_NAME,
            sdkInt = Build.VERSION.SDK_INT,
            events = events.map { it.toWire() },
        )
        return when (val result = AiChat.client(context).sendTelemetry(request)) {
            is ApiResult.Success -> SendOutcome.DONE
            is ApiResult.Failure -> when (result.error) {
                // Offline or the server is having trouble: try again later.
                is ApiError.Network, is ApiError.Upstream -> SendOutcome.RETRY
                // Signed out or rejected: these events will never be accepted.
                else -> SendOutcome.DONE.also { Log.w(TAG, "Telemetry dropped: ${result.error.javaClass.simpleName}") }
            }
        }
    }

    private fun installId(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        prefs.getString(KEY_INSTALL_ID, null)?.let { return it }
        return UUID.randomUUID().toString().also { prefs.edit().putString(KEY_INSTALL_ID, it).apply() }
    }

    /** Switched off: the next time it is turned on, events start under a new id. */
    private fun forgetInstall() {
        val context = appContext ?: return
        crashFile(context).takeIf { it.exists() }?.delete()
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (prefs.contains(KEY_INSTALL_ID)) prefs.edit().remove(KEY_INSTALL_ID).apply()
    }

    /** Runs in the crash handler: synchronous, small, and never throws. */
    private fun saveCrash(thread: Thread, error: Throwable) {
        try {
            val context = appContext ?: return
            if (!isEnabled()) return
            val crash = CrashSanitizer.sanitize(
                error = error,
                isMainThread = thread == Looper.getMainLooper().thread,
                at = System.currentTimeMillis(),
            )
            val file = crashFile(context)
            val saved = readCrashes(file)
            file.parentFile?.mkdirs()
            file.writeText(json.encodeToString(wireList, (saved + crash.toWire()).takeLast(MAX_SAVED_CRASHES)))
        } catch (@Suppress("TooGenericExceptionCaught") e: Throwable) {
            // Never let telemetry hide the real crash.
        }
    }

    private fun takeSavedCrashes(): List<TelemetryEvent> {
        val context = appContext ?: return emptyList()
        val file = crashFile(context)
        val saved = readCrashes(file)
        file.delete()
        return saved.mapNotNull { wire ->
            val exceptions = wire.exceptions?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
            TelemetryEvent.Crash(
                exceptions = exceptions,
                frames = wire.frames.orEmpty(),
                thread = if (wire.thread == CrashThread.MAIN.wire) CrashThread.MAIN else CrashThread.OTHER,
                at = wire.at ?: 0L,
            )
        }
    }

    private fun readCrashes(file: File): List<TelemetryEventWire> = try {
        if (file.exists()) json.decodeFromString(wireList, file.readText()) else emptyList()
    } catch (@Suppress("TooGenericExceptionCaught") e: Exception) {
        emptyList()
    }

    private fun crashFile(context: Context) = File(File(context.noBackupFilesDir, DIR), CRASH_FILE)
}

/** Telemetry runs only while the AI assistant is on and the user has not switched reports off. */
object TelemetryGate {
    /** On by default once the AI is on; the AI itself is off by default. */
    const val DEFAULT_ENABLED = true

    fun isEnabled(aiEnabled: Boolean, telemetryEnabled: Boolean): Boolean = aiEnabled && telemetryEnabled
}
