/*
 * Copyright (C) 2026 AIChat
 */

package com.aichat.keyboard.sticker.creator

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface

/**
 * Draws a [StickerCaption]. The preview and the saved sticker both go through [draw], so the text lands where the
 * user put it: bold, centred lines with an outline in the caption's stroke colour.
 */
object CaptionPainter {
    /** Draws [caption] onto [canvas] over a sticker occupying ([left], [top], [width], [height]). */
    fun draw(canvas: Canvas, caption: StickerCaption, left: Float, top: Float, width: Float, height: Float) {
        val lines = caption.lines
        if (lines.isEmpty()) return
        val font = caption.fontPx(width)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            textSize = font
            typeface = Typeface.DEFAULT_BOLD
            textAlign = Paint.Align.CENTER
            strokeJoin = Paint.Join.ROUND
            strokeWidth = font * StickerCaption.STROKE_FRACTION
        }
        val metrics = paint.fontMetrics
        val lineHeight = font * StickerCaption.LINE_HEIGHT
        val centerX = left + caption.centerX * width
        val blockTop = top + caption.centerY * height - lineHeight * lines.size / 2f
        lines.forEachIndexed { index, line ->
            // Centre each glyph box inside its line slot.
            val baseline = blockTop + index * lineHeight + (lineHeight - (metrics.descent - metrics.ascent)) / 2f -
                metrics.ascent
            paint.style = Paint.Style.STROKE
            paint.color = caption.color.stroke
            canvas.drawText(line, centerX, baseline, paint)
            paint.style = Paint.Style.FILL
            paint.color = caption.color.fill
            canvas.drawText(line, centerX, baseline, paint)
        }
    }

    /** [sticker] with [caption] drawn in; [sticker] itself when the caption is blank. */
    fun paint(sticker: StickerPixels, caption: StickerCaption): StickerPixels {
        if (!caption.isVisible) return sticker
        val source = StickerBitmaps.toBitmap(sticker)
        val bitmap = source.copy(Bitmap.Config.ARGB_8888, true)
        source.recycle()
        try {
            draw(Canvas(bitmap), caption, 0f, 0f, sticker.width.toFloat(), sticker.height.toFloat())
            return StickerBitmaps.fromBitmap(bitmap)
        } finally {
            bitmap.recycle()
        }
    }
}
