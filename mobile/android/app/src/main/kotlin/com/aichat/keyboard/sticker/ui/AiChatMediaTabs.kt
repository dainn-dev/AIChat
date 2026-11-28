package com.aichat.keyboard.sticker.ui

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** The panels of the media input (the emoji/sticker screen). */
enum class AiChatMediaTab { EMOJI, STICKERS }

/**
 * The media input's shown panel, shared so the bottom bar's sticker key can open the sticker panel directly.
 * The media input resets it to [AiChatMediaTab.EMOJI] when it closes, so the emoji key still opens emoji.
 */
object AiChatMediaTabState {
    private val _current = MutableStateFlow(AiChatMediaTab.EMOJI)
    val current: StateFlow<AiChatMediaTab> = _current.asStateFlow()

    fun select(tab: AiChatMediaTab) {
        _current.value = tab
    }
}
