# Hồn Rối Nhân Hòa — điều khiển EV3

Website giới thiệu 8 tích trò, có chế độ operator để điều khiển một LEGO MINDSTORMS EV3 trực tiếp từ Chrome qua Bluetooth Classic SPP/Web Serial. Khách chỉ xem nội dung; người có mật khẩu mới thấy Kết nối EV3, Chạy, Dừng khẩn cấp và debug.

Đã bổ sung **SPIKE Prime + Pybricks 4.0** tại `/spike`: web kết nối BLE đến một não chính, điều phối tối đa 8 não phụ qua broadcast, có thử đèn/beep/motor, mô phỏng, trạng thái từng não và các tích trò/âm thanh hiện có. Từ chế độ trình diễn, chọn **Tùy chọn → SPIKE Prime · Nhiều não**.

Trên Windows, nhấp đúp **`start_spike_windows.bat`** để mở thẳng trang SPIKE. Launcher tự chọn cổng local trống từ 8000–8020, không dừng máy chủ khác.

Vận hành SPIKE theo ba bước: **1 · Kết nối Bluetooth → 2 · Chạy master / Nhận READY → Thử đèn/beep/motor**. Não chính có thể đang dừng khi kết nối; bước 2 chạy chương trình đã lưu ở slot đang chọn. Nạp file bằng Pybricks Code và ngắt Pybricks Code trước khi dùng web; các não phụ vẫn cần chạy chương trình bằng nút hub.

**[Hướng dẫn sử dụng SPIKE Prime từ đầu, nạp chương trình và lập trình các cảnh](docs/spike-prime.md)**. Trang SPIKE cho tải một file `.py` hoàn chỉnh theo ID/mã đội/kênh/cổng motor của từng hub. Cảnh mặc định là đèn/beep mẫu; thay SCENES trên từng hub để chạy cơ cấu rối thật. Bluetooth và motor thật cần kiểm chứng trên thiết bị.

Admin robot tách **Thiết lập chạy chính** và **Chạy thử** thành các khu/card riêng. Nút **Lưu cấu hình chạy chính** nằm sát bảng cổng motor và não tham gia từng trò. Lựa chọn chưa lưu được giữ thành bản nháp trên cùng trình duyệt qua lần tải lại; chờ **Đã lưu** để áp dụng cho web trình diễn.

Trong tab SPIKE của `/admin/robots`, **Thử motor riêng từng não** cho phép chọn cổng/tốc độ/góc riêng và chạy chung, ví dụ não chính D và não phụ B. Nạp master mới có `perHubMotor=1`, khai báo đúng cổng motor trên từng hub, rồi chọn cả hai não và bấm **Chạy đồng thời các motor đã chọn**.

## Chạy trên Windows

Yêu cầu Python 3.12+, Chrome desktop và Windows 10/11. Nhấp đúp `start_windows.bat`. Thư viện chỉ được cài ở lần đầu hoặc khi môi trường thiếu dependency; các lần sau web khởi động thẳng tại <http://127.0.0.1:8000> hoặc cổng trống kế tiếp nếu cổng 8000 đang bận.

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

### Robot trong admin và web trình diễn (v2.5.0)

- `/admin/robots`: hai tab SPIKE Prime / EV3, cấu hình lưu trên máy chủ; SPIKE được ưu tiên mặc định. `/spike` chuyển về tab SPIKE.
- `/admin`: nội dung tích trò, opcode và âm thanh vẫn riêng.
- `/`: chọn robot, kết nối/READY, chạy tích trò với các não đã lưu và audio, dừng khẩn. Ngắt kết nối trước khi đổi robot/trang.
- Cập nhật này cần khởi động lại máy chủ một lần và Ctrl+F5. Giữ nguyên mật khẩu, dữ liệu tích trò và file âm thanh.
- Xem [hướng dẫn SPIKE](docs/spike-prime.md) để cấu hình hai hub và nạp chương trình.

Kiểm tra trình duyệt tích hợp: cài Chrome + Playwright, đặt `PLAYWRIGHT_MODULE` nếu dùng bộ runtime có sẵn, chạy `python tools/check_robot_browser.py`. Kiểm tra dùng máy chủ và dữ liệu tạm riêng, không đổi dữ liệu vận hành.
