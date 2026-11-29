# SPIKE Prime: web điều khiển một não chính và nhiều não phụ

Trang trình diễn: `/` trên máy chủ local. Cấu hình và thử robot: `/admin/robots`, gồm hai tab SPIKE/EV3. Link `/spike` cũ tự chuyển sang tab SPIKE trong admin. Launcher ưu tiên cổng 8000; nếu cổng này đang được dự án khác sử dụng, chọn cổng trống từ 8001–8020 và mở đúng URL đó. Khi triển khai VPS, dùng các đường dẫn này trên tên miền HTTPS hiện tại.

## 1. Khởi động web

1. Nhấp đúp `start_spike_windows.bat` trong thư mục dự án, giữ cửa sổ máy chủ mở. Launcher mở trang trình diễn trong Chrome; mặc định dùng SPIKE.
2. Nếu cần mở bằng Edge, dùng URL mà launcher in ra, ví dụ `http://127.0.0.1:8000/`. Giữ cùng URL/cổng giữa các buổi để dùng lại cấu hình đã lưu trong trình duyệt.
3. Vào **Chế độ trình diễn**, tạo mật khẩu nếu là lần đầu hoặc đăng nhập bằng mật khẩu hiện có.
4. Trong **Tùy chọn**, chọn **Cấu hình robot** để vào admin. Tab SPIKE mở mặc định; tab EV3 giữ cấu hình và kiểm tra EV3. Nội dung tích trò và âm thanh vẫn ở `/admin`.

Không cần pair SPIKE bằng cổng COM của Windows. Trang SPIKE dùng Web Bluetooth BLE và giao thức Pybricks; phần EV3 cũ vẫn dùng Web Serial.

Nếu chỉ cập nhật giao diện/JavaScript, giữ máy chủ đang chạy và tải lại trang bằng Ctrl+F5. Chỉ chạy lại `start_spike_windows.bat` khi máy chủ đã dừng hoặc có cập nhật Python của máy chủ: dừng bằng Ctrl+C trong đúng cửa sổ dự án trước. Bản mới có hai nút Kết nối Bluetooth và Chạy master / Nhận READY; nhật ký BLE báo `transportVersion: 11`. Không cần xóa mật khẩu hoặc cấu hình để cập nhật giao diện, và không cần tắt máy chủ của dự án khác khi cổng 8000 bận.

## Cấu hình một lần, vận hành trên web chính

1. Vào `/admin/robots`, để robot mặc định là **SPIKE Prime**.
2. Với hai hub hiện tại: mã đội `2026`, kênh `40`, ID phụ bắt buộc `1`. Đánh dấu D cho não 0 nếu motor đang ở D; đánh dấu B cho não 1 nếu motor đang ở B. Chỉ để cổng trống khi thử đèn/còi.
3. Trong **Não tham gia từng tích trò**, chọn ID nhận cảnh của từng trò. Ví dụ Múa rồng chỉ dùng não 1 thì bỏ 0, chọn 1 ở hàng Múa rồng. Não phụ được chọn phải có trong ID bắt buộc. Mỗi trò cần ít nhất một não.
4. Trong khu **Thiết lập chạy chính**, bấm **Lưu cấu hình chạy chính** ngay dưới bảng vừa sửa (các nút lưu áp dụng toàn bộ cấu hình robot). Cấu hình lưu trên máy chủ, dùng chung giữa các trình duyệt và web trình diễn. Không sửa âm thanh, opcode hay SCENES khi lưu cấu hình robot.
5. Nếu cần thay chương trình hub, chọn ID trong phần tải .py; cổng motor được lấy từ bảng cấu hình từng não. Chép các SCENES riêng sang file mới trước khi nạp. Chỉ đổi danh sách não của trò hoặc robot mặc định không cần nạp lại hub.
6. Chuyển xuống khu **Chạy thử** trong admin: kết nối, nhận READY rồi thử đèn/còi, motor hoặc cảnh trong các card riêng. Nút thử cảnh chỉ gửi lệnh robot, không phát audio. Ngắt kết nối robot trong admin trước khi chuyển sang trang trình diễn.
7. Về `/`, tải lại trang. Trong chế độ trình diễn, chọn **SPIKE Prime**, kết nối não chính rồi bấm **Chạy master / Nhận READY**.
8. Mở tích trò: dòng **Não tham gia** hiển thị danh sách đã lưu. Bấm chạy để gửi cảnh và phát audio khi nhận ACK. Chỉ báo hoàn thành khi cả robot và audio đã xong. Dừng khẩn ngắt cả hai.
9. Để dùng EV3, ngắt kết nối trước rồi đổi lựa chọn sang EV3. Khi đang kết nối hoặc chạy cảnh, lựa chọn robot bị khóa. Web không điều khiển EV3 và SPIKE cùng lúc.

