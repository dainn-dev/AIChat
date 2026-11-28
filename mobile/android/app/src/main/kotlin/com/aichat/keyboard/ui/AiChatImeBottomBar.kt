package com.aichat.keyboard.ui

import com.aichat.keyboard.ai.AiAssist
import com.aichat.keyboard.ai.AiButton
import com.aichat.keyboard.ai.AiFeatureGate
import com.aichat.keyboard.ai.TranslateButton
import androidx.compose.runtime.LaunchedEffect
import dev.patrickgold.florisboard.app.FlorisPreferenceStore
import dev.patrickgold.jetpref.datastore.model.observeAsState
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ContentPaste
import androidx.compose.material.icons.outlined.Language
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.StickyNote2
import androidx.compose.material.icons.filled.StickyNote2
import com.aichat.keyboard.sticker.ui.AiChatMediaTab
import com.aichat.keyboard.sticker.ui.AiChatMediaTabState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.patrickgold.florisboard.R
import dev.patrickgold.florisboard.ime.ImeUiMode
import dev.patrickgold.florisboard.ime.keyboard.KeyData
import dev.patrickgold.florisboard.ime.media.KeyboardLikeButton
import dev.patrickgold.florisboard.ime.text.keyboard.TextKeyData
import dev.patrickgold.florisboard.ime.theme.FlorisImeUi
import dev.patrickgold.florisboard.keyboardManager
import dev.patrickgold.florisboard.subtypeManager
import org.florisboard.lib.compose.stringRes
import org.florisboard.lib.snygg.ui.SnyggIcon
import org.florisboard.lib.snygg.ui.SnyggIconButton

// 44dp (was 56dp): six keys fit with less empty space between them, still above the 40dp+ touch target.
private val ButtonWidth = 44.dp
private val IconSize = 24.dp

/**
 * iOS-like strip under the keys, in two groups: the language (globe) key, the AI button and the clipboard key on
 * the left; the live translate key, the sticker key and the settings key on the right (the AI and translate keys
 * only with the "Trợ lý AI" setting on). No mic key: chat apps have their own voice messages. The key rows
 * themselves only keep 123 / emoji / space / return. Shown in every input mode so the keyboard height never jumps.
 */
