# Kế hoạch: tính phí chi tiết cho mọi request (từ dịch tin nhắn đến Soniox)

> **Cho người thực thi:** làm theo thứ tự Phase. Mỗi task có tiêu chí hoàn thành và test. Không bật thu phí thật (`WALLET_CHARGING_ENABLED=true`) trước khi Phase 1 chạy shadow đủ lâu để hiệu chỉnh giá (xem D2) và PayOS đã cấu hình.

**Mục tiêu:** Mỗi request tốn chi phí AI/speech tạo đúng **một dòng sử dụng có thể giải thích được**: thao tác gì, kích thước bao nhiêu (token, giây audio, ảnh), model/provider nào, chi phí provider thực tế, số tiền trừ ví, và trạng thái (đã trừ / hoàn). Người dùng xem được từng dòng trên portal; chủ dịch vụ xem được biên lợi nhuận theo từng loại request.

**Phạm vi:** toàn bộ đường gọi AI và speech của backend: extension (`/v1/ext/*`), live session (`/v1/live/*`), speech relay (`/v1/stt/stream`, Soniox và Deepgram), keyboard Android (`/v1/keyboard/*`), screenshot và share. Không đổi: nạp ví PayOS, quy tắc hoàn tiền khi lỗi provider.

---

## 1. Hiện trạng (đã kiểm tra trên code và production ngày 2026-12-04)

### 1.1 Bảng tất cả request tốn tiền

| Request                                                                        | Endpoint                                        | Gọi provider                                                  | Tính phí hiện tại                 | Vấn đề                                                                                                           |
| ------------------------------------------------------------------------------ | ----------------------------------------------- | ------------------------------------------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Dịch tin nhắn (click / auto-translate)                                         | `POST /v1/ext/translate`                        | 1 lần LLM, ≤ 8000 ký tự                                       | 1 `assist` = 50₫ cố định          | 5 ký tự và 8000 ký tự cùng giá                                                                                   |
| Viết lại / rút gọn / mở rộng / sửa lỗi / dịch nháp                             | `POST /v1/ext/draft`                            | 1 lần LLM                                                     | 1 `assist` = 50₫                  | như trên                                                                                                         |
| Đổi giọng văn                                                                  | `POST /v1/ext/tone`                             | 1 lần LLM                                                     | 1 `assist` = 50₫                  | như trên                                                                                                         |
| Gợi ý trả lời (web chat)                                                       | `POST /v1/ext/reply`                            | 1 lần LLM, ≤ 20 tin                                           | 1 `assist` = 50₫                  | như trên                                                                                                         |
| Dịch phụ đề (chỉ đường Deepgram)                                               | `POST /v1/live/translate` + gọi nội bộ từ relay | 1 lần LLM **mỗi câu**                                         | 1 `assist` = 50₫ **mỗi câu**      | một buổi họp 1 giờ có thể ~600–1000 câu → 30.000–50.000₫ chỉ riêng dịch, không ai nhìn thấy                      |
| Tóm tắt buổi họp                                                               | `POST /v1/live/summary`                         | tới ~9 lần LLM (chia phần 16k ký tự rồi gộp), ≤ 120.000 ký tự | 1 `assist` = 50₫                  | chi phí thật có thể gấp hàng chục lần giá thu                                                                    |
| Gợi ý trả lời / review họp                                                     | `POST /v1/live/suggest`, `/review`              | 1 lần LLM (review tới 4000 token ra)                          | 1 `copilot` = 100₫                | review lớn và suggest nhỏ cùng giá                                                                               |
| Gợi ý sớm (stream)                                                             | `POST /v1/live/hints` (SSE)                     | 1 lần LLM stream                                              | 1 `copilot`; hoàn nếu "im lặng"   | hint im lặng vẫn tốn tiền provider, không được ghi nhận                                                          |
| Đọc màn hình                                                                   | `POST /v1/live/vision`                          | 1 lần vision LLM, ảnh ≤ 2,8 MB                                | 1 `vision` = 500₫                 | ổn với mức giá hiện tại nhưng không biết biên lợi nhuận                                                          |
| Nhận dạng giọng nói (Soniox, đang dùng)                                        | `/v1/stt/stream`                                | Soniox real-time, có dịch                                     | 2₫/giây, giữ trước khối 15 giây   | ledger ghi 1 dòng charge **mỗi 15 giây** + dòng refund cuối → sao kê rất nhiễu; dịch 1 chiều và 2 chiều cùng giá |
| Nhận dạng giọng nói (Deepgram)                                                 | `/v1/stt/stream`                                | Deepgram + LLM dịch mỗi câu                                   | 2₫/giây **cộng** 50₫ mỗi câu dịch | người dùng không biết sẽ bị tính hai loại                                                                        |
| Keyboard: reply / rewrite / translate / proofread / summarize / compose / chat | `/v1/keyboard/*`                                | 1 lần LLM (+ embedding truy xuất memory ở reply)              | 1 `reply` = 50₫                   | chat 12 lượt × 2000 ký tự = câu hỏi 1 dòng                                                                       |
| Tải screenshot                                                                 | `POST /screenshots`                             | không gọi LLM                                                 | 1 `screenshot` = 100₫             | đang thu tiền cho bước **không** tốn chi phí AI                                                                  |
| Phân tích screenshot                                                           | `POST /screenshots/:id/analyze`                 | 1 lần LLM                                                     | **0₫**                            | gọi lại vô hạn lần trên cùng ảnh không mất tiền                                                                  |
| Share menu                                                                     | `POST /v1/share/analyze`                        | 1 lần LLM                                                     | 1 `screenshot` = 100₫             | ổn                                                                                                               |
| Text-to-speech                                                                 | (chưa có)                                       | —                                                             | giá `tts_chars` đã cấu hình       | không có code gọi                                                                                                |
| Trích xuất memory, embedding                                                   | worker nền                                      | LLM + embedding                                               | 0₫                                | chi phí hệ thống, chưa ghi nhận                                                                                  |