Đổi trang làm mất kết nối Bluetooth của trang hiện tại. Mở admin để chuẩn bị trước buổi diễn, sau đó kết nối trên web chính. Các tab robot cũng yêu cầu ngắt kết nối trước khi chuyển. Cấu hình đang lưu hoặc đang kết nối được khóa để tránh thay đổi mạng giữa phiên. Khi chưa lưu, admin giữ bản nháp trên trình duyệt và khôi phục khi tải lại cùng URL/cổng, kể cả danh sách não từng trò, ID phụ và cổng motor. Bản nháp chưa áp dụng cho web trình diễn; bấm **Lưu cấu hình chạy chính** và chờ **Đã lưu**. Nếu lưu thất bại, bản nháp vẫn giữ. Nút **Tải lại cấu hình đã lưu** cho phép bỏ bản nháp sau khi xác nhận. Các thông số chạy thử không ghi vào cấu hình chạy chính. Nếu trình duyệt không cho lưu bản nháp, trang báo rõ và nhắc trước khi rời trang.

Bản tích hợp v2.5.0 thay đổi Python máy chủ: **cần khởi động lại máy chủ một lần**, rồi Ctrl+F5 trình duyệt. Các bản sửa web tĩnh sau đó không cần khởi động lại máy chủ. Không cần đặt lại mật khẩu hoặc upload lại âm thanh. Nếu firmware trên hai hub đã có bản sửa tắt còi thì không cần nạp lại chỉ để dùng giao diện tích hợp.

## 2. Thử mô phỏng trước

1. Để **ID các não phụ bắt buộc** trống để thử một não; nhập `1,2` để thử một não chính và hai não phụ.
2. Bấm **Mô phỏng**, rồi **2 · Chạy master / Nhận READY**, đợi **Sẵn sàng · MÔ PHỎNG**.
3. Thử **Đèn**, **Beep**, **Chạy thử cùng cổng**, rồi chạy một tích trò.
4. Chọn **Không trả hoàn thành** rồi chạy thử: cảnh giữ trạng thái chạy và báo quá hạn khi hết thời hạn. Có thể dừng khẩn ngay.
5. Chọn **Mất heartbeat** khi đang chạy: web khóa lệnh và báo lỗi.
6. Chọn **Não phụ từ chối cảnh**: lệnh bị từ chối, không báo hoàn thành.
7. Thử **Dừng khẩn cấp** và **Mô phỏng mất kết nối**. Bấm **Ngắt kết nối** trước khi kết nối lại.

Mô phỏng không làm motor thật chuyển động và không kiểm chứng Bluetooth thật. Bỏ các ô gây lỗi trước khi bắt đầu lượt thử bình thường.

## 3. Chuẩn bị một SPIKE Prime thật

