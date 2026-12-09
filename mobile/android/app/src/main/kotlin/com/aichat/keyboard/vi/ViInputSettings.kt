/*
 * Copyright (C) 2026 AIChat
 */

package com.aichat.keyboard.vi

import com.aichat.vi.InputMethod
import com.aichat.vi.ToneStyle
import com.aichat.vi.VietnameseComposer

/**
 * User settings for the Vietnamese engine ("Kiểu gõ", "Kiểu đặt dấu", "Tự khôi phục từ tiếng Anh",
 * "Khôi phục từ khi xóa dấu cách").
 */
data class ViInputSettings(
    val inputMethod: InputMethod = InputMethod.TELEX,
    val toneStyle: ToneStyle = ToneStyle.MODERN,
    val autoRestoreEnglish: Boolean = true,
    /**
     * When on, backspacing the space right after a word reopens that word for editing instead of
     * just deleting the space, so a tone/mark key typed next (`s` after `đa `) still applies
     * (`đa` -> `đá`). Off by default: it changes what a lone backspace-after-space does.
     */
    val restoreWordAfterSpace: Boolean = false,
) {
    fun createComposer(): VietnameseComposer = VietnameseComposer(inputMethod, toneStyle, autoRestoreEnglish)

    companion object {
        val DEFAULT = ViInputSettings()
    }
}
