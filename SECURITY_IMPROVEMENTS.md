# Kế hoạch cải thiện bảo mật AIChat

Đợt rà soát bao gồm backend NestJS, cổng web Next.js, extension trình duyệt và ứng dụng Android. Một lỗi tính phí được xác nhận bằng kiểm thử cục bộ. Các vấn đề còn lại được ghi nhận từ mã nguồn hoặc phụ thuộc vào cấu hình triển khai; chưa xác nhận tác động trên production.

## 1. Sửa lỗi tính phí ví AI — Đã xác nhận

Backend lưu số token đầu vào ước tính dùng để giữ tiền vào cùng trường chứa số token thực tế. Khi nhà cung cấp báo usage, hệ thống cộng thêm số thực tế rồi dùng tổng để tính phí. Trong kiểm thử cục bộ, 300 token ước tính và 250 token thực tế bị tính thành 550 token: ví bị trừ **59 VND thay vì 38 VND**, chênh **21 VND**. Đây là một giao dịch bị tính cao hơn, không phải hai giao dịch trùng nhau. Xem báo cáo `vuln-0001` (Trung bình, CVSS 4.3).

- Tách số liệu dùng để giữ tiền khỏi số liệu đo được. Cộng dồn usage thực tế qua các lần gọi nhà cung cấp; chỉ dùng ước tính làm dự phòng theo chính sách rõ ràng khi thiếu số đo. Phân biệt trường hợp không có số đo với số đo bằng 0.
- Giữ nguyên giới hạn của khoản giữ tiền và cơ chế chống quyết toán trùng. Thêm kiểm thử cho một hoặc nhiều lần gọi, không có usage, usage bằng 0, và trường hợp chạm giới hạn giữ tiền. Kiểm tra cả số dư ví lẫn số tiền ghi sổ.
- Nếu production đã bật tính phí, xác định phạm vi giao dịch bị ảnh hưởng dựa trên dữ liệu usage đáng tin cậy trước khi quyết định điều chỉnh. Không áp dụng chênh lệch 21 VND cho các giao dịch khác.

Tham chiếu: `backend/src/usage/usage.service.ts:144`, `backend/src/usage/usage.service.ts:700`, `backend/src/usage/usage.service.ts:192`.

## 2. Củng cố vòng đời phiên đăng nhập

- **Đã sửa — tranh chấp refresh token:** Đổi refresh token bằng một cập nhật có điều kiện trên cùng phiên. Kiểm thử xác nhận token cũ không thể dùng lại và yêu cầu không cập nhật được bản ghi không nhận token mới. Chưa chạy kiểm thử tải với các yêu cầu HTTP đồng thời.
- **Đã sửa — thu hồi access token:** Access token nay gắn với phiên và bị từ chối trên các yêu cầu HTTP tiếp theo cũng như khi mở luồng speech mới sau khi phiên bị thu hồi. Đã kiểm thử đăng xuất, đổi mật khẩu và thu hồi phiên extension trên PostgreSQL (15/15 kiểm thử auth đạt). Yêu cầu đã được xác thực và luồng speech đang mở không bị ngắt. Access token cũ không có `sid` cần được làm mới hoặc người dùng cần đăng nhập lại.
- **Đã sửa — vòng lặp đăng nhập:** Portal xóa cả hai cookie khi backend xác nhận phiên không hợp lệ. Kiểm thử HTTP cục bộ xác nhận dashboard và billing về trang đăng nhập trong một lần chuyển hướng, phiên hợp lệ vẫn vào dashboard và lỗi `503` không xóa cookie. Lint, TypeScript và bản build production của portal đạt trên Node.js 22.

Tham chiếu: `backend/src/auth/auth.service.ts:124`, `backend/src/auth/guards/jwt-auth.guard.ts:33`, `web/src/proxy.ts:29`.

## 3. Bảo vệ nội dung nhạy cảm trên Android