1. Mở [Pybricks Code](https://code.pybricks.com/) trên Chrome/Edge và cài **Pybricks 4.0 stable** cho hub. Bộ chương trình này dùng `pybricks.messaging.BLERadio` của 4.0; không dùng nguyên file trên firmware 3.x.
2. Trên trang SPIKE của dự án, giữ mã đội `2026`, kênh `40`, để danh sách não phụ trống.
3. Trong phần tải chương trình, chọn **0 · Não chính**. Để tất cả cổng motor trống để thử đèn/beep.
4. Bấm **Tải chương trình .py**: nhận `spike_master_0.py`.
5. Import file này vào Pybricks Code. Kết nối đúng hub và chạy một lần để lưu chương trình. File đã chứa toàn bộ bộ điều phối; không phải tải thêm module Python.
6. Ngắt kết nối Pybricks Code để giải phóng Bluetooth. Não chính có thể đang dừng chương trình; giữ đúng slot đã nạp master trên hub.
7. Trên web dự án bấm **1 · Kết nối Bluetooth**, chọn đúng hub chính. Web giữ kết nối, chưa gửi HELLO/PING hoặc lệnh test.
8. Bấm **2 · Chạy master / Nhận READY**. Nếu chương trình đang dừng, web yêu cầu hub chạy slot đang chọn; nếu đã chạy, web gửi HELLO để kiểm tra. Đợi **Sẵn sàng** rồi mới thử **Đèn**, **Beep**. Chỉ coi thử lệnh thành công khi hub thực sự phản ứng và web báo hoàn thành.

Web chạy chương trình đã lưu ở slot đang chọn, không nạp file .py hay cài firmware. Nếu không chạy được bằng web, bấm nút hub để chạy master rồi bấm **Chạy master / Nhận READY** lại; không cần ngắt Bluetooth khi kết nối vẫn còn. Màn hình master hiển thị `0`. Kết nối Bluetooth và READY là hai trạng thái riêng; đèn/còi/motor chỉ được mở sau READY và master có bản sửa watchdog. Dòng **Master: đã sửa watchdog và tắt còi** xác nhận master đã cập nhật; READY có hostInputLease=1, stdinFlow=1, speakerStop=1, perHubMotor=1 và masterBuild=spike-master-input-lease-1-speaker-stop-1-per-hub-motor-1. Bản sửa tắt còi cần nạp lại trên cả master và satellite. Nút Thử beep phát hai tiếng 250 ms, cách nhau 200 ms, rồi im; STOP và mất tín hiệu cũng phải ngắt tiếng đang phát.

## 4. Thử motor

1. Tháo motor khỏi cơ cấu hoặc đặt cơ cấu ở vị trí có thể quay thử an toàn.
2. Ngắt kết nối web. Cắm motor vào cổng A của hub.
3. Tải lại chương trình não 0 với **cổng motor A được đánh dấu**, import và chạy lại trên Pybricks Code.
4. Ngắt Pybricks Code, kết nối Bluetooth từ web, rồi bấm **Chạy master / Nhận READY**.
5. Kiểm tra thẻ **0 · Não chính** báo `Motor: A`.
6. Chọn cổng A, tốc độ `120 °/s`, góc `45°`, rồi bấm **Chạy thử cùng cổng**.
7. Thử góc `-45°` để quay ngược. Đây là góc tương đối tính từ vị trí hiện tại, không phải góc tuyệt đối.
8. Thử dừng khẩn khi đang quay. Web phải nhận xác nhận dừng; quan sát motor thật đã dừng.

Chỉ chọn cổng motor khi tải chương trình, không chọn cổng cảm biến. Motor khai báo nhưng không cắm được xem là không sẵn sàng. Bộ thử giới hạn tốc độ 30–600 °/s, góc khác 0 trong khoảng ±720°, thời hạn tối đa 600 giây với web và file hub đã cập nhật. Các mức này vẫn cần điều chỉnh phù hợp cơ cấu; không tự xác định giới hạn hành trình cho bạn.

### Chạy chung não chính D và não phụ B

1. Trong cấu hình robot, đặt ID phụ bắt buộc là `1`, cổng não 0 là **D**, cổng não 1 là **B**, rồi lưu.
2. Tải và nạp file mới cho **0 · Não chính** với D và **1 · Não phụ** với B. Giữ SCENES riêng nếu đã lập trình. Tính năng này cần master mới có `perHubMotor=1`; satellite cũ dùng được nếu đã khai báo B và có bản sửa tắt còi.
3. Ngắt Pybricks Code. Chạy satellite bằng nút hub, kết nối web tới master và bấm **Chạy master / Nhận READY**.
4. Đánh dấu cả **0 · Não chính** và **1 · Não phụ** ở phần trạng thái. Kiểm tra motor D/B hiển thị đúng trên thẻ từng não.
5. Trong **Thử motor riêng từng não**, đặt hàng não 0 cổng **D**, hàng não 1 cổng **B**. Mỗi hàng có tốc độ/góc riêng; có thể bắt đầu với `120 °/s`, `45°` cho cả hai.
6. Bấm **Chạy đồng thời các motor đã chọn**. Master gửi thông số riêng, chờ tất cả não chuẩn bị xong rồi phát một lệnh bắt đầu chung. Web chỉ báo hoàn thành khi cả hai motor đã xong; **Dừng khẩn cấp** dừng cả nhóm.

Có thể chọn nhiều não hơn và đặt các góc khác nhau, kể cả góc âm để quay ngược. Các hàng thử chỉ áp dụng cho lượt thử này; không thay SCENES của các tích trò. Nút **Chạy thử cùng cổng** phía trên vẫn gửi chung một bộ thông số tới các não được chọn. Nếu master cũ chưa có `perHubMotor=1`, nút thử riêng bị khóa và trang nhắc nạp master mới. Lệnh bắt đầu qua radio có độ trễ giữa các hub; cần thử trên motor thật để đo độ lệch.

## 5. Thêm não phụ

Nếu dùng **hai hub**, nhập ID bắt buộc là `1`, nạp master 0 và satellite 1 cùng mã đội `2026`, kênh `40`. Chạy satellite bằng nút hub, màn hình phải hiển thị `1`. Sau READY, thẻ não 1 phải trực tuyến và được đánh dấu. Dòng **Thử đèn / beep / motor sẽ gửi đến não** hiển thị các ID thực sự nhận lệnh. Não phụ trực tuyến nhưng không được đánh dấu sẽ không nhận lệnh thử/cảnh. Để kiểm tra riêng não phụ, bỏ dấu não 0, chọn não 1 rồi thử Đèn → Beep.

Ví dụ 3 hub:

| Hub | ID | Kênh phát | Kênh nghe |
| --- | --- | --- | --- |
| Não chính | 0 | 40 | 41–48 |
| Não phụ 1 | 1 | 41 | 40 |
| Não phụ 2 | 2 | 42 | 40 |

1. Nhập **ID các não phụ bắt buộc** là `1,2`. Mã đội và kênh giữ giống nhau trên cả ba file.
2. Tải file cho ID 0, 1, 2; khai báo đúng các cổng motor riêng của từng hub. Không gán một ID cho hai hub.
3. Import/nạp từng file vào đúng hub. Có thể đổi tên Bluetooth của hub trong Pybricks để dễ chọn não chính.
4. Ngắt Pybricks Code khỏi mọi hub. Chạy chương trình trên các não phụ bằng nút, kiểm tra màn hình hiển thị đúng ID. Não chính có thể đang dừng.
5. Web chỉ kết nối Bluetooth tới não chính, rồi bấm **Chạy master / Nhận READY**. Não phụ trao đổi broadcast, không cần pair từng hub với web.
6. Đợi READY và web thấy đủ não 1 và 2. Mặc định web chọn não chính + các não phụ bắt buộc.
7. Thử đèn/beep trên cả ba. Bỏ/chọn checkbox để chỉ thử một nhóm não.
8. Thử motor trên não phụ: chỉ chọn checkbox não phụ cần thử, chọn đúng cổng motor.

Mã đội 1–65535 giúp lọc nhầm các đội/hệ thống ở gần; **đây không phải cơ chế mã hóa hay xác thực**. Kênh điều phối từ 0–247 để chừa 8 kênh phản hồi; hai hệ thống ở gần nên chọn mã đội và dải kênh khác nhau. Thay mã đội/kênh phải nạp lại file trên tất cả hub.

## 6. Lập trình chuyển động của từng tích trò

Tìm bảng `SCENES` trong file .py vừa tải. File mặc định chứa 8 cảnh thử đèn/beep, chưa phải động tác của sân khấu rối thật.

Ví dụ não phụ 1 phụ trách rối rồng, motor A:

```python
SCENES = {
    5: [
        ("light", "GREEN", 100),
        ("motor", "A", 120, 45),
        ("wait", 300),
        ("motor", "A", 120, -45),
        ("beep", 800, 200),
    ],
}
```

Trên não phụ 2, cùng mã cảnh `5` có thể là những bước khác cho cảnh trí. Não chính chỉ cần có cảnh `5` nếu được chọn tham gia thực hiện; nếu chỉ đóng vai trò điều phối, bỏ checkbox **0 · Não chính** khi chạy cảnh đó.

Các bước được chạy tuần tự trên một hub; nhiều hub có thể chạy đồng thời:

| Bước | Tham số | Ý nghĩa |
| --- | --- | --- |
| `("light", "GREEN", 300)` | Màu, thời gian ms | Đổi đèn rồi chờ 300 ms |
| `("beep", 800, 200)` | Tần số Hz, thời gian ms | Kêu 800 Hz trong 200 ms |
| `("wait", 200)` | Thời gian ms | Chờ 200 ms |
| `("motor", "A", 120, 45)` | Cổng, tốc độ °/s, góc tương đối ° | Quay motor rồi chờ thực sự hoàn thành |

Màu hỗ trợ: GREEN, BLUE, YELLOW, RED, WHITE, NONE. Các motor phải có trong `MOTOR_PORTS`, do lựa chọn cổng khi tải file tạo ra.

Để thêm cảnh mã 9–89: thêm khóa tương ứng vào SCENES của những hub tham gia, rồi đặt opcode của tích trò trong admin thành mã đó. Web giữ 8 tích trò hiện có; mỗi trò gọi một mã cảnh và danh sách não lưu trong admin robot. Thiếu cảnh trên bất kỳ hub được chọn sẽ từ chối chuẩn bị, không chạy các hub khác.

Không chèn `wait()` dài, vòng lặp chặn, hay `run_angle(..., wait=True)` vào vòng nhận lệnh. Bộ chạy hiện tại dùng motor không chặn và kiểm tra `motor.done()` để việc nhận STOP và watchdog vẫn hoạt động. Nếu mở rộng sang điều khiển nhiều motor song song/cảm biến, phải duy trì nguyên tắc này.

## 7. Âm thanh và cách web báo hoàn thành

- Vào **Cấu hình tích trò & âm thanh** (`/admin`) để upload audio, chỉnh opcode và thời hạn cảnh. Tải lại trang trình diễn sau khi lưu.
- Web chuẩn bị audio trước, não chính yêu cầu các hub chuẩn bị, rồi phát lệnh bắt đầu sau khi tất cả đã xác nhận.
- Audio bắt đầu khi web nhận ACK của não chính. Cảnh chỉ hoàn thành khi các hub báo DONE và audio đã hết.
- Không có/lỗi tải audio: web thông báo và robot vẫn có thể chạy.
- Dừng, lỗi hoặc mất kết nối: audio bị dừng; lệnh mới bị khóa theo trạng thái điều phối.

Broadcast không bảo đảm mọi hub bắt đầu cùng một mili giây. ACK xác nhận các hub đã chuẩn bị và não chính đã phát bước bắt đầu; không khẳng định motor ở mọi hub đã chuyển động đúng lúc audio phát. Đo độ lệch thực tế trước khi biên đạo theo nhạc.

## 8. Dừng, mất tín hiệu và xử lý lỗi

- **Dừng khẩn cấp** hủy lệnh chưa gửi, dừng motor cục bộ trên não chính và phát STOP lặp lại tới tất cả não đã biết/bắt buộc. Web chỉ báo đã dừng khi nhận xác nhận đầy đủ.
- Mất tín hiệu từ web: não chính yêu cầu dừng sau khoảng 1,8 giây không có lệnh hợp lệ hoặc tiến độ nhận dữ liệu. Khi một lệnh đang được chia gói, master cho tối đa 5 giây để nhận đủ dòng, và không cho các dòng chưa hoàn chỉnh trì hoãn quá 6,8 giây kể từ lệnh hợp lệ cuối. Dữ liệu ngừng đến giữa dòng vẫn kích hoạt dừng sau khoảng 1,8 giây. Não phụ tự dừng sau khoảng 1,4 giây không có tick điều phối mới. Đây là thời hạn phần mềm; phải đo thời gian dừng cơ khí thực tế.
- Dữ liệu cached của `observe()` không gia hạn watchdog: gói phải có tick mới. Lệnh có session và sequence; nhận lại lệnh cũ không chạy motor lần nữa.
- Nút giữa hub giữ chức năng dừng chương trình Pybricks mặc định. Dừng hub chính làm các hub phụ dừng theo watchdog; dừng một hub phụ đang tham gia làm não chính phát hiện mất phản hồi và dừng phần còn lại.
- Một hub vừa reboot không nhận ngay lệnh GO cũ; cần ngắt/kết nối lại để tất cả gia nhập phiên mới và READY lại.
- Khi lỗi mà Bluetooth còn kết nối, xử lý hub/motor rồi bấm **Chạy master / Nhận READY** để tạo phiên mới. Nếu đã mất Bluetooth, chọn **Ngắt kết nối** rồi kết nối lại trước. Web không tự chạy lại cảnh.

| Dấu hiệu/mã lỗi | Kiểm tra |
| --- | --- |
| Không có thiết bị trong hộp chọn | Hub đã cài Pybricks, Bluetooth đang bật, ứng dụng khác đã ngắt |
| Đã kết nối Bluetooth, `running:false` | Đây là trạng thái chờ, chưa gửi lệnh test. Bấm **Chạy master / Nhận READY** để chạy slot đã nạp; nếu slot trống/sai file, nạp lại master bằng Pybricks Code rồi ngắt Pybricks Code |
| Không READY | Đã bấm bước 2, chương trình não chính đang chạy, đúng mã đội/kênh, đủ ID bắt buộc |
| Hub đang chạy master cũ | READY thiếu hostInputLease=1 hoặc stdinFlow=1; web khóa nút test ngay. Ngắt web, import đúng file master mới vào đúng hub chính và chạy để lưu ở slot đang chọn (xem HUB_STATUS.selectedSlot), ngắt Pybricks Code rồi kết nối lại web. Tải file mới về máy chưa cập nhật chương trình đã lưu trong hub. Nếu có SCENES riêng, chép sang file mới trước khi nạp |
| `GATT Error Unknown` lúc HELLO | Xem console Pybricks trước: master có thể gặp lỗi khi nhận gói và dừng. Nếu có lỗi decode, nạp master đã sửa theo dòng bên dưới. Tải lại web; bản transportVersion 11 tách kết nối Bluetooth khỏi chạy master/HELLO, chia gói stdin tối đa 20 byte. Ngắt Pybricks Code trước khi kết nối web; xem START_PROGRAM, HUB_STATUS, BLE và GATT_WRITE để biết chương trình/slot/khả năng ghi |
| READY rồi lỗi ghi PING | Ngắt kết nối Bluetooth trong Pybricks Code trước khi kết nối web. Nạp master mới, giữ SCENES/cổng motor đã chỉnh, rồi tải lại web. Master mới gửi stdout từng đoạn 32 byte, gộp các STATUS lặp và xác nhận đã đọc từng gói stdin. Sau READY, nhật ký STDIN_FLOW và chẩn đoán stdinFlow=true xác nhận chế độ chống nghẽn đang hoạt động |
| HELLO/READY được nhưng thử đèn/motor báo mất tín hiệu web | Một lệnh RUN chia nhiều gói có thể mất hơn 1,8 giây, chặn PING phía sau. Nạp lại master mới và Ctrl+F5 web. Bản transportVersion 11 tính xác nhận INPUT mới là phản hồi; master tính tiến độ nhận dòng vào watchdog có giới hạn. READY có hostInputLease=1 xác nhận đã nạp master sửa lỗi này. Giữ đúng cổng motor và SCENES khi thay file; satellite không cần nạp lại cho lỗi này |
| `OverflowError: long int not supported in this build` | Tải/nạp lại file master và satellite đã sửa giới hạn số nguyên. Tải lại trang web để cập nhật mã phiên; nếu đã sửa SCENES, sao chép các cảnh sang file mới trước khi nạp |
| `AttributeError: 'bytearray'/'bytes' object has no attribute 'decode'` | Tải/nạp lại master đã sửa cách đọc lệnh stdin (`str(line, "utf-8")`). Pybricks không có phương thức decode trên cả hai kiểu dữ liệu này. Satellite không chạy nhánh đọc stdin nên không bị lỗi này; nếu đã sửa SCENES hoặc cổng motor, giữ các thiết lập đó khi thay master |
| Còi kêu mãi hoặc STOP không tắt được | Nạp bản sửa tắt còi vào **cả master và satellite**. Code cũ dùng volume(0), chỉ đổi âm lượng cho tiếng tiếp theo trên firmware 4.0.1; bản mới dùng beep(500, 0) ở âm lượng 0 để kết thúc tiếng đang phát. Nếu còi đang kêu, bấm nút giữa hub để dừng chương trình trước khi nạp |
| Não phụ trực tuyến nhưng không phản ứng | Kiểm tra checkbox não phụ và dòng ID nhận lệnh. Với hai hub, nhập ID bắt buộc 1 trước khi kết nối; kiểm tra riêng bằng cách chỉ chọn não 1. Các file phải cùng mã đội/kênh và đúng ID |
| Não phụ offline | Đúng ID duy nhất, cùng mã đội/kênh, chương trình đang chạy, không giữ kết nối máy tính |
| Mã 1 | Opcode chưa có trong SCENES |
| Mã 2 | Motor chưa khai báo, sai cổng, motor chưa cắm |
| Mã 3 | Chạy/chuẩn bị quá hạn |
| Mã 4 | Mất tick điều phối mới |
| Mã 7 | Tham số hoặc bước cảnh không hợp lệ |
| Mã 8 | Motor kẹt/lỗi trong bước chạy |
| Chưa xác nhận dừng đủ não | Quan sát/dừng trực tiếp hub; web không thể xác nhận motor qua kết nối đã mất |

Mở **Nhật ký gửi/nhận** và tải JSON để chẩn đoán.

Gói GATT tối đa trong capabilities không phải dung lượng còn trống của stdin. SPIKE Prime có bộ đệm stdin 64 byte; web giới hạn mỗi gói ở 20 byte (19 byte dữ liệu và 1 byte mã lệnh), giãn nhịp tối thiểu 20 ms và gửi tuần tự. Master mới báo stdinFlow=1 trong READY: web chờ xác nhận hub đã đọc gói hiện tại trước khi gửi tiếp, kể cả PING. Phản hồi INPUT xác nhận nhận dữ liệu; ACK/DONE vẫn xác nhận chuẩn bị/hoàn thành hành động. Web không tự gửi lại lệnh khi ghi lỗi hoặc mất xác nhận đọc vì chưa thể xác định hub đã nhận phần nào.

Thời gian chờ ACK chuẩn bị được tính sau khi gửi xong RUN, tách khỏi thời gian truyền Bluetooth. Web không coi INPUT là ACK hoặc DONE. INPUT trùng, đi lùi hoặc khác session không gia hạn watchdog. Lỗi toàn hệ thống trên master có fatal=true để web khóa lệnh ngay, kể cả khi số thứ tự lỗi thuộc lệnh trước; những lỗi tiếp theo không ghi đè nguyên nhân đầu tiên.

Pybricks trên SPIKE không hỗ trợ long int. Mã phiên và số thứ tự lệnh của bộ điều phối được giới hạn trong khoảng 1–1073741823 ở cả web và hub. Khi kiểm tra file, `python tools/build_spike_starter.py --check` kiểm tra thêm bảng hằng trong MPY; biên dịch thành công chưa đủ chứng minh file nạp được lên firmware.

## 9. Kiểm tra trước buổi thi

1. Thử một não với đèn/beep, rồi motor; tăng lần lượt lên đúng số hub sử dụng.
2. Thử ở đúng khoảng cách, vị trí hub, vật cản và khu vực sân khấu. Não chính vừa kết nối web vừa broadcast có thể giao tiếp chậm hơn; không suy ra độ ổn định từ mô phỏng.
3. Thử mất Bluetooth, đóng trang, dừng chương trình não chính, tắt/dừng một não phụ, rút motor và thao tác dừng khẩn giữa cảnh.
4. Kiểm tra hành trình cơ khí, pin, thời hạn mỗi cảnh và độ lệch audio/chuyển động.
5. Giữ máy chủ local hoạt động, đăng nhập, mở `/` và tải audio trước. Chạy một lượt khi ngắt Internet. Máy chủ local vẫn phục vụ trang mà không cần Internet.

Nếu máy chủ cũng dừng, Service Worker có thể dùng trang/config/audio đã cache sau khi đã chuẩn bị trước; tải file Python và admin cần máy chủ. Không coi cache là thay thế cho một lượt thử offline thực tế.

## Tài liệu kỹ thuật

- [Pybricks BLE profile: stdin, stdout, capabilities](https://github.com/pybricks/technical-info/blob/master/pybricks-ble-profile.md)
- [Pybricks 4.0 BLERadio](https://docs.pybricks.com/en/v4.0.0/messaging/)
- [Đọc stdin không chặn](https://docs.pybricks.com/en/v4.0.0/tools/#pybricks.tools.read_input_byte)
- [Cấu hình firmware Pybricks: tắt long int](https://github.com/pybricks/pybricks-micropython/blob/v4.0.0/bricks/_common/mpconfigport.h)
- [Lưu ý giao tiếp chậm khi hub kết nối máy tính](https://pybricks.com/projects/tutorials/wireless/hub-to-hub/broadcast/#known-issue-slow-communication-while-connected-to-computer)

- [Mã nguồn Speaker của Pybricks 4.0.1: âm lượng và kết thúc beep](https://github.com/pybricks/pybricks-micropython/blob/v4.0.1/pybricks/common/pb_type_speaker.c)