### 1.2 Lỗ hổng phải xử lý trước (P0)

1. **`/ai/reply`, `/ai/rewrite`, `/ai/analyze` công khai, không đăng nhập, không tính phí.** Đã xác nhận trên production: gửi body rỗng tới `https://chat-api.dainn.online/ai/*` trả 400 (validation) chứ không phải 401. Ai có URL cũng có thể dùng LLM key production miễn phí. Không client nào gọi các route này (chỉ test backend dùng).
2. **`POST /screenshots/:id/analyze` không tính phí** (xem bảng).
3. **Không ghi nhận chi phí provider:** `LLM_PRICES` và `STT_PRICE_PER_HOUR_USD` chưa đặt trên Pi, nên `spend_counters` luôn ghi 0. `AiRequestLogger.persist()` là no-op; bảng `ai_requests` trên production có 32 dòng và cột `model`, `error_code`, `cost_micro_usd` từ một build cũ (migration `AiRequestsCost1719200000000` không có trong source hiện tại), nhưng code hiện tại không ghi thêm dòng nào. Database dựng mới từ source thiếu 3 cột này.
4. **Không có mã request xuyên suốt:** một request người dùng (vd. tóm tắt = nhiều lần gọi LLM, hoặc JSON-repair retry) tạo nhiều log provider không liên kết với dòng trừ ví.

### 1.3 Những gì đã có và giữ lại

- Ví VND, `wallet_ledger`, trừ nguyên tử `UPDATE … WHERE balance_vnd >= cost` (không âm khi chạy song song, đã test trên PostgreSQL).
- Provider trả token thật: `OpenAiLlmProvider` đọc `usage.prompt_tokens`/`completion_tokens`, kể cả khi stream (`stream_options.include_usage`).
- Hoàn tiền chính xác khi provider lỗi (`runWithCharge`), giữ trước theo khối và hoàn phần thừa cho STT (`SttMeter`).

---

## 2. Quyết định cần chốt (mặc định đề xuất in đậm; sửa trước khi thực thi)

- **D1 Mô hình giá.** **Chi phí + biên (cost-plus) theo đơn vị đo thật**: mỗi loại thao tác có phí cơ bản nhỏ + đơn giá theo token vào, token ra, giây audio hoặc ảnh. Thay thế: giữ giá cố định theo thao tác nhưng chia bậc theo kích thước (S/M/L). Cost-plus công bằng và an toàn biên hơn; bậc kích thước dễ hiểu hơn với người dùng.
- **D2 Hệ số biên và phí tối thiểu.** Đề xuất khởi điểm: **biên ×3 trên chi phí provider, phí tối thiểu 10₫/request, làm tròn lên tới 1₫**. Con số cuối cùng chốt sau 1–2 tuần chạy shadow (Phase 1) với số liệu thật.
- **D3 Tỷ giá USD→VND.** **Cấu hình tay `BILLING_USD_VND_RATE`, cập nhật hằng tháng**, mỗi dòng sử dụng lưu tỷ giá đã dùng. Không gọi API tỷ giá bên ngoài.
- **D4 Mức chi tiết hiển thị cho người dùng.** **Thao tác + kích thước dễ hiểu (vd. "Dịch 1.240 ký tự", "Phụ đề 12 phút 30 giây") + số tiền.** Token chỉ hiện trong trang chi tiết; chi phí provider USD không bao giờ hiện cho người dùng.
- **D5 Request lỗi.** **Không thu**: lỗi provider, `AI_BAD_OUTPUT`, hint im lặng đều hoàn 100%. Chi phí provider vẫn được ghi để theo dõi lỗ.
- **D6 Chi phí hệ thống** (trích xuất memory, embedding, lần JSON-repair retry). **Không thu riêng, tính vào biên**, nhưng ghi nhận theo user để báo cáo.
- **D7 Giá STT theo chế độ.** **Ba mức riêng**: chỉ phiên âm, dịch 1 chiều, dịch 2 chiều. Với Deepgram, phần dịch LLM mỗi câu gộp vào **cùng một dòng phiên STT**, không tạo dòng riêng mỗi câu.
- **D8 Độ chi tiết sao kê.** **Một dòng cho mỗi request**; riêng phiên STT là **một dòng cho mỗi phiên** (cập nhật tạm thời mỗi phút để an toàn khi mất kết nối). Không còn cặp charge/refund theo khối 15 giây.
- **D9 Route `/ai/*`.** **Xóa controller** (không client nào dùng) và chuyển các e2e đang dùng nó sang `/v1/keyboard/reply`. Thay thế: thêm `JwtAuthGuard` + tính phí.

