/*
 * Copyright (C) 2026 AIChat
 */

package com.aichat.keyboard.sticker.creator

/** Text colours of a caption: [fill] for the letters, [stroke] for their outline so they read on any photo. */
enum class CaptionColor(val fill: Int, val stroke: Int) {
    WHITE(0xFFFFFFFF.toInt(), 0xFF000000.toInt()),
    BLACK(0xFF000000.toInt(), 0xFFFFFFFF.toInt()),
    YELLOW(0xFFFFD60A.toInt(), 0xFF000000.toInt()),
    RED(0xFFFF3B30.toInt(), 0xFFFFFFFF.toInt()),
    PINK(0xFFFF5FA2.toInt(), 0xFFFFFFFF.toInt()),
    BLUE(0xFF2F80ED.toInt(), 0xFFFFFFFF.toInt()),
}

/**
 * Text placed freely on a sticker. Geometry is relative to the sticker, so the preview (any size on screen) and the
 * saved PNG put it in the same place: ([centerX], [centerY]) is the centre of the text block in 0..1 of the sticker's
 * width and height, and [size] the font size as a fraction of the sticker's width. Pure Kotlin, unit-tested; drawn by
 * `CaptionPainter`.
 */
data class StickerCaption(
    val text: String = "",
    val centerX: Float = 0.5f,
    val centerY: Float = DEFAULT_CENTER_Y,
    val size: Float = DEFAULT_SIZE,
    val color: CaptionColor = CaptionColor.WHITE,
) {
    /** Blank text draws nothing and leaves the sticker unchanged. */
    val isVisible: Boolean get() = lines.isNotEmpty()

    /** The lines to draw: trimmed, empty lines dropped, at most [MAX_LINES]. */
    val lines: List<String> get() = text.lines().map { it.trim() }.filter { it.isNotEmpty() }.take(MAX_LINES)

    fun withText(next: String): StickerCaption = copy(text = next.take(MAX_LENGTH))

    /** Moves the text by a fraction of the sticker's size, keeping its centre on the sticker. */
    fun movedBy(dx: Float, dy: Float): StickerCaption =
        copy(centerX = (centerX + dx).coerceIn(0f, 1f), centerY = (centerY + dy).coerceIn(0f, 1f))

    fun withSize(next: Float): StickerCaption = copy(size = next.coerceIn(MIN_SIZE, MAX_SIZE))

    /** Font size in pixels on a sticker drawn [stickerWidth] pixels wide. */
    fun fontPx(stickerWidth: Float): Float = size * stickerWidth

    companion object {
        /** Starts low on the sticker, where meme-style captions usually go. */
        const val DEFAULT_CENTER_Y = 0.82f
        const val DEFAULT_SIZE = 0.13f
        const val MIN_SIZE = 0.06f
        const val MAX_SIZE = 0.3f
        const val MAX_LENGTH = 60
        const val MAX_LINES = 3

        /** Line spacing as a multiple of the font size. */
        const val LINE_HEIGHT = 1.15f

        /** Outline width as a fraction of the font size. */
        const val STROKE_FRACTION = 0.16f
    }
}
