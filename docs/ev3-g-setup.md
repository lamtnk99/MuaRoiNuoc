# Dựng chương trình chờ tín hiệu trên EV3-G

Tài liệu này mô tả chương trình companion cho EV3 Control Web. File `.ev3` là định dạng dự án độc quyền nên cần dựng các block trong LEGO MINDSTORMS EV3 Software theo sơ đồ dưới đây.

## 1. Mailbox và mã lệnh

Tất cả mailbox đều là **Numeric**:

| Mailbox | Hướng | Ý nghĩa |
|---|---|---|
| `cmd` | Web → EV3 | Nhận lệnh |
| `ready` | EV3 → Web | Xác nhận chương trình đang sẵn sàng |
| `ack` | EV3 → Web | Đã nhận và chấp nhận lệnh |
| `done` | EV3 → Web | Action đã hoàn thành |
| `error` | EV3 → Web | Lệnh không hợp lệ hoặc robot đang bận |

Giá trị nhận được có dạng:

```text
wireValue = sequenceId × 100 + opcode
```

Tách giá trị trong EV3-G:

```text
command   = Round(receivedMessage)
sequence  = Floor(command / 100)
opcode    = command - sequence × 100
```

Mã hệ thống:

- `90`: HELLO — gửi lại cùng giá trị qua mailbox `ready`.
- `91`: HEARTBEAT — reset Timer 1 và gửi lại cùng giá trị qua mailbox `ack`.
- `99`: STOP_ALL — đặt cờ dừng, dừng motor A–D, rồi gửi `ack` và `done`.
- `1–89`: vùng opcode action có thể cấu hình trong admin. Chỉ cần tạo các Case thực sự dùng trên EV3.

## 2. Biến dùng chung

Tạo các biến:

| Biến | Kiểu | Khởi tạo |
|---|---|---:|
| `Busy` | Logic | False |
| `RequestPending` | Logic | False |
| `StopRequested` | Logic | False |
| `StopPending` | Logic | False |
| `StopWireValue` | Numeric | 0 |
| `RequestOpcode` | Numeric | 0 |
| `RequestWireValue` | Numeric | 0 |
| `LastActionSequence` | Numeric | 0 |
| `LastActionDone` | Logic | False |
| `LastActionFailed` | Logic | False |

Timer 1 được dùng làm watchdog heartbeat.

## 3. Sequence Receiver

Receiver phải là một sequence riêng để vẫn đọc message khi action đang chạy.

```text
Start
└─ Loop Unlimited
   ├─ Wait: Messaging → Update → Numeric, title "cmd"
   ├─ Messaging: Receive → Numeric, title "cmd"
   ├─ Round → command
   ├─ sequence = Floor(command / 100)
   ├─ opcode = command - sequence × 100
   └─ Switch Numeric(opcode)
```

Các case:

### Case 90 — HELLO

Gửi `command` qua Messaging Send/Numeric, title `ready`. Để trống tên brick nhận để gửi tới thiết bị đang kết nối.

### Case 91 — HEARTBEAT

1. Reset Timer 1.
2. Gửi `command` qua mailbox `ack`.
3. Không cập nhật `LastActionSequence`.

### Case 99 — STOP_ALL

1. Đặt `StopRequested=True`.
2. Đặt `StopWireValue=command`, `StopPending=True`.
3. Dừng motor A, B, C, D với Brake.
4. Đặt `RequestPending=False`, nhưng **không tự đặt `Busy=False`** khi Executor còn đang thoát khỏi My Block.
5. Gửi `command` qua `ack`.
6. Nếu `Busy=False`, gửi ngay `command` qua `done` rồi đặt `StopPending=False`. Nếu đang bận, Executor sẽ gửi DONE sau khi action đã thoát.

### Các Case action đã cấu hình (1–89)

1. Nếu `sequence == LastActionSequence`:
   - `LastActionFailed=True`: gửi lại `error`.
   - Nếu không lỗi và `LastActionDone=True`: gửi lại `done`.
   - Ngược lại: gửi lại `ack` vì action cũ vẫn đang chạy.
   - Không chạy action lần nữa.