---

## 3. Thiết kế

### 3.1 Công thức giá

Mỗi request có một **SKU** (vd. `ext.translate`, `live.summary`, `stt.soniox.two_way`) trỏ tới một dòng trong **bảng giá có phiên bản**:

```
charge_vnd = max(min_fee_vnd,
                 ceil(base_fee_vnd
                      + input_tokens  / 1000 × in_vnd_per_1k
                      + output_tokens / 1000 × out_vnd_per_1k
                      + audio_seconds × vnd_per_second
                      + images × vnd_per_image))
```

Đơn giá VND được tính sẵn từ giá provider × tỷ giá × biên và lưu trong bảng giá, nên công thức lúc chạy không cần tỷ giá. Mỗi dòng sử dụng lưu `price_version` để hóa đơn cũ luôn giải thích lại được.

### 3.2 Giữ trước → quyết toán (thay cho trừ cố định)

Số token chỉ biết sau khi provider trả lời, nên mỗi request đi theo 3 bước:

1. **Giữ trước** số tiền tối đa ước tính: phí cơ bản + token vào ước tính từ độ dài prompt (ký tự / 3, làm tròn lên) + `max_output_tokens` của request. Đủ ví mới gọi provider; thiếu thì `402 INSUFFICIENT_BALANCE` như hiện nay, kèm `required_vnd` là số tiền giữ trước.
2. **Gọi provider.** Mọi lần gọi provider bên trong (nhiều phần tóm tắt, JSON-repair retry, embedding) cộng dồn token vào cùng request nhờ `AsyncLocalStorage` (xem 3.4).
3. **Quyết toán:** trừ số tiền thật (≤ số đã giữ) và trả lại phần dư. **Không bao giờ thu quá số đã giữ** — số giữ trước đóng vai mức trần người dùng đã đồng ý.

Ví thêm cột `held_vnd`; số dư khả dụng = `balance_vnd − held_vnd`. Giữ trước là `UPDATE wallets SET held_vnd = held_vnd + $x WHERE balance_vnd - held_vnd >= $x` (nguyên tử như hiện nay). Quyết toán trong một transaction: giảm `balance_vnd` số thật, giảm `held_vnd` số đã giữ, ghi **một** dòng `wallet_ledger` có `usage_event_id`. Request thất bại chỉ nhả giữ, không ghi ledger.

### 3.3 Dữ liệu

**`usage_events`** — một dòng cho mỗi request tốn tiền (thay vai trò "sổ chi tiết"; `usage_counters` giữ làm tổng hợp lịch sử):

| Cột                                                                                 | Ý nghĩa                                                                |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `id`, `user_id`, `created_at`, `settled_at`                                         |                                                                        |
| `sku`, `surface` (`extension`/`live`/`stt`/`keyboard`/`share`/`screenshot`)         |                                                                        |
| `status`                                                                            | `held` → `settled` / `released` (lỗi, không thu) / `expired` (sweeper) |
| `held_vnd`, `charged_vnd`, `price_version`, `usd_vnd_rate`                          |                                                                        |
| `input_tokens`, `output_tokens`, `provider_calls`, `audio_ms`, `images`, `chars_in` | đơn vị đo                                                              |
| `provider_cost_micro_usd`                                                           | chi phí thật, tính từ bảng giá provider                                |
| `model`, `provider`, `error_code`                                                   |                                                                        |
| `session_id`                                                                        | phiên STT/live (nullable)                                              |
| `hold_expires_at`                                                                   | để sweeper nhả giữ bị treo                                             |

