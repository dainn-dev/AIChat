# MyJavis (part of the AIChat extension)

Built into the AIChat extension by `wxt.config.ts`: these files are copied as is,
`background.js` is imported by `entrypoints/background.ts`. The panel opens from
the AIChat popup (**Phụ đề & Copilot**) or with `Alt+Shift+J`.

## Original notes

Phụ đề + dịch realtime cho âm thanh trong tab, kèm copilot phỏng vấn / họp. Chạy độc lập, không cần app desktop, không có server riêng.

## Cài đặt (load unpacked)

1. Mở `chrome://extensions`, bật **Developer mode** (cần Chrome/Edge 116+).
2. **Load unpacked** → chọn thư mục `extension/`.
3. Mở **Settings** của extension, nhập API key Soniox (hoặc Deepgram + LLM).
4. Nếu dùng copilot: nhập LLM (OpenAI-compatible), bấm **Grant access & test**, tải CV/JD hoặc brief/agenda lên.

## Sử dụng

1. Ở tab cần dịch, bấm icon MyJavis (hoặc `Alt+Shift+J`) để mở side panel. Chrome chỉ cho bắt tiếng của tab mà bạn đã bấm icon.
2. Chọn nguồn âm thanh và chế độ copilot, bấm **Start**. Lần đầu dùng mic sẽ mở một tab xin quyền.
3. Kéo phụ đề để đổi vị trí trong trang. Rê chuột vào phụ đề và bấm **⧉** để tách thành cửa sổ nổi luôn ở trên, kéo được sang màn hình khác; đóng cửa sổ thì phụ đề về lại trang. **Hold** giữ nguyên gợi ý hiện tại.
4. **Summarize** (dưới transcript): tóm tắt ý chính bằng ngôn ngữ dịch, dùng được cả khi đang chạy lẫn sau khi dừng; cần cấu hình LLM.
5. **Read screen**: đọc slide, sơ đồ, biểu đồ, code đang hiện bằng model vision; kết quả vào transcript. **Choose area** giới hạn vùng chụp, **Auto** tự đọc khi có slide mới.
6. **History**: xem lại, xuất TXT/SRT, tóm tắt ý chính, tạo review hoặc biên bản họp.

Nên đeo tai nghe khi dùng Tab + mic để mic không thu lại tiếng loa.

## Giới hạn

- Không bắt được trang `chrome://` và Chrome Web Store.
- Tab chuyển sang website khác thì phụ đề trên trang biến mất; side panel vẫn chạy. Bấm icon rồi Start lại để có phụ đề.
- Cửa sổ nổi chỉ mở được trên trang HTTPS, thuộc về tab đang dịch (tải lại/đóng tab thì cửa sổ đóng), và mỗi lần chỉ có một: mở nó có thể đóng cửa sổ PiP của Meet.
- Đọc màn hình chỉ thấy phần đang hiện trong tab; video có DRM thường ra hình đen. Tự động bỏ qua vùng chuyển động liên tục (video, webcam).
- PDF scan (không có lớp chữ) không đọc được.
- Đổi ngôn ngữ/nhà cung cấp STT có hiệu lực ở lần Start sau.

## Quyền riêng tư

API key lưu **không mã hóa** trong `chrome.storage.local` của profile trình duyệt, không đồng bộ lên Google, content script không đọc được. Âm thanh gửi tới nhà cung cấp STT; văn bản và trích đoạn tài liệu gửi tới LLM bạn cấu hình. Đọc màn hình gửi ảnh tab (có thể gồm khuôn mặt, tên, chat) tới LLM; ảnh không được lưu. Hãy xin phép người tham gia trước khi ghi âm/phiên âm.

## Phát triển

Không bundler, không dependency. Node 22+: `npm test` chạy unit test, `npm run pack` tạo zip trong `dist/`.

`background.js` (điều phối) → `offscreen/session.js` (audio, STT, copilot) → sự kiện tới `sidepanel/` và `content/overlay.js`.
Vendored: pdf.js 6.5.438 (Apache-2.0), fflate 0.8.3 (MIT).
