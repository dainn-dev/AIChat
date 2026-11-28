package com.aichat.keyboard.sticker.creator

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class StickerCaptionTest {
    @Test
    fun `blank text is not drawn`() {
        assertFalse(StickerCaption().isVisible)
        assertFalse(StickerCaption(text = " \n  ").isVisible)
        assertTrue(StickerCaption(text = "hi").isVisible)
    }

    @Test
    fun `lines are trimmed, empty ones dropped and capped`() {
        assertEquals(listOf("a", "b", "c"), StickerCaption(text = " a \n\nb\nc\nd").lines)
    }

    @Test
    fun `text is capped at the maximum length`() {
        assertEquals(StickerCaption.MAX_LENGTH, StickerCaption().withText("x".repeat(100)).text.length)
    }

    @Test
    fun `moving keeps the centre on the sticker`() {
        val moved = StickerCaption(centerX = 0.9f, centerY = 0.1f).movedBy(0.5f, -0.5f)
        assertEquals(1f, moved.centerX)
        assertEquals(0f, moved.centerY)
    }

    @Test
    fun `size stays within limits and scales with the sticker`() {
        assertEquals(StickerCaption.MIN_SIZE, StickerCaption().withSize(0f).size)
        assertEquals(StickerCaption.MAX_SIZE, StickerCaption().withSize(5f).size)
        assertEquals(51.2f, StickerCaption(size = 0.1f).fontPx(512f), 1e-4f)
    }
}
