# Chrome Web Store submission pack

Copy these answers into the Developer Dashboard. Review wording before submitting.

## Store listing

**Name:** Chippi Assistant

**Short description (≤132 chars):**
Translate chat messages, suggest replies, and get live subtitles and a copilot for meetings. Works with Google Chat, WhatsApp Web, Meet, Teams.

**Category:** Productivity

**Detailed description:**

Chippi Assistant helps you read and write in any language while you chat and attend online meetings.

Chat (Google Chat, WhatsApp Web)
- Translate any message you receive with one click.
- Draft replies and change the tone of what you write.
- Optionally translate your text automatically when you stop typing.

Meetings (Google Meet, Microsoft Teams)
- Live subtitles and translation of the tab's audio.
- A copilot that suggests answers and reviews what was said.
- Summaries, and reading of shared slides or screens.
- Optional voice translation on call pages.

How it works
- Sign in on the Chippi portal. The extension then calls the Chippi service, so you never enter a provider key.
- You pay only for what you use from a prepaid wallet. There are no subscriptions and no periodic quotas.
- Chat text, audio and screen frames are sent to the service only when you use a feature, and are not saved to your account.

Privacy policy: https://chippi.dainn.online/privacy
Terms: https://chippi.dainn.online/terms

## Single purpose

Chippi Assistant helps people understand and write messages across languages in chat and online meetings (translation, reply drafting, live subtitles, meeting assistance).

## Permission justifications

| Permission | Justification |
|---|---|
| `storage` | Saves the user's settings and sign-in session (access and refresh tokens) on their device. |
| `unlimitedStorage` | Stores the user's saved live-session transcripts and summaries locally so long meetings are not lost. |
| `activeTab` | Lets the user start live subtitles or screen reading on the tab they are viewing, only after they click the extension. |
| `scripting` | Injects the subtitle and copilot overlay into the meeting tab the user selected. |
| `tabCapture` | Captures the audio of the tab the user chooses, to produce live subtitles and translation. Never runs without a user action. |
| `offscreen` | Processes tab audio in an offscreen document, because a service worker cannot do audio work. |
| `sidePanel` | Shows live subtitles, copilot answers and summaries in Chrome's side panel. |
| Host `https://chat-api.dainn.online/*` | The only service the extension talks to: translation, drafting, speech and sign-in. |
| Content script hosts (Google Chat, WhatsApp Web, Meet, Teams) | Adds the translate and draft buttons to chat pages and the voice-translation switch to call pages. Not injected on other sites. |

**Remote code:** No. All code ships in the package. The extension only sends data to and receives data from the Chippi service.

## Privacy practices (data usage form)

Collected and sent to the Chippi service only when the user triggers a feature:
- **Personally identifiable information:** email address and display name (account).
- **Website content:** chat message text, subtitles and screen frames the user chooses to translate or read.
- **User activity / audio:** audio of the tab the user selects, for live subtitles.
- **Financial and payment information:** none handled by the extension (top-ups go through PayOS on the web portal).

Certifications to tick:
- Data is not sold to third parties.
- Data is not used or transferred for purposes unrelated to the single purpose.
- Data is not used or transferred to determine creditworthiness or for lending.

## Assets still needed (not generated)

- Screenshots 1280x800 or 640x400 (up to 5, include one in dark mode).
- Small promo tile 440x280.
- Support email or URL.
- A short demo video for the reviewer is recommended because of `tabCapture`.

## Release steps

1. Upload `dist/chippi-assistant-<version>-chrome.zip` (built without `WXT_EXTENSION_KEY`).
2. Copy the Store-assigned extension ID.
3. Add it to `NEXT_PUBLIC_EXTENSION_IDS` on the Pi (keep the dev ID), rebuild `web`.
4. Set `NEXT_PUBLIC_EXTENSION_URL` to the Store link after approval.
