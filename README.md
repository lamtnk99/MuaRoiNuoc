# Hồn Rối Nhân Hòa — điều khiển EV3

Website giới thiệu 8 tích trò, có chế độ operator để điều khiển một LEGO MINDSTORMS EV3 trực tiếp từ Chrome qua Bluetooth Classic SPP/Web Serial. Khách chỉ xem nội dung; người có mật khẩu mới thấy Kết nối EV3, Chạy, Dừng khẩn cấp và debug.

## Chạy trên Windows

Yêu cầu Python 3.12+, Chrome desktop và Windows 10/11. Nhấp đúp `start_windows.bat`. Thư viện chỉ được cài ở lần đầu hoặc khi môi trường thiếu dependency; các lần sau web khởi động thẳng tại <http://127.0.0.1:8000>.

Lần đầu mở trên localhost, website yêu cầu tạo mật khẩu operator. Sau khi đăng nhập, thanh điều khiển xuất hiện ở cuối màn hình. Trang quản trị nằm tại `/admin`.

Chạy thủ công:

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
.\.venv\Scripts\python.exe -m ev3_control_web
```

## Vận hành

1. Bật Bluetooth trên EV3, tắt chế độ `iPhone/iPad/iPod` và pair brick trong Windows.
2. Chạy chương trình EV3-G chờ Numeric Mailbox theo [hướng dẫn EV3-G](docs/ev3-g-setup.md).
3. Đóng LEGO EV3 Software và ứng dụng khác đang giữ cổng serial.
4. Đăng nhập website, bấm **Kết nối EV3**, chọn brick đã pair và đợi trạng thái **Sẵn sàng**. Trên Windows 10, có thể bấm **COM Win10** rồi chọn cổng Outgoing đã ánh xạ như `COM4`.
5. Mở chi tiết một tích trò và bấm **Chạy**. Chỉ một trò chạy tại một thời điểm; **Dừng khẩn cấp** luôn khả dụng.

Nút **Mô phỏng** cho phép thử đủ luồng READY/ACK/DONE, timeout, packet lỗi và disconnect mà không cần EV3 thật.

## Quản trị và audio

`/admin` cho phép chỉnh opcode EV3, tên nút, bật/tắt, timeout DONE và upload/thay/xóa một file MP3, WAV hoặc OGG tối đa 50 MB cho từng trò. ID tích trò là cố định; opcode action được đặt từ `1–89` và có thể trùng nhau để nhiều trò gọi cùng một action EV3. Vùng `90–99` được giữ cho hệ thống, hiện dùng `90`, `91` và `99`. Cấu hình mới chỉ áp dụng cho trang vận hành sau khi tải lại.

Audio được chuẩn bị trước và bắt đầu sau ACK đúng sequence. Tích trò chỉ được đánh dấu hoàn thành và mở khóa nút khác khi cả robot đã gửi DONE và audio đã phát hết. Robot có thể hoàn thành trước; audio vẫn tiếp tục đến cuối. STOP, lỗi hoặc mất kết nối vẫn dừng audio ngay. Thiếu hay lỗi audio không ngăn robot chạy.

Dữ liệu mặc định nằm ở `%USERPROFILE%\.ev3-control-web`. Có thể đặt nơi khác bằng `EV3_DATA_DIR`.

## Giao thức EV3

- Web → EV3: Numeric Mailbox `cmd`; EV3 → web: `ready`, `ack`, `done`, `error`.
- Payload: `sequenceId × 100 + opcode`, float32 little-endian.
- Action do admin đặt trong khoảng `1–89`; hệ thống `90=HELLO`, `91=HEARTBEAT`, `99=STOP_ALL`.
- Heartbeat 500 ms; watchdog phía EV3 nên dừng motor sau 2 giây.
- STOP gửi cả mailbox 99 và Direct Command `opOutput_Stop` cho A–D.

## Triển khai HTTPS công khai

Web Serial hoạt động trên localhost hoặc secure context. Khi public, chạy FastAPI sau reverse proxy HTTPS và dùng volume bền cho SQLite/audio. Các biến môi trường cần đặt:

```text
EV3_DATA_DIR=D:\du-lieu-hon-roi
EV3_SESSION_SECRET=<chuoi-ngau-nhien-dai>
EV3_ADMIN_PASSWORD=<mat-khau-khoi-tao-lan-dau>
```

Không commit các giá trị này. Cookie operator tự bật `Secure` trên HTTPS. Service worker cache app shell, cấu hình gần nhất, ảnh và audio để laptop đã đăng nhập/chuẩn bị trước tiếp tục vận hành khi mất Internet; admin không chỉnh dữ liệu offline.

Hướng dẫn đầy đủ cho Ubuntu 22.04/24.04 với Docker, Nginx, Certbot, cập nhật và sao lưu: [docs/deploy-ubuntu-vps.md](docs/deploy-ubuntu-vps.md).

## Kiểm thử

```powershell
.\.venv\Scripts\python.exe -m pytest
npm test
```

Các lỗi thường gặp:

- Không mở được cổng: pair lại trong Windows và đóng LEGO EV3 Software.
- Có Bluetooth nhưng không READY: chương trình EV3-G chưa chạy hoặc mailbox `cmd` không phải Numeric/không đúng tên.
- Có ACK nhưng không DONE: action EV3-G chưa gửi `done` với đúng payload đã nhận.
- Mất heartbeat: Receiver/Safety trên EV3 phải chạy song song với Executor.
