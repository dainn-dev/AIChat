/**
 * The app's privacy policy, served at `GET /legal/privacy` (Google Play needs a public URL). Keep it in step with
 * docs/memory-privacy.md, docs/telemetry-api.md, docs/credits-api.md and docs/model-training.md.
 *
 * DRAFT: needs legal review before the Play submission (see mobile/android/docs/play-release.md). `CONTACT` is a
 * placeholder the owner must replace.
 */
export const PRIVACY_POLICY_UPDATED = '2026-11-29';
export const CONTACT = '[EMAIL LIÊN HỆ / CONTACT EMAIL]';

export interface PolicySection {
  heading: string;
  paragraphs: string[];
}

export const PRIVACY_POLICY: Record<
  'vi' | 'en',
  { title: string; intro: string; sections: PolicySection[] }
> = {
  vi: {
    title: 'Chính sách quyền riêng tư của DBoard',
    intro:
      'DBoard là bàn phím Android có trợ lý AI. Chính sách này nói rõ ứng dụng thu thập dữ liệu gì, dùng vào việc gì, ' +
      'chia sẻ với ai và bạn kiểm soát thế nào.',
    sections: [
      {
        heading: '1. Bàn phím không gửi những gì bạn gõ',
        paragraphs: [
          'Việc gõ phím, gợi ý từ, vuốt chữ và kiểm tra chính tả chạy hoàn toàn trên điện thoại. Nội dung bạn gõ không ' +
            'được gửi đi, trừ khi chính bạn bấm một chức năng AI (xem mục 3).',
          'Trợ lý AI tắt theo mặc định. Khi tắt, bàn phím không kết nối máy chủ AIChat để xử lý văn bản.',
        ],
      },
      {
        heading: '2. Tài khoản',
        paragraphs: [
          'Để dùng AI, bạn tạo tài khoản bằng email và mật khẩu (mật khẩu chỉ được lưu dưới dạng băm). Chúng tôi lưu ' +
            'số lượt AI đã dùng mỗi ngày để áp dụng giới hạn miễn phí.',
        ],
      },
      {
        heading: '3. Khi bạn dùng chức năng AI',
        paragraphs: [
          'Khi bạn bấm Gợi ý trả lời, Viết lại, Sửa lỗi, Viết giúp, Dịch hoặc Tóm tắt, văn bản liên quan (nội dung ô ' +
            'đang gõ, hoặc đoạn chat bạn đang trả lời) được gửi qua kết nối mã hoá tới máy chủ AIChat, rồi tới nhà cung ' +
            'cấp mô hình ngôn ngữ (OpenAI) để tạo kết quả.',
          'Đọc tin nhắn (dịch vụ Trợ năng của Android) là tuỳ chọn, chỉ bật khi bạn đồng ý trên màn hình giải thích. ' +
            'Nó chỉ đọc các tin nhắn đang hiển thị và tên người bạn đang chat, đúng lúc bạn bấm Gợi ý trả lời; không đọc ' +
            'ô mật khẩu, không chạy ngầm. Nếu không đọc được, ứng dụng có thể dùng nội dung bạn vừa sao chép trong 2 phút ' +
            '(không gửi mã xác nhận, mật khẩu hay đường link chứa khoá).',
          'Chia sẻ ảnh chụp màn hình: chữ trong ảnh được nhận dạng ngay trên điện thoại; chỉ phần chữ được gửi đi, ảnh ' +
            'không rời khỏi máy.',
          'Khi bạn bấm Báo cáo trên một nội dung AI tạo ra, nội dung đó được lưu để chúng tôi kiểm duyệt và cải thiện ' +
            'bộ lọc; báo cáo bị xoá cùng tài khoản.',
        ],
      },
      {
        heading: '4. Ghi nhớ (tuỳ chọn)',
        paragraphs: [
          'Nếu bạn bật Ghi nhớ trong tài khoản, máy chủ lưu các cuộc trò chuyện đọc qua bàn phím và rút ra ghi nhớ ' +
            '(ví dụ sở thích, cách xưng hô) để gợi ý sau tốt hơn. Dữ liệu nhạy cảm (sức khoẻ, tài chính, trẻ vị thành ' +
            'niên) bị loại bỏ; email, số điện thoại, số thẻ, địa chỉ bị che trước khi lưu.',
          'Bạn xem và xoá được từng cuộc trò chuyện, từng ghi nhớ. Tắt Ghi nhớ sẽ xoá các cuộc trò chuyện đã lưu qua ' +
            'bàn phím và ghi nhớ chỉ rút ra từ chúng. Xoá là xoá vĩnh viễn.',
        ],
      },
      {
        heading: '5. Dùng dữ liệu để cải thiện mô hình (tuỳ chọn)',
        paragraphs: [
          'Chỉ khi bạn bật riêng tuỳ chọn này, các tin nhắn được lưu sau thời điểm bật có thể được dùng để tinh chỉnh ' +
            'mô hình trả lời (đã lọc dữ liệu nhạy cảm, không kèm mã người dùng hay tên liên hệ). Dữ liệu đã đưa vào một ' +
            'mô hình đã huấn luyện không thể gỡ khỏi mô hình đó; nó chỉ mất đi khi mô hình được huấn luyện lại.',
        ],
      },
      {
        heading: '6. Báo cáo ẩn danh',
        paragraphs: [
          'Khi Trợ lý AI đang bật và bạn không tắt "Gửi báo cáo ẩn danh", ứng dụng gửi: việc đọc tin nhắn có thành công ' +
            'ở từng ứng dụng chat không (chỉ tên các ứng dụng chat phổ biến, ứng dụng khác ghi là "khác"), loại lỗi khi ' +
            'gọi AI, và vị trí lỗi trong mã khi ứng dụng gặp sự cố. Không bao giờ có nội dung tin nhắn, danh bạ hay nội ' +
            'dung gõ. Báo cáo dùng một mã cài đặt ngẫu nhiên, không gắn với tài khoản; tắt báo cáo sẽ xoá mã này.',
        ],
      },
      {
        heading: '7. Mua lượt AI',
        paragraphs: [
          'Ở bản phát hành ngoài Google Play, bạn có thể mua lượt AI bằng chuyển khoản ngân hàng qua payOS. Chúng tôi lưu ' +
            'gói đã mua, số tiền, thời điểm và mã giao dịch; không nhận hay lưu thông tin tài khoản ngân hàng hoặc thẻ của ' +
            'bạn. Hồ sơ thanh toán được giữ lại theo yêu cầu kế toán kể cả khi bạn xoá tài khoản.',
        ],
      },
      {
        heading: '8. Bên xử lý dữ liệu',
        paragraphs: [
          'OpenAI (tạo nội dung AI và embedding), PostHog (thống kê sử dụng, không kèm nội dung), Sentry (báo lỗi), ' +
            'payOS (thanh toán), Cloudflare (kết nối mạng tới máy chủ). Chúng tôi không bán dữ liệu của bạn và không dùng ' +
            'nó cho quảng cáo.',
        ],
      },
      {
        heading: '9. Bảo mật và lưu trữ',
        paragraphs: [
          'Mọi kết nối đều mã hoá (HTTPS). Phiên đăng nhập trên điện thoại được mã hoá bằng khoá của Android Keystore. ' +
            'Mỗi cuộc trò chuyện chỉ giữ tối đa 2.000 tin nhắn gần nhất.',
        ],
      },
      {
        heading: '10. Quyền của bạn',
        paragraphs: [
          'Bạn có thể xem, xoá cuộc trò chuyện và ghi nhớ trong ứng dụng, tắt từng tuỳ chọn bất cứ lúc nào, và yêu cầu ' +
            `xoá tài khoản qua ${CONTACT}. Ứng dụng không dành cho trẻ em dưới 13 tuổi.`,
        ],
      },
      {
        heading: '11. Liên hệ và thay đổi',
        paragraphs: [
          `Mọi câu hỏi xin gửi tới ${CONTACT}. Khi chính sách thay đổi, ngày cập nhật ở cuối trang sẽ thay đổi; thay đổi ` +
            'quan trọng sẽ được thông báo trong ứng dụng.',
        ],
      },
    ],
  },
  en: {
    title: 'DBoard privacy policy',
    intro:
      'DBoard is an Android keyboard with an AI assistant. This policy explains what the app collects, why, who it is ' +
      'shared with, and how you control it.',
    sections: [
      {
        heading: '1. The keyboard does not send what you type',
        paragraphs: [
          'Typing, word suggestions, glide typing and spell checking run entirely on your phone. What you type is not ' +
            'sent anywhere unless you tap an AI feature yourself (see section 3).',
          'The AI assistant is off by default. While it is off, the keyboard does not contact the AIChat server to ' +
            'process text.',
        ],
      },
      {
        heading: '2. Account',
        paragraphs: [
          'To use the AI you create an account with an email address and a password (stored only as a hash). We keep ' +
            'a daily count of AI uses to apply the free limit.',
        ],
      },
      {
        heading: '3. When you use an AI feature',
        paragraphs: [
          'When you tap Suggest replies, Rewrite, Fix errors, Write for me, Translate or Summarize, the relevant text ' +
            '(the field you are typing in, or the chat you are replying to) is sent over an encrypted connection to the ' +
            'AIChat server and to the language-model provider (OpenAI) to produce the result.',
          'The chat reader (an Android accessibility service) is optional and only turned on after you agree on its ' +
            'explanation screen. It reads only the messages on screen and the name of the person you are chatting with, ' +
            'at the moment you tap Suggest replies; it never reads password fields and does not run in the background. ' +
            'If it cannot read the chat, the app may use text you copied in the last 2 minutes (never codes, passwords ' +
            'or links that contain keys).',
          'Shared screenshots: text is recognized on the phone; only the text is sent, the image never leaves the device.',
          'When you tap Report on AI-generated content, that content is stored so we can review it and improve the ' +
            'filters; reports are deleted with the account.',
        ],
      },
      {
        heading: '4. Memory (optional)',
        paragraphs: [
          'If you turn on Memory in your account, the server stores conversations read through the keyboard and derives ' +
            'memories (e.g. interests, forms of address) to improve later suggestions. Sensitive data (health, finances, ' +
            'minors) is dropped; emails, phone numbers, card numbers and addresses are masked before storage.',
          'You can view and delete each conversation and memory. Turning Memory off deletes the keyboard conversations ' +
            'and the memories derived only from them. Deletion is permanent.',
        ],
      },
      {
        heading: '5. Model improvement (optional)',
        paragraphs: [
          'Only if you turn on this separate option, messages stored after that moment may be used to fine-tune the ' +
            'reply model (sensitive data filtered, no user ids or contact names). Data already used to train a model ' +
            'cannot be removed from that model; it leaves only when the model is retrained without it.',
        ],
      },
      {
        heading: '6. Anonymous reports',
        paragraphs: [
          'While the AI assistant is on and you have not turned off "Send anonymous reports", the app sends whether the ' +
            'chat reader could read each chat app (only well-known chat apps are named; others count as "other"), the ' +
            'kind of error when an AI request fails, and code locations when the app crashes. Never message text, ' +
            'contacts or typing. Reports use a random install id that is not linked to your account; turning reports ' +
            'off deletes it.',
        ],
      },
      {
        heading: '7. Buying AI credits',
        paragraphs: [
          'In the version distributed outside Google Play you can buy AI credits by bank transfer through payOS. We keep ' +
            'the pack, amount, time and transaction reference; we never receive or store your bank account or card ' +
            'details. Payment records are kept for accounting even if you delete your account.',
        ],
      },
      {
        heading: '8. Processors',
        paragraphs: [
          'OpenAI (AI generation and embeddings), PostHog (usage analytics, no content), Sentry (error reports), payOS ' +
            '(payments), Cloudflare (network connection to the server). We do not sell your data or use it for ads.',
        ],
      },
      {
        heading: '9. Security and retention',
        paragraphs: [
          'All connections are encrypted (HTTPS). The sign-in session on the phone is encrypted with an Android Keystore ' +
            'key. Each conversation keeps at most its 2,000 most recent messages.',
        ],
      },
      {
        heading: '10. Your rights',
        paragraphs: [
          'You can view and delete conversations and memories in the app, turn each option off at any time, and ask for ' +
            `your account to be deleted at ${CONTACT}. The app is not intended for children under 13.`,
        ],
      },
      {
        heading: '11. Contact and changes',
        paragraphs: [
          `Questions: ${CONTACT}. When this policy changes, the date at the bottom changes; important changes are ` +
            'announced in the app.',
        ],
      },
    ],
  },
};

