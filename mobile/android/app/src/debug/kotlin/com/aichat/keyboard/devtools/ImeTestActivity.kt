/*
 * Copyright (C) 2026 AIChat
 */

package com.aichat.keyboard.devtools

import android.app.Activity
import android.os.Bundle
import android.text.InputType
import android.widget.EditText
import android.widget.FrameLayout

/**
 * Debug builds only: one plain text field, so on-device tests can open whatever keyboard is the device default and
 * time it (app/src/androidTest/kotlin/com/aichat/keyboard/device/KeyboardOpenTimingTest.kt).
 */
class ImeTestActivity : Activity() {
    lateinit var field: EditText
        private set

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        field = EditText(this).apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            hint = "AIChat IME test"
        }
        setContentView(
            FrameLayout(this).apply {
                fitsSystemWindows = true
                addView(field, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT))
            },
        )
    }
}