@Composable
fun AiChatImeBottomBar(modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val prefs by FlorisPreferenceStore
    val subtypeManager by context.subtypeManager()
    val subtypes by subtypeManager.subtypesFlow.collectAsState()
    val barHeight = AiChatSizing.bottomBarHeightDp(LocalConfiguration.current.screenWidthDp.toFloat()).dp

    Row(
        modifier = modifier
            .fillMaxWidth()
            .height(barHeight)
            .padding(horizontal = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (subtypes.size > 1) {
            BarButton(
                keyData = TextKeyData.LANGUAGE_SWITCH,
                icon = Icons.Outlined.Language,
                description = stringRes(R.string.aichat__bottom_bar__switch_language),
            )
        }
        val aiController = remember { AiAssist.controller(context) }
        val aiEnabled by prefs.aichatAi.enabled.observeAsState()
        val aiState by aiController.state.collectAsState()
        LaunchedEffect(aiEnabled, aiState) {
            if (AiFeatureGate.shouldCloseAssist(aiEnabled, aiState)) aiController.reset()
        }
        val keyboardManager by context.keyboardManager()
        if (AiFeatureGate.showAiButton(aiEnabled)) {
            AiButton(
                controller = aiController,
                modifier = Modifier.fillMaxHeight().width(ButtonWidth),
                iconModifier = Modifier.size(IconSize),
                // The chips live in the smartbar, which only the text layout has.
                onOpen = { keyboardManager.activeState.imeUiMode = ImeUiMode.TEXT },
            )
        }
        ClipboardButton()
        Spacer(modifier = Modifier.weight(1f))
        // Live translation goes through the AI backend, so it follows the same "Trợ lý AI" setting.
        if (AiFeatureGate.showAiButton(aiEnabled)) {
            TranslateButton(
                controller = aiController,
                modifier = Modifier.fillMaxHeight().width(ButtonWidth),
                iconModifier = Modifier.size(IconSize),
                // The translation shows in the smartbar, which only the text layout has.
                onOpen = { keyboardManager.activeState.imeUiMode = ImeUiMode.TEXT },
            )
        }
        StickerButton()
        // Opens the DBoard settings app (KeyCode.SETTINGS → FlorisImeService.launchSettings()).
        BarButton(
            keyData = TextKeyData.SETTINGS,
            icon = Icons.Outlined.Settings,
            description = stringRes(R.string.aichat__bottom_bar__settings),
        )
    }
}

/**
 * Opens the clipboard history to pick an item to paste, and closes it again (back to the letters). The history
 * itself stays off until the user turns it on in that panel (`clipboard__history_enabled` defaults to false).
 */
@Composable
private fun ClipboardButton() {
    val context = LocalContext.current
    val keyboardManager by context.keyboardManager()
    val state by keyboardManager.activeState.collectAsState()
    val open = state.imeUiMode == ImeUiMode.CLIPBOARD
    val description = stringRes(R.string.aichat__bottom_bar__clipboard)
    SnyggIconButton(
        elementName = FlorisImeUi.SmartbarActionKey.elementName,
        onClick = {
            keyboardManager.activeState.imeUiMode = if (open) ImeUiMode.TEXT else ImeUiMode.CLIPBOARD
        },
        modifier = Modifier
            .fillMaxHeight()
            .width(ButtonWidth)
            .semantics { contentDescription = description },
    ) {
        SnyggIcon(
            elementName = FlorisImeUi.SmartbarActionKey.elementName,
            imageVector = Icons.Outlined.ContentPaste,
            modifier = Modifier.size(IconSize),
        )
    }
}

/**
 * Opens the sticker panel directly (instead of emoji key, then the sticker tab), and closes it again (back to the
 * letters). Not tied to the AI setting: stickers work offline.
 */
@Composable
private fun StickerButton() {
    val context = LocalContext.current
    val keyboardManager by context.keyboardManager()
    val state by keyboardManager.activeState.collectAsState()
    val tab by AiChatMediaTabState.current.collectAsState()
    val open = state.imeUiMode == ImeUiMode.MEDIA && tab == AiChatMediaTab.STICKERS
    val description = stringRes(R.string.aichat__media__tab_stickers)
    SnyggIconButton(
        elementName = FlorisImeUi.SmartbarActionKey.elementName,
        onClick = {
            if (open) {
                keyboardManager.activeState.imeUiMode = ImeUiMode.TEXT
            } else {
                AiChatMediaTabState.select(AiChatMediaTab.STICKERS)
                keyboardManager.activeState.imeUiMode = ImeUiMode.MEDIA
            }
        },
        modifier = Modifier
            .fillMaxHeight()
            .width(ButtonWidth)
            .semantics { contentDescription = description },
    ) {
        @Suppress("DEPRECATION") // Same icon as the media input's sticker tab, which is always laid out LTR.
        SnyggIcon(
            elementName = FlorisImeUi.SmartbarActionKey.elementName,
            imageVector = if (open) Icons.Filled.StickyNote2 else Icons.Outlined.StickyNote2,
            modifier = Modifier.size(IconSize),
        )
    }
}

@Composable
private fun BarButton(keyData: KeyData, icon: ImageVector, description: String) {
    val context = LocalContext.current
    val keyboardManager by context.keyboardManager()
    KeyboardLikeButton(
        elementName = FlorisImeUi.SmartbarActionKey.elementName,
        inputEventDispatcher = keyboardManager.inputEventDispatcher,
        keyData = keyData,
        modifier = Modifier
            .fillMaxHeight()
            .width(ButtonWidth)
            .semantics { contentDescription = description },
    ) {
        SnyggIcon(
            elementName = FlorisImeUi.SmartbarActionKey.elementName,
            imageVector = icon,
            modifier = Modifier.size(IconSize),
        )
    }
}
