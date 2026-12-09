# Thử tối ưu Bluetooth 2.5.11

Web kết nối Bluetooth trực tiếp với não chính. Não chính và não phụ dùng
radio Pybricks. Bản này tiếp tục dùng toàn bộ kết nối không dây.

## Thay đổi

- Master quảng bá chế độ heartbeat 800 ms khi web yêu cầu `pongCredit=1`.
  Master cũ giữ nhịp 400 ms. Mất tín hiệu trên master vẫn có ngưỡng 3000 ms,
  mất radio vẫn 1400 ms như COMPACT_PING.
- PONG kèm số byte đã đọc thay cho INPUT riêng sau cùng một PING. Nếu PONG
  thất lạc, INPUT cộng dồn gửi lại sau 800 ms để giải phóng luồng gửi.
  Không gửi lại thao tác GATT có kết quả chưa rõ.
- Trạng thái định kỳ giảm từ một giây xuống hai giây. READY, ACK, ERROR,
  DONE và STOP vẫn phản hồi theo sự kiện, không chờ chu kỳ này.
- STATUS có RSSI và tuổi gói radio của não phụ. Web và log VPS có độ trễ
  PING/PONG hiện tại và lớn nhất trong phiên.

RSSI hiển thị là đường giữa hai hub, không phải giữa máy tính và hub.
`-128` là chưa nhận dữ liệu trong giây gần nhất theo API Pybricks.
RSSI mạnh cũng không loại trừ nhiễu hoặc lỗi Bluetooth phía máy tính.

## Người tại chỗ

1. Cập nhật VPS, kiểm tra health là 2.5.11.
2. Sao lưu file đang dùng, nạp `Vinfinity_B4_Hub1_Master_Web_WIRELESS_1.py`
   vào não chính Hub 1. Giữ file đang chạy ở não phụ Hub 2.
3. Ngắt Pybricks Code, chạy não phụ, tải mới trang web bằng Ctrl+Shift+R.
4. Kết nối Bluetooth và nhận READY. Cần thấy
   `masterBuild=vinfinity-b4-web-wireless-1`, `pongCredit=1`, `heartbeatMs=800`.
   Chẩn đoán transportVersion phải là 20, pongCredit=true.
5. Thử cùng một bài với máy tính gần não chính khoảng 0,5–1 m và nhìn thoáng.
   Giữ vị trí của hai hub. Tắt các thiết bị Bluetooth không cần thiết.
6. Chạy lại bài ở vị trí vận hành thông thường, giữ các điều kiện khác giống
   lượt trước. Ghi lại bài, vị trí và Export JSON cho mỗi lượt.

Chỉ thay đổi một điều kiện mỗi lượt để đối chiếu. Nếu gần chạy ổn mà xa lỗi,
đó là bằng chứng để kiểm tra tín hiệu. Nếu gần vẫn lỗi, thử cùng robot bằng
máy tính khác đang có sẵn để phân biệt bộ Bluetooth của máy vận hành.

Nếu phát sinh lỗi, gửi dòng WARNING SPIKE_FAULT có `radio`, `pong_rtt_ms`,
`max_pong_rtt_ms`, `last_write` và mã master. Log này chưa tự kết luận
nguyên nhân là sóng, driver, firmware hay xử lý trên hub.

## Xuất lại master

```powershell
.venv\Scripts\python.exe tools/prepare_vinfinity_wireless.py "C:\Users\laoxo\Downloads\Vinfinity_B4_Hub1_Master_Web_COMPACT_PING.py" "C:\Users\laoxo\Downloads\Vinfinity_B4_Hub1_Master_Web_WIRELESS_1.py"
```

Các bước chuyển động và vòng phát radio được sao chép từ COMPACT_PING.
Đổi lại file master trước sẽ tự trở về nhịp heartbeat cũ trên web 2.5.11.

Kiểm tra mô phỏng và MPY chỉ xác nhận logic cùng khả năng biên dịch.
Cần thử hai hub thật để xác nhận độ ổn định.
