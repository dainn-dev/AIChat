/*
 * Copyright (C) 2026 AIChat
 */

package com.aichat.keyboard.ai

import android.text.InputType
import dev.patrickgold.florisboard.ime.editor.InputAttributes
import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class AiInputSensitivityTest {
    @Test
    fun `numeric passwords are blocked even with flags`() {
        val pinType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
        assertFalse(InputAttributes.allowsKeyboardAi(pinType))
        assertFalse(InputAttributes.allowsKeyboardAi(pinType or InputType.TYPE_NUMBER_FLAG_SIGNED))
    }

    @Test
    fun `all text password variations remain blocked`() {
        for (variation in listOf(
            InputType.TYPE_TEXT_VARIATION_PASSWORD,
            InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD,
            InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD,
        )) {
            val inputType = InputType.TYPE_CLASS_TEXT or variation or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            assertFalse(InputAttributes.allowsKeyboardAi(inputType))
        }
    }

    @Test
    fun `plain numbers and text remain eligible`() {
        assertTrue(InputAttributes.allowsKeyboardAi(InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL))
        assertTrue(InputAttributes.allowsKeyboardAi(InputType.TYPE_CLASS_TEXT))
        // The URI variation shares the numeric password variation's bits, but belongs to the text class.
        assertTrue(InputAttributes.allowsKeyboardAi(InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI))
    }

    @Test
    fun `missing and untyped editors are blocked`() {
        assertFalse(InputAttributes.allowsKeyboardAi(null))
        assertFalse(InputAttributes.allowsKeyboardAi(InputType.TYPE_NULL))
    }
}