2. Nếu `Busy=True`: gửi `command` qua `error`.
3. Nếu chưa bận:
   - `LastActionSequence=sequence`.
   - `LastActionDone=False`.
   - `LastActionFailed=False`.
   - `StopRequested=False`.
   - `Busy=True`.
   - `RequestOpcode=opcode`.
   - `RequestWireValue=command`.
   - `RequestPending=True`.
   - Gửi `command` qua `ack`.

Default case gửi `command` qua `error`.

## 4. Sequence Executor

```text
Start
└─ Loop Unlimited
   ├─ Wait Until RequestPending=True
   ├─ RequestPending=False
   ├─ Switch Numeric(RequestOpcode)
   │  ├─ 1 → My Block Action_1
   │  ├─ 2 → My Block Action_2
   │  ├─ ...
   │  └─ 9 → My Block Action_9
   ├─ Nếu StopRequested=False:
   │  ├─ gửi RequestWireValue qua mailbox "done"
   │  ├─ LastActionDone=True
   │  └─ LastActionFailed=False
   ├─ Nếu StopRequested=True:
   │  └─ LastActionFailed=True
   ├─ Busy=False
   └─ Nếu StopPending=True:
      ├─ gửi StopWireValue qua mailbox "done"
      └─ StopPending=False
```

Mỗi My Block dài phải kiểm tra `StopRequested` giữa các bước. Ưu tiên Motor `On` + các đoạn Wait ngắn có kiểm tra cờ; tránh `On for Rotations/Degrees` dài vì block có thể giữ Executor quá lâu sau STOP.

Receiver chỉ ghi request; Executor là luồng duy nhất điều khiển motor trong các action thông thường.

## 5. Sequence Safety

```text
Start
├─ Reset Timer 1
└─ Loop Unlimited
   ├─ Đọc Timer 1
   ├─ Nếu Timer 1 > 2.0 giây:
   │  ├─ StopRequested=True
   │  ├─ Dừng motor A–D với Brake
   │  └─ RequestPending=False
   └─ Wait 20 ms
```

Timer được reset mỗi khi Receiver nhận heartbeat `91`. Khi web chưa kết nối, watchdog giữ robot ở trạng thái an toàn.

Không đặt `Busy=False` trực tiếp trong Safety: Executor là sequence chịu trách nhiệm xác nhận action đã thoát. Web lưu sequence kế tiếp trong trình duyệt, nên refresh/reconnect không quay lại sequence `1` và không bị nhầm với action của phiên trước.

## 6. Gán action

Admin cho phép mỗi tích trò chọn opcode action từ 1 đến 89. Nhiều tích trò có thể dùng chung một opcode nếu cần gọi cùng My Block. Ghi lại bảng ánh xạ thực tế cho đội; ví dụ:

| Opcode | My Block EV3-G | Tên hiển thị trên web |
|---:|---|---|
| 1 | `Action_1` | Thao tác 1 |
| 2 | `Action_2` | Thao tác 2 |
| 3 | `Action_3` | Thao tác 3 |
| 4 | `Action_4` | Thao tác 4 |
| 5 | `Action_5` | Thao tác 5 |
| 6 | `Action_6` | Thao tác 6 |
| 7 | `Action_7` | Thao tác 7 |
| 8 | `Action_8` | Thao tác 8 |

Không dùng vùng `90–99` làm action. Hiện `90`, `91` và `99` lần lượt là HELLO, heartbeat và STOP_ALL.

## 7. Checklist thử với brick

1. Chạy chương trình: robot không tự chuyển động.
2. Kết nối web: nhận `READY` và các nút được mở.
3. Bấm từng opcode: web nhận ACK trước, DONE sau.
4. Gửi lại cùng sequence bằng bài test: action không chạy lần hai.
5. Tắt Bluetooth khi motor chạy: tất cả motor dừng trong tối đa 2 giây.
6. Bấm STOP: motor A–D dừng và web nhận DONE.
