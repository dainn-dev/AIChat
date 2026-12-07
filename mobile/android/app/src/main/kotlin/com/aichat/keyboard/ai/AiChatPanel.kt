/*
 * Copyright (C) 2026 AIChat
 */

package com.aichat.keyboard.ai

import android.widget.Toast
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aichat.keyboard.core.network.model.ChatRole
import com.aichat.keyboard.core.network.model.KeyboardChatMessage
import dev.patrickgold.florisboard.R
import dev.patrickgold.florisboard.ime.keyboard.FlorisImeSizing
import dev.patrickgold.florisboard.ime.theme.FlorisImeUi
import dev.patrickgold.florisboard.keyboardManager
import org.florisboard.lib.snygg.ui.SnyggBox

private val CardAttrs = mapOf("state" to "inactive")

/** Chat in the taller smartbar. The editor remains the input field; answers are displayed in full. */
@Composable
internal fun RowScope.AiChatPanel(chat: AiChatController, onBack: () -> Unit) {
    val state by chat.state.collectAsState()
    val context = LocalContext.current
    val keyboardManager by context.keyboardManager()
    val keyboardState by keyboardManager.activeState.collectAsState()
    val thanks = keyboardString(R.string.aichat__ai__report_sent)
    val rowHeight = FlorisImeSizing.smartbarHeight
    val listState = rememberLazyListState()
    DisposableEffect(chat) {
        onDispose { chat.onClosed() }
    }
    LaunchedEffect(keyboardState.isIncognitoMode) { chat.onPrivacyModeChanged() }
    LaunchedEffect(state.turns.size, state.failure) {
        val lastIndex = state.turns.lastIndex + if (state.failure != null) 1 else 0
        if (lastIndex >= 0) listState.animateScrollToItem(lastIndex)
    }
    Column(modifier = Modifier.weight(1f).fillMaxHeight()) {
        Row(modifier = Modifier.fillMaxWidth().height(rowHeight), verticalAlignment = Alignment.CenterVertically) {
            Chip(R.string.aichat__ai__back, onClick = onBack)
            if (!state.pending) Chip(R.string.aichat__ai__chat_send, active = true) { chat.send() }
            Chip(R.string.aichat__ai__chat_clear) { chat.clear() }
            if (state.pending) {
                CircularProgressIndicator(
                    modifier = Modifier.padding(horizontal = 8.dp).size(18.dp),
                    strokeWidth = 2.dp,
                )
            }
        }
        if (state.turns.isEmpty() && state.failure == null) {
            Row(modifier = Modifier.fillMaxWidth().weight(1f), verticalAlignment = Alignment.CenterVertically) {
                Message(R.string.aichat__ai__chat_hint, maxLines = AiSmartbarLayout.MESSAGE_MAX_LINES)
            }
        } else {
            LazyColumn(state = listState, modifier = Modifier.fillMaxWidth().weight(1f)) {
                items(state.turns) { turn ->
                    ChatTurn(
                        turn = turn,
                        onInsert = { chat.insert(turn) },
                        onReport = {
                            if (chat.reportAnswer(turn)) Toast.makeText(context, thanks, Toast.LENGTH_SHORT).show()
                        },
                        canInsert = !state.pending,
                    )
                }
                state.failure?.let { failure ->
                    item {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Message(failure.messageRes(), maxLines = AiSmartbarLayout.MESSAGE_MAX_LINES)
                            if (state.canRetry && state.turns.lastOrNull()?.role == ChatRole.USER) {
                                Chip(R.string.aichat__ai__retry, active = true) { chat.retry() }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ChatTurn(turn: KeyboardChatMessage, onInsert: () -> Unit, onReport: () -> Unit, canInsert: Boolean) {
    if (turn.role == ChatRole.USER) {
        Text(
            text = turn.content,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 2.dp),
            fontSize = AiSmartbarLayout.TEXT_SIZE_SP.sp,
            lineHeight = AiSmartbarLayout.LINE_HEIGHT_SP.sp,
        )
        return
    }
    SnyggBox(
        elementName = FlorisImeUi.ClipboardFilterChip.elementName,
        attributes = CardAttrs,
        modifier = Modifier.fillMaxWidth(),
        contentAlignment = Alignment.CenterStart,
    ) {
        Text(
            text = turn.content,
            modifier = Modifier.padding(horizontal = 6.dp),
            fontSize = AiSmartbarLayout.TEXT_SIZE_SP.sp,
            lineHeight = AiSmartbarLayout.LINE_HEIGHT_SP.sp,
        )
    }
    Row {
        if (canInsert) Chip(R.string.aichat__ai__insert, active = true, onClick = onInsert)
        Chip(R.string.aichat__ai__report, onClick = onReport)
    }
}
