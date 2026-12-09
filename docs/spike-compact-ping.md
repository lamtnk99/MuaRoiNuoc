# Thử bản PING một gói

Ảnh lỗi ghi 2 byte ở vị trí 38/39 cho thấy lần ghi cuối của một dòng PING
JSON chưa hoàn tất. Bản này giảm mỗi PING từ ba lần ghi xuống một lần ghi
20 byte GATT, gồm byte lệnh stdin và dòng `@Pssssssssqqqqqqqq\n`.
Hai trường là session và sequence dạng hex, tối đa 30 bit. Hub vẫn kiểm tra
đúng phiên và sequence mới trước khi phản hồi PONG hoặc gia hạn kết nối.

Web chỉ bật khi READY cùng phiên có `stdinFlow=1` và `compactPing=1`.
Master cũ tiếp tục nhận PING JSON. RUN, STOP, code chuyển động và radio của
cặp Vinfinity đang dùng được giữ nguyên. Không gửi lại một thao tác ghi
chưa rõ kết quả. Giữ nguyên các ngưỡng dừng khi mất tín hiệu.

## Chuẩn bị

Chạy công cụ với bản master CREDIT_FIX đã được rà soát, không dùng file
mẫu đèn/còi thay cho chương trình biểu diễn.

```powershell
.venv\Scripts\python.exe tools/prepare_vinfinity_compact_ping.py "C:\Users\laoxo\Downloads\CODE B4\WEB_CREDIT_FIX\Vinfinity_B4_Hub1_Master_Web_CREDIT_FIX.py" "C:\Users\laoxo\Downloads\CODE B4\WEB_COMPACT_PING\Vinfinity_B4_Hub1_Master_Web_COMPACT_PING.py"
```

## Người tại chỗ

1. Cập nhật VPS bằng quy trình triển khai đang dùng. API health phải báo 2.5.10.
2. Giữ bản sao file đang nạp để có thể quay lại.
3. Nạp file `Vinfinity_B4_Hub1_Master_Web_COMPACT_PING.py` vào não chính.
   Giữ file đang chạy trên não phụ. Ngắt Pybricks Code sau khi lưu chương trình.
4. Mở lại trang điều khiển, tải mới bằng Ctrl+Shift+R, kết nối và nhận READY.
5. Export JSON phải thấy `masterBuild=vinfinity-b4-web-compact-ping` trong READY,
   `compactPing=1`, và `transportVersion=19` ở phần chẩn đoán web.
   Kết nối ban đầu có thể ghi `compactPing=false` trước khi nhận READY.
6. Chờ sẵn sàng 5 phút, sau đó chạy lần lượt Tễu, Đánh cá và Chọi trâu.
   Ghi bài đang chạy, thời điểm, bước động tác và mã lỗi nếu xảy ra.
7. Kiểm tra dừng bằng nút hub và dừng trên web trong buổi thử có giám sát.

Khi lỗi, gửi dòng WARNING SPIKE_FAULT hoặc Export JSON. `last_write` giữ
thời gian chờ, byte hub đã xác nhận, byte đang chờ và trạng thái hiển thị tab.
Nếu `outcome=timeout` và `read=expectedCredit`, hub đã xác nhận đọc nhưng
thao tác GATT phía máy tính vẫn chưa hoàn tất.

Đây là bản giảm số thao tác truyền và tăng khả năng chẩn đoán. Kiểm thử
mô phỏng và biên dịch MPY không xác nhận robot sẽ chạy hết bài ngoài thực tế.
Chạy lại cặp file trước đó sẽ tự trở về PING JSON, nên web mới tương thích
với phương án quay lại master cũ.
