# Publishing DBoard on Google Play

What the code already does for Play, and what you do in Play Console. Everything marked **[you]** needs your account,
your decisions or a lawyer.

## 1. The Play build

```bash
cd mobile/android
./gradlew :app:bundleRelease -Paichat.distribution=play     # → app/build/outputs/bundle/release/app-release.aab
```

`-Paichat.distribution=play` (default `github`, see `app/build.gradle.kts` and
`com.aichat.keyboard.distribution.Distribution`):

| | GitHub build | Play build |
|---|---|---|
| Self-update from GitHub Releases (`AppUpdater`) | yes | **removed**: `REQUEST_INSTALL_PACKAGES`, `UPDATE_PACKAGES_WITHOUT_USER_ACTION` and the update receivers are stripped from the manifest (`app/src/play/AndroidManifest.xml`), the "Cập nhật ứng dụng" entry is hidden. Play policy forbids self-updates. |
| VND wallet balance and pay-as-you-go AI | yes | yes; shows the existing balance and a neutral low-balance message |
| Wallet top-ups via the Chippi portal (PayOS) | yes | **hidden**: no external payment link or directions to top up outside the app |

**Signing [you].** Both builds share the application ID `online.dainn.aichat.keyboard`. To let people move from the
GitHub APK to Play without uninstalling, enrol in Play App Signing **with the existing release key**
(`~/.android/aichat-release.jks`, Play Console → "Use existing app signing key", export with Google's PEPK tool) and
use a separate upload key. If Play generates a new signing key instead, GitHub installs cannot update from Play.

**Version codes** are shared by both channels: every upload must have a higher `versionCode` than any APK already
published anywhere.

## 2. Policy requirements and where they are met

| Play requirement | Where |
|---|---|
| **Accessibility API** declaration + prominent disclosure before enabling | `ChatCaptureConsentScreen` (what is read, when, where it goes, decline button); the service has `isAccessibilityTool=false`. Declaration text in §4. |
| **Account deletion** in the app | Settings › Tài khoản AIChat › Xoá tài khoản (password confirm) → `POST /me/delete-account` |
| **Account deletion** web link | `https://chat-api.dainn.online/legal/delete-account` |
| **Privacy policy** URL | `https://chat-api.dainn.online/legal/privacy` (`?lang=en`) |
| **Generative AI**: users can report offensive output | "Báo cáo" chip on reply suggestions, summaries, rewritten text, and chat answers → `POST /v1/ai/reports` (`ai_content_reports` table; review with the SQL below) |
| No self-update, no outside payments | Play build (§1) |
| Target API | `targetSdk` 36 |

Review reports with SQL until there is an admin screen:

```sql
SELECT id, created_at, surface, action, reason, left(content, 200) FROM ai_content_reports
 WHERE reviewed_at IS NULL ORDER BY created_at;
UPDATE ai_content_reports SET reviewed_at = now() WHERE id = '<id>';
```

## 3. Data safety form

| Data type | Collected | Shared | Purpose | Optional | Notes |
|---|---|---|---|---|---|
| Email address | yes | no | Account management | no (for AI) | |
| User IDs | yes | no | Account management | no | |
| Messages ("Other in-app messages") | yes | **yes** (OpenAI, as processor) | App functionality, Personalization | yes | Only when the user taps an AI feature; stored only with Memory on |
| Other user-generated content (text in the field) | yes | yes (OpenAI) | App functionality | yes | Rewrite/Fix/Write/Translate |
| Purchase history | yes | no | App functionality | yes | Top-up orders live in the web portal; the wallet is shared across distributions |
| Crash logs / Diagnostics | yes | no | Analytics | yes | Anonymous reports switch |
| App interactions | yes | no | Analytics | yes | Content-free AI usage events (PostHog) |

- Data is encrypted in transit: **yes**. Users can request deletion: **yes** (in app + web link).
- "Processed ephemerally" does not apply to stored conversations (Memory on).
- Typing on the keyboard itself is not collected (on-device).

**[you]** "Shared" vs "processor": Google treats service providers that process data on your behalf (OpenAI,
PostHog, Sentry) as *not* sharing if contracts restrict their use. Confirm with your counsel which way to declare
OpenAI.

## 4. Accessibility API declaration (paste into Play Console)

> DBoard is a keyboard. Its optional "AIChat đọc tin nhắn" accessibility service lets the user get AI reply
> suggestions for the chat they are answering. It reads window content only at the moment the user taps "Gợi ý trả
> lời" (Suggest replies) on the keyboard: the messages visible in the foreground chat app and the chat partner's
> name. It never reads password fields or what the user types, does not observe events in the background (it
> subscribes to window-state changes only to stay connected and ignores them), and stores nothing on the device. The
> text is sent over TLS to our server to generate suggestions. Before the user can enable it, an in-app disclosure
> explains what is read, when, where it is sent and how to turn it off, with Agree and Decline buttons. The keyboard
> works fully without it (copy-paste fallback).

**[you] Video** (Play asks for one): record ① Settings › "Đọc tin nhắn để gợi ý trả lời" → the disclosure → Agree →
system accessibility settings → enable; ② open a chat in Messenger/Zalo → tap the AI button → "Gợi ý trả lời" →
suggestions appear; ③ show it can be turned off.

## 5. Store listing (draft)

**App name** (≤30): `DBoard: Bàn phím AI tiếng Việt`

**Short description vi** (≤80): `Gõ Telex/VNI, vuốt chữ tiếng Việt, gợi ý trả lời bằng AI và sticker tự tạo.`
**Short description en** (≤80): `Vietnamese keyboard with glide typing, AI reply suggestions and custom stickers.`

**Full description vi:**

> DBoard là bàn phím tiếng Việt nhanh, riêng tư, có trợ lý AI khi bạn cần.
>
> ✍️ Gõ tiếng Việt chuẩn: Telex, VNI, đặt dấu kiểu mới hoặc cũ, vuốt chữ tiếng Việt (vuốt "duoc" ra "được"), kiểm tra
> chính tả ngay trên máy.
> 🤖 Trợ lý AI (tuỳ chọn, tắt sẵn): gợi ý trả lời theo giọng thân thiện, hài hước, tán tỉnh, trang trọng…; viết lại,
> sửa lỗi, viết giúp, dịch trực tiếp, tóm tắt đoạn chat.
> 🖼️ Sticker: tự tách nền ảnh thành sticker, thêm chữ, hiệu ứng viền, gợi ý sticker khi gõ.
> 🔒 Riêng tư: những gì bạn gõ ở lại trên máy. AI chỉ chạy khi bạn bấm; ghi nhớ và báo cáo ẩn danh đều có công tắc
> riêng, xoá được bất cứ lúc nào.
>
> Dựa trên FlorisBoard mã nguồn mở (Apache 2.0).

**Full description en:** translate the above.

**Category:** Tools (or Productivity). **Contact email [you].** **Screenshots [you]:** keyboard Telex typing,
glide trail, AI reply suggestions, sticker creator, settings with the AI switch.

## 6. Questionnaires [you]

- **Content rating:** no violence/sexual content in the app itself; the "Flirty" tone produces romantic text. Answer
  honestly about AI-generated content.
- **Target audience:** 18+ recommended (flirty tone, chat with strangers). Not designed for children.
- **Ads:** none. **Government app / financial features / health:** no.
- **News app:** no.

## 7. Before you press "Submit" [you]

1. Replace `[EMAIL LIÊN HỆ / CONTACT EMAIL]` in `backend/src/legal/privacy-policy.ts` and deploy the backend.
2. Legal review of the privacy policy, telemetry default and training consent (`backend/docs/memory-privacy.md`
   §1.2-1.4).
3. Internal testing track first, with the closed-test requirement (new personal developer accounts must run a
   closed test with testers for a period before production; check the current rule in Play Console).
4. Check the merged release manifest of the AAB has no `REQUEST_INSTALL_PACKAGES`:
   `app/build/intermediates/merged_manifests/release/processReleaseManifest/AndroidManifest.xml`.