**`price_book`** — `(version, sku, base_fee_vnd, min_fee_vnd, in_vnd_per_1k, out_vnd_per_1k, vnd_per_second, vnd_per_image, active_from)`; chỉ thêm phiên bản mới, không sửa phiên bản cũ.

**`provider_prices`** — chi phí provider USD theo model (thay `LLM_PRICES` env và `STT_PRICE_PER_HOUR_USD`), có phiên bản, để tính `provider_cost_micro_usd` và để tính lại đơn giá VND khi đổi biên.

**`ai_requests`** — sửa `persist()` để ghi mỗi lần gọi provider (gắn `usage_event_id`), và thêm migration tương thích `ADD COLUMN IF NOT EXISTS model, error_code, cost_micro_usd` để database mới khớp production.

Tất cả thay đổi schema qua migration TypeORM; migration ví/giá không đảo ngược được (`down()` ném lỗi, như `WalletBilling`).

### 3.4 Ngữ cảnh tính phí xuyên suốt

`UsageService.meter(user, sku, estimate, work)` thay `runWithCharge`: mở `AsyncLocalStorage` chứa `usage_event_id`, giữ tiền, chạy `work`. `AiRequestLogger.record()` (mọi lần gọi provider đều qua đây) đọc ngữ cảnh và cộng token/chi phí vào event. Nhờ đó tóm tắt nhiều phần, retry, và embedding của keyboard reply tự động gom về đúng một dòng mà không phải truyền tham số qua mọi hàm.

### 3.5 Phiên nhận dạng giọng nói

- Một `usage_event` cho mỗi phiên (`sku = stt.<provider>.<mode>`), giữ trước theo khối như hiện nay nhưng chỉ tăng `held_vnd`.
- Mỗi 60 giây ghi tạm `audio_ms` đã dùng vào event (để sweeper quyết toán đúng nếu tiến trình chết).
- Khi đóng socket: quyết toán theo giây thật; nhả phần giữ dư.
- Deepgram: mỗi câu dịch qua LLM cộng token vào **event của phiên** (cùng `session_id`), không trừ ví riêng mỗi câu.
- Chi phí Soniox: `provider_prices` theo giờ audio cho từng chế độ; **đối chiếu với hóa đơn Soniox thật trước khi chốt** (Phase 5) vì chưa xác minh dịch có tính phí thêm hay không.

---

## 4. Các Phase

### Phase 0 — Bịt lỗ hổng (làm ngay, deploy riêng)

- [x] **T0.1** Xóa `AiController` (`/ai/*`) theo D9; chuyển `ai.e2e-spec`, các e2e memory và `extension-live-contract` đang gọi `/ai/reply` sang `/v1/keyboard/reply` hoặc gọi `AiPipelineService` trực tiếp. **Xong khi:** `POST https://chat-api.dainn.online/ai/reply` trả 404. Code đã gỡ controller/service cũ, e2e xác nhận cả ba route `/ai/*` trả 404; cần deploy để kiểm tra production.
- [x] **T0.2** Tính phí `POST /screenshots/:id/analyze` (tạm dùng giá cố định hiện có cho tới Phase 3). **Test:** gọi analyze hai lần → hai lần trừ ví; lỗi provider → hoàn. Đã được áp dụng qua `runWithCharge`; e2e mở rộng kiểm tra lặp lại và hoàn phí (chạy cần PostgreSQL).
- [ ] **T0.3** Đặt `LLM_PRICES` và `STT_PRICE_PER_HOUR_USD` thật trên Pi để `spend_counters` bắt đầu có số liệu. Chưa làm: cần cập nhật secret/env trên Pi và triển khai ngoài phiên này.
- [x] **T0.4** Migration tương thích cột `ai_requests` + triển khai `persist()` (chỉ metadata: type, source, model, token, latency, status, cost; **không** lưu nội dung request/response). **Test:** một request tạo đúng 1 dòng `ai_requests`; cột payload để NULL. Đã thêm migration idempotent và lưu metadata qua entity không ánh xạ các cột payload; unit tests đạt.

### Phase 1 — Đo đạc chế độ shadow (không đổi số tiền thu)

