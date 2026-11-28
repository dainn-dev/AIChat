package com.aichat.keyboard.device

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.net.Uri
import android.os.SystemClock
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.aichat.keyboard.core.network.model.MessageSender
import com.aichat.keyboard.share.ScreenshotOcr
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * The share-a-screenshot flow on a real device: the bundled ML Kit model reads a drawn chat, and the parser splits
 * the bubbles into the partner's (left) and the user's (right), oldest first. No network.
 */
@RunWith(AndroidJUnit4::class)
class ScreenshotOcrDeviceTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext

    private fun chatImage(): File {
        val width = 1080
        val height = 900 // a cropped chat (not phone-shaped), so no status/header/input bands are cut
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        canvas.drawColor(Color.WHITE)
        val text = Paint(Paint.ANTI_ALIAS_FLAG).apply { textSize = 46f; color = Color.BLACK }
        val bubble = Paint(Paint.ANTI_ALIAS_FLAG)

        fun drawBubble(message: String, top: Float, mine: Boolean) {
            val textWidth = text.measureText(message)
            val left = if (mine) width - 40f - textWidth - 60f else 40f
            val rect = RectF(left, top, left + textWidth + 60f, top + 100f)
            bubble.color = if (mine) Color.rgb(0, 132, 255) else Color.rgb(228, 230, 235)
            text.color = if (mine) Color.WHITE else Color.BLACK
            canvas.drawRoundRect(rect, 40f, 40f, bubble)
            canvas.drawText(message, rect.left + 30f, rect.top + 66f, text)
        }

        drawBubble("Are you free tonight", top = 100f, mine = false)
        drawBubble("Sure where should we go", top = 300f, mine = true)
        drawBubble("Pizza at seven", top = 500f, mine = false)

        val file = File(context.cacheDir, "ocr-device-test.png")
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        bitmap.recycle()
        return file
    }

    @Test
    fun readsADrawnChatAndSplitsSenders() = runBlocking {
        val file = chatImage()
        try {
            val started = SystemClock.uptimeMillis()
            val chat = ScreenshotOcr.read(context, Uri.fromFile(file))
            val elapsed = SystemClock.uptimeMillis() - started
            Log.i("AiChatPerf", "ocr_ms=$elapsed")
            println("AiChatPerf ocr_ms=$elapsed")

            assertNotNull("OCR returned nothing", chat)
            val messages = chat!!.messages
            assertEquals(messages.toString(), 3, messages.size)
            assertEquals(
                listOf(MessageSender.THEM, MessageSender.ME, MessageSender.THEM),
                messages.map { it.sender },
            )
            assertTrue(messages[0].content, messages[0].content.contains("free tonight", ignoreCase = true))
            assertTrue(messages[1].content, messages[1].content.contains("where", ignoreCase = true))
            assertTrue(messages[2].content, messages[2].content.contains("Pizza", ignoreCase = true))
        } finally {
            file.delete()
        }
    }
}
