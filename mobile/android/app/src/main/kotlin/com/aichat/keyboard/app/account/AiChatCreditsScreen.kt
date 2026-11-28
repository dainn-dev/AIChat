/*
 * Copyright (C) 2026 AIChat
 */

package com.aichat.keyboard.app.account

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Toll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.viewmodel.compose.viewModel
import com.aichat.keyboard.core.network.AiChat
import com.aichat.keyboard.core.network.model.CreditOrderStatus
import com.aichat.keyboard.distribution.Distribution
import dev.patrickgold.florisboard.R
import dev.patrickgold.florisboard.app.LocalNavController
import dev.patrickgold.florisboard.lib.compose.FlorisScreen
import org.florisboard.lib.compose.stringRes
import dev.patrickgold.jetpref.datastore.ui.Preference

/** "Lượt AI" entry in the account screen; GitHub builds only (Play forbids payments outside Play Billing). */
@Composable
fun AiChatCreditsPreference(balance: Int?) {
    if (!Distribution.policy.directPayments) return
    val navController = LocalNavController.current
    Preference(
        icon = Icons.Outlined.Toll,
        title = stringRes(R.string.aichat__credits__title),
        summary = balance?.let { stringRes(R.string.aichat__credits__summary, "balance" to it) },
        onClick = { navController.navigate(AiChatRoutes.Credits) },
    )
}

@Composable
fun AiChatCreditsScreen() = FlorisScreen {
    title = stringRes(R.string.aichat__credits__title)
    previewFieldVisible = false

    val context = LocalContext.current
    val navController = LocalNavController.current
    val viewModel: CreditsViewModel = viewModel { CreditsViewModel(AiChat.client(context)) }
    val state by viewModel.state.collectAsState()

    LaunchedEffect(state.signedOut) { if (state.signedOut) navController.popBackStack() }
    LaunchedEffect(viewModel) {
        viewModel.openCheckout.collect { url ->
            try {
                context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (_: ActivityNotFoundException) {
                // No browser: the order stays pending and can be paid later from another device.
            }
        }
    }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.onResume() }

    content {
        val overview = state.overview
        state.error?.let { AiChatErrorWithRetry(it, viewModel::refresh) }
        if (overview == null) {
            if (state.loading) AiChatLoading()
            return@content
        }

        Text(
            text = stringRes(R.string.aichat__credits__balance, "balance" to overview.balance),
            style = MaterialTheme.typography.headlineSmall,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
        )
        AiChatInfoText(stringRes(R.string.aichat__credits__explainer))

        state.order?.let { order ->
            val text = when (order.status) {
                CreditOrderStatus.PENDING -> stringRes(R.string.aichat__credits__order_pending)
                CreditOrderStatus.PAID ->
                    stringRes(R.string.aichat__credits__order_paid, "credits" to order.credits)
                CreditOrderStatus.CANCELLED -> stringRes(R.string.aichat__credits__order_cancelled)
                CreditOrderStatus.EXPIRED -> stringRes(R.string.aichat__credits__order_expired)
            }
            Text(
                text = text,
                style = MaterialTheme.typography.bodyMedium,
                color = if (order.status == CreditOrderStatus.PAID) {
                    MaterialTheme.colorScheme.primary
                } else {
                    MaterialTheme.colorScheme.onSurfaceVariant
                },
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
            )
        }

        if (!overview.paymentsAvailable) {
            AiChatInfoText(stringRes(R.string.aichat__credits__unavailable))
            return@content
        }
        overview.packs.forEach { pack ->
            OutlinedCard(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            stringRes(R.string.aichat__credits__pack, "credits" to pack.credits),
                            style = MaterialTheme.typography.titleMedium,
                        )
                        Text(formatVnd(pack.priceVnd), style = MaterialTheme.typography.bodyMedium)
                    }
                    Button(onClick = { viewModel.buy(pack.id) }, enabled = state.ordering == null) {
                        Text(stringRes(R.string.aichat__credits__buy))
                    }
                }
            }
        }
        AiChatInfoText(stringRes(R.string.aichat__credits__payment_note))
    }
}