- [x] **T1.1** Migration `usage_events`, `provider_prices`, `price_book` (seed phiên bản 1 = giá cố định hiện tại để đối chiếu). Migration `1720500000000-ItemizedUsageShadow` đã viết và có unit test. **Chưa chạy trên PostgreSQL** trong môi trường này (DB localhost:5432 không khả dụng); chạy migration trước khi deploy.
- [x] **T1.2** Ngữ cảnh `AsyncLocalStorage` + `AiRequestLogger` cộng token vào event. **Test:** `live.summary` 3 phần + gộp → 1 event, `provider_calls = 4`, token = tổng 4 lần. `UsageContext` + `recordProviderUsage()` gom provider usage qua các lần gọi trong cùng event; unit test xác nhận 2 lần gọi chung một event id. Entity `ai_requests` liên kết `usage_event_id`.
- [x] **T1.3** Mọi điểm đang gọi `runWithCharge` tạo `usage_event` với SKU riêng; vẫn trừ giá cố định như hiện tại, đồng thời ghi `shadow_charge_vnd` theo công thức mới. Các wrapper metered (extension, keyboard, live, screenshot/share) dùng `runWithCharge`; provider-cost shadow charge được cập nhật khi quyết toán, logging lỗi shadow không chặn customer charge.
- [x] **T1.4** Báo cáo nội bộ (script hoặc SQL view): theo SKU — số request, token trung bình, chi phí provider, giá cố định đang thu, giá mới dự kiến, biên lợi nhuận. Script `npm run usage:shadow-report -- --days=14` in tổng hợp theo SKU, gồm doanh thu fixed, shadow charge, variance và margin. Chưa chạy thực tế/đợi 1–2 tuần dữ liệu sau migration để chốt D2.

### Phase 2 — Bộ máy giữ trước → quyết toán

- [x] **T2.1** Migration `wallets.held_vnd` (CHECK `held_vnd >= 0 AND held_vnd <= balance_vnd`) và `wallet_ledger.usage_event_id`. Đã thêm migration bất khả nghịch `1720600000000-UsageHoldSettlement` và test DDL; chưa áp dụng trên PostgreSQL trong môi trường này (localhost:5432 từ chối kết nối).
- [x] **T2.2** `UsageService.meter()`: giữ, chạy, quyết toán, nhả; giữ nguyên nguyên tắc không âm. **Test PostgreSQL thật:** 60 request song song trên ví vừa đủ 20 lần giữ → đúng 20 được chạy; sau quyết toán số dư = số dư đầu − tổng `charged_vnd`; `held_vnd` về 0. Bộ máy giữ/quyết toán và test unit đã hoàn thành; test tích hợp PostgreSQL thật đã bổ sung, chạy khi `USAGE_DB_TEST=1` nhưng chưa xác minh tại đây vì localhost:5432 từ chối kết nối.
- [x] **T2.3** Sweeper mỗi 5 phút: event `held` quá `hold_expires_at` → quyết toán theo đơn vị đã ghi (STT) hoặc nhả (request thường). **Test:** giả lập tiến trình chết giữa chừng. Đã thêm `UsageHoldSweeper`, khóa từng event trước khi phục hồi, unit test và test PostgreSQL-gated cho request thường/STT; STT ghi checkpoint audio và tạo một ledger cho phiên.
- [x] **T2.4** Ước tính giữ trước theo SKU (từ độ dài input + `max_output_tokens`). **Test:** không request nào bị thu quá số đã giữ. Đã thêm ước tính token đầu vào, trần output theo SKU, test biên công thức và chặn quyết toán vượt số giữ; mọi quyết toán dùng đúng `price_version` đã chụp lúc bắt đầu.

### Phase 3 — Gắn từng loại request

Mỗi task: đổi `runWithCharge` → `meter(sku, estimate)`, cập nhật test service và e2e, cập nhật tài liệu API tương ứng.

- [x] **T3.1** Extension: `ext.translate`, `ext.draft.<action>`, `ext.tone`, `ext.reply` (`extension-api.md`). Đã chuyển toàn bộ extension sang `UsageService.meter()` với hold theo trần output và quyết toán token thật.
- [x] **T3.2** Live: `live.translate`, `live.summary`, `live.suggest`, `live.review`, `live.hints` (stream: giữ theo `maxOutputTokens`, quyết toán sau `done`; hint im lặng → nhả), `live.vision`. Summary nhiều provider call vẫn là một event; hint im lặng nhả hold.
- [x] **T3.3** STT theo 3.5: Soniox phiên âm/dịch và Deepgram + dịch LLM được gộp trong một event phiên; checkpoint mỗi phút, một ledger khi đóng hoặc sweeper phục hồi. Unit tests xác nhận audio/checkpoint/settle; test PostgreSQL thật còn bị chặn vì localhost:5432 không khả dụng.
- [x] **T3.4** Keyboard 7 endpoint (embedding truy xuất memory tính vào event theo D6) (`keyboard-api.md`). Tất cả endpoint dùng meter chung và provider calls nằm trong cùng async-local event.
- [x] **T3.5** Screenshot/share: bước tải miễn phí; analyze/re-analyze và share mỗi lần tạo đúng một metered event.
- [x] **T3.6** Đã gỡ `WALLET_PRICE_*` và `STT_PRICE_PER_HOUR_USD` khỏi runtime/env; `GET /v1/billing/config` đọc công thức từ `price_book`. Static price constants chỉ còn compatibility/seed cho code cũ, không điều khiển public config hoặc settlement.