- **Đã sửa (chưa build toàn app):** Kiểm tra thuộc tính thật của trường nhập (`EditorInfo.inputType`, class + variation) thay vì biến thể giao diện bàn phím. `allowsKeyboardAi()` (`InputAttributes.kt`) chặn mọi loại ô mật khẩu — số, văn bản, mật khẩu hiển thị, mật khẩu web — và các editor không có kiểu hoặc không focus. Cổng được áp cho `AiAssist.kt`, `AiAssistController.kt`, `AiChatController.kt` (đọc, viết, tóm tắt văn bản, chat) và `ClipboardConversationProvider.kt` (đọc/ghi clipboard). `AccessibilityNodeMapper.kt` bỏ qua nội dung và content-description của node mật khẩu dựa trên cả cờ framework và input type.
  - **Đã kiểm thử:** Biên dịch trực tiếp mã phân loại và `AiInputSensitivityTest.kt` từ cây mã đã tích hợp bằng trình biên dịch Kotlin với Android API 36 (`android.jar`); JUnit chạy 4/4 ca thành công, không bỏ qua ca nào.
  - **Chưa kiểm thử:** Gradle task `bxa51prg3` kết thúc với mã 1 ở bước cấu hình `:lib:native` (`SDK location not found`), trước khi biên dịch mã, vì `local.properties` trỏ tới đường dẫn Windows. SDK tìm thấy trên ổ đĩa cũng thiếu Build Tools phù hợp cho Linux (`aapt`/`aapt2`). Chưa xác minh bản build, lint Gradle hay hành vi của app trên thiết bị/emulator.
  - Bản vá phụ thuộc vào việc app khai báo đúng `inputType` nhạy cảm cho các trường mật khẩu; trường của bên thứ ba khai báo sai `inputType` sẽ không được bảo vệ.
- Cập nhật nội dung xin đồng ý cho chức năng đọc hội thoại: mô tả rõ cả **Gợi ý trả lời** lẫn **Tóm tắt hội thoại**, dữ liệu được đọc và mục đích gửi đến backend.

Tham chiếu: `mobile/android/app/src/main/kotlin/com/aichat/keyboard/ai/AiAssist.kt`, `mobile/android/app/src/main/kotlin/dev/patrickgold/florisboard/ime/editor/InputAttributes.kt`, `mobile/android/app/src/main/kotlin/dev/patrickgold/florisboard/FlorisImeService.kt`, `mobile/android/app/src/main/kotlin/com/aichat/keyboard/capture/AccessibilityNodeMapper.kt`, `mobile/android/app/src/main/res/values/aichat_strings.xml:16`.

## 3b. Extension: cổng isTrusted cho auto-translate

- **Đã sửa:** Listener dùng chung cho `input` và `compositionend` trong `extension/ui/auto-translate.ts` giờ từ chối sự kiện không đáng tin (`!e.isTrusted`) và sự kiện còn trong quá trình nhập IME (`isComposing`) trước khi kích hoạt dịch tự động có tính phí. Trước đây một trang có thể tự phát sự kiện DOM giả để kích hoạt dịch và tiêu tiền ví người dùng.
- **Đã kiểm thử:** Test giả lập `isTrusted` xác nhận sự kiện không đáng tin bị từ chối và sự kiện đáng tin vẫn chạy qua nhánh dịch. 55 kiểm thử Vitest và 36 kiểm thử Node của extension đạt; TypeScript đạt. Chưa kiểm thử bằng keystroke thật trên trình duyệt thật.

Tham chiếu: `extension/ui/auto-translate.ts`, `extension/tests/auto-translate.spec.ts`.

## 4. Siết cấu hình backend và kết nối speech

