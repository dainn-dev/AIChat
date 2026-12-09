import type { Sku } from "./api";
import type { Locale } from "./i18n";
import { PRICE_GROUPS, SKU_DETAILS, type PriceGroup } from "./plans";

const en = {
  language: "Language", pricing: "Pricing", dashboard: "Dashboard", wallet: "Wallet",
  account: "Account", signOut: "Sign out", signIn: "Sign in", signup: "Get started",
  terms: "Terms", privacy: "Privacy",
  description: "Translate chats, write replies, and get live subtitles in your browser or type with DBoard on Android.",
  deleted: "Your account and its data were deleted.", badge: "Your AI sidekick for chats and meetings",
  hero: "Talk to anyone, in any language.",
  intro: "Chippi translates your chats, writes replies, and follows your meetings with live subtitles and a copilot, right in your browser.",
  free: "Get started free", seePricing: "See pricing", mascot: "Chippi, the chick",
  features: [
    ["Translate any chat", "Read Google Chat and WhatsApp Web messages in your language, and send replies in theirs as you type."],
    ["Replies that sound like you", "Get three suggested replies in the tone you pick, or polish, shorten and proofread your draft."],
    ["Live subtitles", "Subtitles and translation for any tab: Meet, Teams, YouTube, webinars."],
    ["Meeting copilot", "Talking points while others speak, suggested answers, and minutes with action items when you finish."],
    ["Read the screen", "Slides, diagrams and code shared on screen, summarised and translated."],
    ["Private by default", "Your browser chats are never stored. You choose what Chippi remembers, and you can delete it all."],
  ],
  keyboardLink: "Android keyboard", keyboardTitle: "DBoard for Android",
  keyboardIntro: "A Vietnamese keyboard with Telex and VNI. Translate, rewrite, or get reply suggestions without leaving the app you’re typing in.",
  apk: "Download APK", releases: "Release notes", apkUnavailable: "The APK is not available for public download yet.",
  install: "Open the APK, then follow the steps in DBoard to enable and select it as your keyboard.",
  pricingTitle: "Simple pay-as-you-go pricing", pricingIntro: "Top up your wallet, use any feature, and see every deduction. No subscription.",
  pricingPageTitle: "Pay only for what you use",
  pricingPageIntro: "Chippi uses a prepaid VND wallet instead of subscriptions. Add any supported amount with VietQR, then use every feature at a clear per-unit price.",
  payg: "Pay as you go", walletTitle: "One wallet, every Chippi tool",
  walletIntro: "Add funds when you need them. Each successful action deducts its published price; failed provider requests are not charged.",
  walletBenefits: ["No subscription", "No expiration or renewal", "All features available", "Transparent VND prices"],
  createAccount: "Create an account", pricesUnavailable: "Live prices are temporarily unavailable. Try again shortly.",
  limits: (min: string, low: string, high: string) => `Characters are counted in started blocks; every use costs at least ${min}. Top up from ${low} to ${high} with PayOS VietQR.`,
  priceUnits: { second: "per second", minute: "per minute", input: "1k input tokens", output: "1k output tokens", image: "image", base: "base", min: "min" },
};