### Phase 4 — Người dùng nhìn thấy chi tiết

- [x] **T4.1** `GET /v1/billing/usage?cursor=` và `GET /v1/billing/usage/:id` đã triển khai owner-scoped, cursor pagination, lọc SKU/ngày, kích thước dễ hiểu, token/provider-call ở detail; không trả content hoặc chi phí USD.
- [x] **T4.2** Portal `/billing` có bảng hoạt động, lọc ngày/loại, tổng tiền và mô tả công thức/ ví dụ giá.
- [x] **T4.3** `/me` response `usage.last_charge_vnd` optional field documented and preserved in the backend DTO; Android wire model decodes it, and extension popup shows balance plus last settled charge from `/me`. Kotlin unit-test execution remains blocked because this environment's `JAVA_HOME` points to an invalid `.../bin` directory.
- [x] **T4.4** Điều khoản đã cập nhật mô hình prepaid, hold tối đa, settlement theo số đo thật, nhả hold khi lỗi và checkpoint speech.

### Phase 5 — Đối soát và vận hành

- [x] **T5.1** Có script `billing:daily-report` (theo ngày, SKU và opaque user id) với doanh thu, giá vốn provider, margin và cảnh báo margin thấp/chi phí user bất thường. Unit tests đã đạt.
- [ ] **T5.2** Runbook đối soát hóa đơn LLM gateway và Soniox hàng tháng đã viết tại `backend/docs/billing-reconciliation.md`; đối chiếu hóa đơn thật và điều chỉnh `provider_prices`/tỷ giá cần dữ liệu, quyền truy cập và hóa đơn production, không thể hoàn tất trong phiên này.
- [x] **T5.3** Cập nhật launch checklist, billing API docs và `CLAUDE.md`; cập nhật thêm runbook đối soát.

### Phase 6 — Bật thu phí thật

- [ ] Cấu hình PayOS, chạy thử một lần nạp ví nhỏ, bật `WALLET_CHARGING_ENABLED=true`, theo dõi báo cáo T5.1 trong 7 ngày đầu.

---

## 5. Kiểm thử bắt buộc

- Unit: công thức giá (làm tròn, phí tối thiểu, trần giữ trước), ước tính theo SKU, gom token qua `AsyncLocalStorage`.
- PostgreSQL thật: đồng thời giữ/quyết toán (không âm, `held_vnd` về 0), sweeper, migration trên database mới **và** bản sao production.
- E2E mỗi surface: thành công → 1 event `settled` + 1 dòng ledger; lỗi provider → event `released`, không có ledger, số dư không đổi.
- STT: phiên Soniox và Deepgram, ngắt giữa chừng, ví cạn giữa phiên.
- Hồi quy: client cũ (Android, extension) vẫn đọc được `usage` (chỉ thêm trường).

## 6. Rủi ro

- **Ước tính giữ trước quá cao** chặn người dùng ví thấp dù chi phí thật nhỏ → giới hạn `max_output_tokens` theo SKU và hiển thị rõ "giữ tạm X₫, trừ thật thường ít hơn".
- **Provider không trả usage** (gateway lạ) → dùng ước tính và đánh dấu `estimated = true` trên event; báo cáo T5.1 theo dõi tỷ lệ này.
- **Đổi giá giữa chừng** → mọi event lưu `price_version`; phiên đang chạy dùng phiên bản lúc bắt đầu.
- **Giá Soniox cho phần dịch chưa xác minh** → giữ đơn giá STT hiện tại cho tới khi T5.2 đối chiếu hóa đơn.

---

## Phụ lục A — Bảng giá đề xuất theo chế độ (2026-12-04)