- **Đã sửa:** `DATABASE_SSL=true` luôn xác minh chứng chỉ PostgreSQL. Cấu hình CA riêng qua `DATABASE_SSL_CA`; cấu hình từ chối tham số TLS trong `DATABASE_URL` để tránh ghi đè chế độ xác minh. Đã bỏ tùy chọn tắt xác minh. 25 kiểm thử cấu hình TLS và biến môi trường đạt; chưa thử bắt tay TLS với PostgreSQL thực.
- **Đã sửa:** Nhà cung cấp speech chỉ dùng khóa tương ứng (`SONIOX_API_KEY` hoặc `DEEPGRAM_API_KEY`). Thiếu khóa của nhà cung cấp đã chọn hoặc còn đặt `STT_API_KEY` khác rỗng thì backend từ chối khởi động. Kiểm thử cấu hình và relay đạt; chưa gọi nhà cung cấp thật hoặc xác minh cấu hình production.
- Đặt thời hạn bắt tay STT và bảo đảm giải phóng kết nối, tài nguyên và khoản giữ tiền khi upstream không mở được phiên.

Tham chiếu: `backend/src/database/data-source-options.ts:28`, `backend/src/config/configuration.ts:361`, `backend/src/stt/stt-relay.service.ts:297`.

## 5. Cập nhật các thư viện có cảnh báo bảo mật

- Backend đã cập nhật `@nestjs/common` (10.4.22), Express (4.22.3), `qs` (6.16.2), các bản `uuid` liên quan (11.1.1), `glob` của TypeORM (14.0.9), `minimatch` (11.0.12) và Sentry (10.78.0, dùng OpenTelemetry core 2.12.1). Bản cập nhật Sentry loại bỏ các gói theo dõi cơ sở dữ liệu không dùng đến mà báo cáo nêu; tích hợp `Postgres` mặc định cũng được tắt để tránh gửi tên người dùng cơ sở dữ liệu vào telemetry.
- Rust native cập nhật `bytes` lên 1.11.1. `cargo test --locked` biên dịch thành công với lockfile mới; crate chưa có ca kiểm thử.
- **Còn mở — CVE-2026-35515:** Bản vá cần nâng NestJS core lên dòng 11. Ứng dụng hiện không dùng `@Sse()`; endpoint live tự ghi SSE frames. Điều này giới hạn phạm vi ảnh hưởng hiện tại nhưng không đóng cảnh báo ở cấp dependency.

**Xác minh backend:** `npm run typecheck` đạt; 696 kiểm thử đơn vị đạt (18 bỏ qua), tổng 714 ca trên 85/89 bộ (4 bộ DB-gated bỏ qua khi không có Postgres). 99 kiểm thử tích hợp HTTP/WebSocket không cần DB đạt và 15 kiểm thử auth trên PostgreSQL đạt. Đã xác nhận lại các gói `@opentelemetry/instrumentation-{pg,knex,mongoose,mysql,mysql2,tedious}` không còn trong lockfile sau khi nâng Sentry. Lint các tệp backend đã sửa đạt; lint toàn backend vẫn lỗi ở ba spec PoC billing/wallet có sẵn ngoài bản vá.
**Xác minh extension:** 55 kiểm thử Vitest và 36 kiểm thử Node đạt; TypeScript (`tsc --noEmit`) đạt.

## 6. Xác minh các mục còn mở

- **Extension:** Kiểm thử bằng thao tác nhập thật trên trình duyệt; rà soát quyền gửi thông điệp và tính riêng tư của nội dung trong chế độ Picture-in-Picture.
- **Android share và clipboard:** Kiểm tra quyền đọc URI, giới hạn giải mã ảnh và hành vi ghi clipboard. Chỉ ghi sau khi dữ liệu được xác thực và người dùng xác nhận.
- **Thanh toán và metering:** Kiểm tra xử lý webhook đến muộn, thời hạn giữ tiền trong các tác vụ dài và tính nhất quán của hoàn tiền.
- **Dữ liệu và telemetry:** Rà soát thời hạn lưu OCR, dữ liệu gửi cho dịch vụ trích xuất, quyền truy cập tệp dữ liệu huấn luyện và lọc dữ liệu nhạy cảm khỏi log.

**Bước tiếp theo:** Sửa lỗi tính phí trước, chạy kiểm thử hồi quy và rà soát khả năng ảnh hưởng đến giao dịch thực tế. Với các mục chưa xác minh, ghi rõ bằng chứng còn thiếu trước khi kết luận về tác động.