const vi: typeof en = {
  language: "Ngôn ngữ", pricing: "Bảng giá", dashboard: "Tổng quan", wallet: "Ví",
  account: "Tài khoản", signOut: "Đăng xuất", signIn: "Đăng nhập", signup: "Bắt đầu",
  terms: "Điều khoản", privacy: "Quyền riêng tư",
  description: "Dịch tin nhắn, soạn câu trả lời và xem phụ đề trực tiếp trong trình duyệt, hoặc gõ tiếng Việt với DBoard trên Android.",
  deleted: "Tài khoản và dữ liệu của bạn đã được xóa.", badge: "Trợ lý AI cho tin nhắn và cuộc họp",
  hero: "Trò chuyện với mọi người, bằng bất kỳ ngôn ngữ nào.",
  intro: "Chippi dịch tin nhắn, soạn câu trả lời và hỗ trợ bạn trong cuộc họp với phụ đề trực tiếp và gợi ý theo ngữ cảnh, ngay trong trình duyệt.",
  free: "Bắt đầu miễn phí", seePricing: "Xem bảng giá", mascot: "Chú gà Chippi",
  features: [
    ["Dịch tin nhắn", "Đọc tin nhắn Google Chat và WhatsApp Web bằng ngôn ngữ của bạn, rồi dịch câu trả lời ngay khi gõ."],
    ["Trả lời theo giọng của bạn", "Nhận ba gợi ý theo giọng văn bạn chọn, hoặc chỉnh sửa, rút gọn và soát lỗi bản nháp."],
    ["Phụ đề trực tiếp", "Tạo và dịch phụ đề cho mọi tab: Meet, Teams, YouTube và hội thảo trực tuyến."],
    ["Trợ lý cuộc họp", "Nhận gợi ý ý chính và câu trả lời trong cuộc họp, rồi xem biên bản và các việc cần làm khi kết thúc."],
    ["Đọc nội dung màn hình", "Tóm tắt và dịch slide, sơ đồ và mã nguồn được chia sẻ trên màn hình."],
    ["Riêng tư theo mặc định", "Tin nhắn trong trình duyệt không được lưu. Bạn chọn nội dung Chippi được ghi nhớ và có thể xóa bất cứ lúc nào."],
  ],
  keyboardLink: "Bàn phím Android", keyboardTitle: "DBoard cho Android",
  keyboardIntro: "Bàn phím tiếng Việt hỗ trợ Telex và VNI. Dịch, viết lại hoặc nhận gợi ý trả lời ngay trong ứng dụng bạn đang gõ.",
  apk: "Tải APK", releases: "Ghi chú phát hành", apkUnavailable: "APK chưa được cung cấp để tải công khai.",
  install: "Mở tệp APK, rồi làm theo hướng dẫn trong DBoard để bật và chọn bàn phím.",
  pricingTitle: "Dùng bao nhiêu, trả bấy nhiêu", pricingIntro: "Nạp tiền vào ví, sử dụng mọi tính năng và xem từng khoản phí. Không cần đăng ký gói.",
  pricingPageTitle: "Chỉ trả tiền cho phần bạn sử dụng",
  pricingPageIntro: "Chippi dùng ví VND trả trước thay cho gói đăng ký. Nạp tiền bằng VietQR trong giới hạn hỗ trợ, rồi dùng mọi tính năng với đơn giá rõ ràng.",
  payg: "Trả theo lượt dùng", walletTitle: "Một ví cho mọi công cụ Chippi",
  walletIntro: "Nạp tiền khi cần. Mỗi thao tác thành công được tính theo giá công bố; yêu cầu lỗi từ nhà cung cấp không bị tính phí.",
  walletBenefits: ["Không cần đăng ký gói", "Không hết hạn hay gia hạn", "Dùng được mọi tính năng", "Giá VND minh bạch"],
  createAccount: "Tạo tài khoản", pricesUnavailable: "Tạm thời không tải được bảng giá. Vui lòng thử lại sau.",
  limits: (min, low, high) => `Số ký tự được làm tròn lên theo từng khối; mỗi lượt dùng có phí tối thiểu ${min}. Nạp từ ${low} đến ${high} qua PayOS VietQR.`,
  priceUnits: { second: "/ giây", minute: "/ phút", input: "1.000 token đầu vào", output: "1.000 token đầu ra", image: "ảnh", base: "phí cơ bản", min: "tối thiểu" },
};

export const marketingCopy: Record<Locale, typeof en> = { en, vi };

const viGroups: Record<PriceGroup, { title: string; note?: string }> = {
  translate: { title: "Dịch tin nhắn" },
  writing: { title: "Viết và chỉnh sửa" },
  replies: { title: "Trả lời, trợ lý và ảnh chụp màn hình", note: "Tải ảnh lên miễn phí; chỉ tính phí khi phân tích ảnh bằng AI." },
  meetings: { title: "Cuộc họp", note: "Âm thanh từ tab và micrô là hai luồng riêng, mỗi luồng được tính phí theo giây." },
};

const viSkus: Record<Sku, string> = {
  "translate.message": "Dịch tin nhắn (bấm để dịch, dịch tự động hoặc qua bàn phím)",
  "write.edit": "Chỉnh sửa, rút gọn, soát lỗi hoặc đổi giọng văn",
  "write.expand": "Viết thêm từ bản nháp", "write.compose": "Viết bằng AI (bàn phím)",
  "reply.suggest": "Gợi ý trả lời", "assistant.chat": "Hỏi AI (bàn phím)",
  "text.summarize": "Tóm tắt tin nhắn dài", "chat.analyze": "Phân tích ảnh chụp đoạn chat",
  "speech.translate": "Phụ đề trực tiếp có bản dịch", "speech.transcribe": "Phụ đề trực tiếp không dịch",
  "live.subtitle_line": "Dịch riêng một dòng phụ đề", "live.summary": "Tóm tắt cuộc họp",
  "live.suggest": "Gợi ý trả lời trong cuộc họp", "live.hints": "Gợi ý khi người khác đang nói (không tính phí nếu không có gợi ý)",
  "live.review": "Biên bản họp hoặc đánh giá phỏng vấn", "live.vision": "Đọc nội dung màn hình",
};

export const priceGroups = (locale: Locale) => PRICE_GROUPS.map((group) =>
  locale === "vi" ? { id: group.id, ...viGroups[group.id] } : group,
);
export const priceLabel = (locale: Locale, sku: Sku) => locale === "vi" ? viSkus[sku] : SKU_DETAILS[sku].label;