> **Đã triển khai trong code** (chưa deploy) dưới dạng bảng giá cố định theo phiên bản
> `2026-12-04` trong `src/wallet/price-book.ts` (trừ tiền ngay khi giữ chỗ, chưa có
> quyết toán theo token thật). Tên SKU trong code khác bảng nháp dưới đây:
>
> | Bảng nháp                                                                          | SKU trong code                                    |
> | ---------------------------------------------------------------------------------- | ------------------------------------------------- |
> | `ext.translate`, `ext.translate.auto`, `keyboard.translate`, `ext.draft.translate` | `translate.message`                               |
> | `ext.draft.*`, `ext.tone`, `keyboard.rewrite`, `keyboard.proofread`                | `write.edit`                                      |
> | `ext.draft.expand`, `keyboard.rewrite` mode `expand`                               | `write.expand`                                    |
> | `keyboard.compose`                                                                 | `write.compose`                                   |
> | `ext.reply`, `keyboard.reply`                                                      | `reply.suggest`                                   |
> | `keyboard.chat`                                                                    | `assistant.chat`                                  |
> | `keyboard.summarize`                                                               | `text.summarize`                                  |
> | `screenshot.analyze`, `share.analyze`                                              | `chat.analyze`                                    |
> | `stt.deepgram.translate_line`, `/v1/live/translate`                                | `live.subtitle_line`                              |
> | `stt.soniox.translate`                                                             | `speech.translate` (relay hiện luôn dùng giá này) |
> | `stt.soniox.transcribe`                                                            | `speech.transcribe` (chưa client nào dùng)        |
> | `live.summary`, `live.suggest`, `live.hints`, `live.review`, `live.vision`         | giữ nguyên tên                                    |
>
> Tab audio và micro là hai luồng riêng, mỗi luồng tính theo giây (D-quyết định còn mở).

### A.1 Giá vốn dùng để tính

| Hạng mục                           | Giá provider                                                                                                           | Nguồn                                  |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| Soniox real-time STT (`stt-rt-v6`) | **$0.12 / giờ audio**; dịch 1 chiều và 2 chiều "included … at no extra cost"; diarization, nhận diện ngôn ngữ miễn phí | soniox.com/pricing, cập nhật 06/2026   |
| Soniox theo token (để ước trần)    | audio vào $2.00/1M token; text ra $4.00/1M token                                                                       | như trên                               |
| LLM mốc (trả phí dự phòng)         | `gpt-5-mini`: vào $0.25/1M, ra $2.00/1M token                                                                          | developers.openai.com/api/docs/pricing |
| Tỷ giá                             | **26.500₫/USD** (giả định, cấu hình `BILLING_USD_VND_RATE`)                                                            | —                                      |

Quy đổi LLM mốc: **6,6₫ / 1.000 token vào**, **53₫ / 1.000 token ra**. Soniox: **3.180₫/giờ ≈ 53₫/phút** (trần nếu dịch bị tính thêm token: ~75₫/phút).

Giả định ước lượng: tiếng Việt/Anh ~2,5 ký tự/token; mỗi lần gọi thêm 250–500 token prompt hệ thống và 100–300 token suy luận (tính như token ra).

**Lưu ý:** production đang gọi LLM qua gateway riêng `ftoken.dainn.online` với model `auto`, nên chi phí thật có thể thấp hơn nhiều (thậm chí ~0 nếu route sang model miễn phí). Bảng dưới tính theo `gpt-5-mini` để vẫn có lãi khi gateway phải chuyển sang model trả phí. Production dùng `stt-rt-v4`; trang giá chỉ còn nêu `stt-rt-v6` — cần thử nâng model (key hiện tại vẫn chấp nhận `stt-rt-v4`).

### A.2 Bảng giá bán (biên ~×3, làm tròn)

"Ký tự" = độ dài văn bản người dùng gửi (tin nhắn, đoạn hội thoại, ngữ cảnh), tính theo khối bắt đầu.

**Dịch tin nhắn (bảng riêng)**

| SKU                  | Chế độ                              | Giá                      | Ví dụ                               | Giá vốn ước tính |
| -------------------- | ----------------------------------- | ------------------------ | ----------------------------------- | ---------------- |
| `ext.translate`      | Dịch tin nhắn trên web chat (click) | **20₫ + 7₫ / 100 ký tự** | 200 ký tự → 34₫; 8.000 ký tự → 580₫ | 12₫; 198₫        |
| `ext.translate.auto` | Tự dịch khi gõ (auto-translate)     | như trên                 |                                     |                  |
| `keyboard.translate` | Dịch trên bàn phím Android          | như trên                 |                                     |                  |

**Viết / sửa văn bản**

| SKU                                                                 | Chế độ                                        | Giá                       | Ví dụ           |
| ------------------------------------------------------------------- | --------------------------------------------- | ------------------------- | --------------- |
| `ext.draft.*`, `keyboard.rewrite`, `keyboard.proofread`, `ext.tone` | Viết hay hơn, rút gọn, sửa lỗi, đổi giọng văn | **20₫ + 7₫ / 100 ký tự**  | 300 ký tự → 41₫ |
| `ext.draft.expand`                                                  | Mở rộng (đầu ra dài gấp ~1,5)                 | **20₫ + 10₫ / 100 ký tự** | 300 ký tự → 50₫ |
| `keyboard.compose`                                                  | Viết bằng AI từ yêu cầu ngắn                  | **70₫ / lượt**            | vốn ~23₫        |

