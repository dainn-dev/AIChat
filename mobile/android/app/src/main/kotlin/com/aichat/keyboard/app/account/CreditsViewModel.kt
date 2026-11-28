/*
 * Copyright (C) 2026 AIChat
 */

package com.aichat.keyboard.app.account

import com.aichat.keyboard.core.network.AiChatClient
import com.aichat.keyboard.core.network.error.ApiError
import com.aichat.keyboard.core.network.error.ApiResult
import com.aichat.keyboard.core.network.model.CreditOrder
import com.aichat.keyboard.core.network.model.CreditOrderStatus
import com.aichat.keyboard.core.network.model.CreditsOverview
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import java.text.NumberFormat
import java.util.Locale

/**
 * "Mua lượt AI": balance, packs, and buying one by VietQR bank transfer (backend docs/credits-api.md). Buying opens
 * the payOS checkout page in the browser; the order is then polled every [pollIntervalMs] until it is paid,
 * cancelled or expired, and once more whenever the screen comes back ([onResume]).
 */
class CreditsViewModel(
    client: AiChatClient,
    private val pollIntervalMs: Long = POLL_INTERVAL_MS,
) : SignedInViewModel(client) {
    data class State(
        val overview: CreditsOverview? = null,
        val loading: Boolean = false,
        val error: ApiError? = null,
        /** The pack whose order is being created. */
        val ordering: String? = null,
        /** The last order of this screen, kept until the screen is closed. */
        val order: CreditOrder? = null,
        val signedOut: Boolean = false,
    )

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    /** Checkout pages to open, once each. */
    private val _openCheckout = MutableSharedFlow<String>(extraBufferCapacity = 1)
    val openCheckout: SharedFlow<String> = _openCheckout.asSharedFlow()

    private var polling: Job? = null

    init {
        refresh()
        observeSession()
    }

    override fun onSignedOut() {
        polling?.cancel()
        _state.value = State(signedOut = true)
    }

    fun refresh() = launchRequest {
        _state.update { it.copy(loading = true, error = null) }
        when (val result = client.credits()) {
            is ApiResult.Success -> _state.update { it.copy(overview = result.value, loading = false) }
            is ApiResult.Failure -> _state.update { it.copy(error = result.error, loading = false) }
        }
    }

    fun buy(packId: String) {
        if (_state.value.ordering != null) return
        launchRequest {
            _state.update { it.copy(ordering = packId, error = null) }
            when (val result = client.createCreditOrder(packId)) {
                is ApiResult.Failure -> _state.update { it.copy(ordering = null, error = result.error) }
                is ApiResult.Success -> {
                    val order = result.value
                    _state.update { it.copy(ordering = null, order = order) }
                    order.checkoutUrl?.takeIf(CheckoutUrlPolicy::isSafe)?.let { _openCheckout.tryEmit(it) }
                    startPolling(order.id)
                }
            }
        }
    }

    /** Back from the bank app or the browser: check right away. */
    fun onResume() {
        val order = _state.value.order ?: return
        if (order.status == CreditOrderStatus.PENDING) startPolling(order.id)
    }

    private fun startPolling(orderId: String) {
        polling?.cancel()
        val job = Job()
        polling = job
        launchRequest {
            var attempts = 0
            while (attempts++ < MAX_POLLS && polling == job) {
                val result = client.creditOrder(orderId)
                if (result is ApiResult.Success) {
                    val order = result.value
                    _state.update { it.copy(order = order) }
                    if (order.status != CreditOrderStatus.PENDING) {
                        if (order.status == CreditOrderStatus.PAID) refresh()
                        return@launchRequest
                    }
                }
                delay(pollIntervalMs)
            }
        }
    }

    companion object {
        const val POLL_INTERVAL_MS = 3_000L

        /** About 16 minutes at 3 s: an order expires after 15. */
        const val MAX_POLLS = 320
    }
}

/** Only real https payment pages are opened; anything else from the server is ignored. */
object CheckoutUrlPolicy {
    fun isSafe(url: String): Boolean {
        val uri = runCatching { java.net.URI(url) }.getOrNull() ?: return false
        return uri.scheme.equals("https", ignoreCase = true) && !uri.host.isNullOrBlank() && uri.userInfo == null
    }
}

/** `29.000 ₫` */
fun formatVnd(amount: Int): String =
    NumberFormat.getIntegerInstance(Locale.forLanguageTag("vi-VN")).format(amount) + " ₫"
