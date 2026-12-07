package com.aichat.keyboard.app.account

import java.text.NumberFormat
import java.util.Locale

/** Formats whole VND as, for example, `29.000 ₫`. */
internal fun formatVnd(amount: Long): String =
    NumberFormat.getIntegerInstance(Locale.forLanguageTag("vi-VN")).format(amount) + " ₫"