const escape = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export function renderPrivacyPolicy(lang: 'vi' | 'en'): string {
  const p = PRIVACY_POLICY[lang];
  const other =
    lang === 'vi'
      ? '<a href="?lang=en">English</a>'
      : '<a href="?lang=vi">Tiếng Việt</a>';
  const updated = lang === 'vi' ? 'Cập nhật' : 'Last updated';
  return (
    `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(p.title)}</title></head>` +
    `<body style="font-family:sans-serif;max-width:44rem;margin:2rem auto;padding:0 1rem;line-height:1.55">` +
    `<p style="text-align:right">${other}</p><h1>${escape(p.title)}</h1><p>${escape(p.intro)}</p>` +
    p.sections
      .map(
        (s) =>
          `<h2>${escape(s.heading)}</h2>${s.paragraphs.map((x) => `<p>${escape(x)}</p>`).join('')}`,
      )
      .join('') +
    `<p><em>${updated}: ${PRIVACY_POLICY_UPDATED}</em></p></body></html>`
  );
}

/** `GET /legal/delete-account`: the web link Google Play requires for account deletion requests. */
export function renderDeleteAccountPage(lang: 'vi' | 'en'): string {
  const vi = lang === 'vi';
  const title = vi ? 'Xoá tài khoản DBoard' : 'Delete your DBoard account';
  const steps = vi
    ? [
        'Trong ứng dụng: Cài đặt › Tài khoản AIChat › Xoá tài khoản, rồi nhập mật khẩu để xác nhận.',
        `Không còn dùng được ứng dụng: gửi email tới ${CONTACT} từ địa chỉ email của tài khoản, tiêu đề "Xoá tài khoản". Chúng tôi xoá trong vòng 30 ngày.`,
      ]
    : [
        'In the app: Settings › AIChat account › Delete account, then enter your password to confirm.',
        `If you can no longer use the app: email ${CONTACT} from the account's email address with the subject "Delete account". We delete it within 30 days.`,
      ];
  const what = vi
    ? 'Bị xoá vĩnh viễn: tài khoản, phiên đăng nhập, cuộc trò chuyện và tin nhắn đã lưu, ghi nhớ, nhật ký yêu cầu AI, báo cáo nội dung, số lượt AI chưa dùng và số liệu sử dụng. Được giữ lại: hồ sơ thanh toán (gói, số tiền, thời điểm, mã giao dịch) không gắn với tài khoản, theo yêu cầu kế toán. Dữ liệu đã dùng để huấn luyện mô hình (chỉ khi bạn đã bật tuỳ chọn này) không thể gỡ khỏi mô hình đã huấn luyện.'
    : 'Permanently deleted: the account, sessions, saved conversations and messages, memories, AI request logs, content reports, unused AI credits and usage counts. Kept: payment records (pack, amount, time, transaction reference) with no link to the account, for accounting. Data already used to train a model (only if you turned that option on) cannot be removed from a trained model.';
  const other = vi
    ? '<a href="?lang=en">English</a>'
    : '<a href="?lang=vi">Tiếng Việt</a>';
  return (
    `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title></head>` +
    `<body style="font-family:sans-serif;max-width:44rem;margin:2rem auto;padding:0 1rem;line-height:1.55">` +
    `<p style="text-align:right">${other}</p><h1>${escape(title)}</h1><ol>` +
    steps.map((s) => `<li>${escape(s)}</li>`).join('') +
    `</ol><p>${escape(what)}</p></body></html>`
  );
}