**Gợi ý trả lời và hội thoại**

| SKU                                   | Chế độ                                         | Giá                                   | Ví dụ                         |
| ------------------------------------- | ---------------------------------------------- | ------------------------------------- | ----------------------------- |
| `ext.reply`, `keyboard.reply`         | 3 gợi ý trả lời                                | **50₫ + 10₫ / 1.000 ký tự hội thoại** | 1.500 ký tự → 65₫ (vốn 22₫)   |
| `keyboard.chat`                       | Hỏi AI trong bàn phím                          | **40₫ + 8₫ / 1.000 ký tự lịch sử**    | 12.000 ký tự → 136₫ (vốn 47₫) |
| `keyboard.summarize`                  | Tóm tắt tin dài                                | **40₫ + 8₫ / 1.000 ký tự**            | 8.000 ký tự → 104₫ (vốn 36₫)  |
| `screenshot.analyze`, `share.analyze` | Phân tích ảnh chụp chat (tải ảnh lên miễn phí) | **150₫ / lượt**                       | vốn ~46₫                      |

**Họp trực tuyến (live session)**

| SKU                           | Chế độ                                                    | Giá                                               | Ví dụ                                                       |
| ----------------------------- | --------------------------------------------------------- | ------------------------------------------------- | ----------------------------------------------------------- |
| `stt.soniox.transcribe`       | Phụ đề chỉ phiên âm, không dịch                           | **120₫ / phút** (2₫/giây)                         | 1 giờ → 7.200₫ (vốn 3.180₫)                                 |
| `stt.soniox.translate`        | Phụ đề có dịch, 1 chiều **hoặc** 2 chiều                  | **180₫ / phút** (3₫/giây)                         | 1 giờ → 10.800₫ (vốn 3.180–4.500₫)                          |
| `live.summary`                | Tóm tắt buổi họp                                          | **60₫ + 15₫ / 1.000 ký tự**                       | 10.000 ký tự → 210₫; 120.000 ký tự → 1.860₫ (vốn 55₫; 622₫) |
| `live.suggest`                | Gợi ý câu trả lời                                         | **60₫ + 8₫ / 1.000 ký tự ngữ cảnh**               | 6.000 ký tự → 108₫ (vốn 45₫)                                |
| `live.hints`                  | Gợi ý sớm khi người khác đang nói                         | **40₫ + 8₫ / 1.000 ký tự ngữ cảnh**; im lặng = 0₫ | 6.000 ký tự → 88₫ (vốn 32₫)                                 |
| `live.review`                 | Biên bản / chấm điểm phỏng vấn                            | **400₫ / lượt**                                   | vốn ~141₫                                                   |
| `live.vision`                 | Đọc màn hình (1 ảnh)                                      | **150₫ / lượt**                                   | vốn ~41₫                                                    |
| `stt.deepgram.translate_line` | Dịch từng câu (chỉ khi dùng Deepgram; Soniox đã gồm dịch) | **30₫ / câu**, gộp vào dòng phiên                 | vốn ~9₫                                                     |

Phí tối thiểu mỗi request: **10₫**. Lỗi provider, `AI_BAD_OUTPUT` và hint im lặng: **0₫** (D5).

### A.3 So với giá cố định đang áp dụng

| Chế độ                          | Hiện tại | Đề xuất (ví dụ điển hình) | Thay đổi                                    |
| ------------------------------- | -------- | ------------------------- | ------------------------------------------- |
| Dịch tin nhắn 200 ký tự         | 50₫      | 34₫                       | rẻ hơn cho tin ngắn                         |
| Dịch tin 8.000 ký tự            | 50₫      | 580₫                      | hiện đang lỗ nếu gateway dùng model trả phí |
| Gợi ý trả lời                   | 50₫      | 65₫                       |                                             |
| Tóm tắt họp 120.000 ký tự       | 50₫      | 1.860₫                    | hiện đang lỗ (~9 lần gọi LLM)               |
| Đọc màn hình                    | 500₫     | 150₫                      | hiện thu cao gấp ~12 lần vốn                |
| Tải screenshot                  | 100₫     | 0₫                        | không gọi AI                                |
| Phân tích screenshot            | 0₫       | 150₫                      | hiện miễn phí, gọi lại vô hạn               |
| Phụ đề Soniox có dịch, 1 giờ    | 7.200₫   | 10.800₫                   | hiện chưa tách chế độ                       |
| Phụ đề Soniox không dịch, 1 giờ | 7.200₫   | 7.200₫                    | không đổi                                   |

Các con số này dùng giá vốn ước tính; chốt lại sau giai đoạn shadow (Phase 1) bằng token thật của từng SKU.
