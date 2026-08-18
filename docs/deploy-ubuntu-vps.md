# Triển khai Hồn Rối Nhân Hòa lên Ubuntu VPS

Kiến trúc triển khai:

```text
Chrome laptop trình diễn ── HTTPS ── Nginx ── FastAPI trong Docker
          │                                      │
          └──── Bluetooth/Web Serial ── EV3      └── SQLite + audio tại ./data
```

VPS chỉ phục vụ website, cấu hình và audio. Kết nối Bluetooth vẫn đi trực tiếp từ Chrome trên laptop trình diễn tới EV3. Vì vậy laptop vẫn phải pair EV3 trong Windows và dùng Chrome desktop.

## 1. Chuẩn bị

- VPS Ubuntu 22.04 hoặc 24.04, tối thiểu 1 GB RAM.
- Một tên miền đã có bản ghi `A` trỏ về IPv4 của VPS.
- Repository Git chứa mã nguồn này.
- Mở cổng TCP `22`, `80` và `443` trong firewall của nhà cung cấp VPS.

Đăng nhập VPS:

```bash
ssh root@IP_VPS
```

Nếu dùng UFW, mở SSH trước khi bật firewall:

```bash
ufw allow OpenSSH
ufw allow 'Nginx Full'
ufw enable
```

## 2. Cài Docker, Nginx và Certbot

```bash
apt update
apt install -y git docker.io docker-compose-v2 nginx certbot python3-certbot-nginx curl openssl
systemctl enable --now docker nginx
```

Nếu Ubuntu không tìm thấy `docker-compose-v2`, cài `docker-compose-plugin` thay thế rồi kiểm tra bằng `docker compose version`.

## 3. Clone và cấu hình ứng dụng

```bash
mkdir -p /opt/hon-roi
git clone URL_REPOSITORY /opt/hon-roi
cd /opt/hon-roi
cp .env.example .env
```

Sinh secret phiên và một mật khẩu operator ban đầu:

```bash
SESSION_SECRET="$(openssl rand -hex 32)"
ADMIN_PASSWORD="$(openssl rand -hex 12)"
sed -i "s/THAY_BANG_CHUOI_NGAU_NHIEN_64_KY_TU/$SESSION_SECRET/" .env
sed -i "s/THAY_BANG_MAT_KHAU_OPERATOR_MANH/$ADMIN_PASSWORD/" .env
chmod 600 .env
printf 'Mật khẩu operator ban đầu: %s\n' "$ADMIN_PASSWORD"
```

Lưu mật khẩu vừa in ở nơi an toàn. `EV3_ADMIN_PASSWORD` chỉ seed database trong lần chạy đầu; thay giá trị trong `.env` về sau không tự đổi mật khẩu đã lưu.

Tạo thư mục dữ liệu với đúng quyền của user trong container:

```bash
mkdir -p data
chown -R 10001:10001 data
chmod 750 data
```

Khởi động:

```bash
docker compose up -d --build
docker compose ps
curl http://127.0.0.1:8000/api/health
```

Kết quả health check phải có `"status":"ok"`.

Sau khi đăng nhập operator thành công lần đầu, có thể xóa mật khẩu rõ khỏi `.env` rồi tạo lại container; mật khẩu hash trong SQLite vẫn giữ nguyên:

```bash
sed -i 's/^EV3_ADMIN_PASSWORD=.*/EV3_ADMIN_PASSWORD=/' .env
docker compose up -d
```

## 4. Cấu hình Nginx

Thay `YOUR_DOMAIN` bằng tên miền thật:

```bash
sed 's/YOUR_DOMAIN/ten-mien-cua-ban.vn/g' deploy/nginx/hon-roi.conf \
  > /etc/nginx/sites-available/hon-roi
ln -sfn /etc/nginx/sites-available/hon-roi /etc/nginx/sites-enabled/hon-roi
nginx -t
systemctl reload nginx
```

Kiểm tra `http://ten-mien-cua-ban.vn/api/health` trước khi xin chứng chỉ.

## 5. Bật HTTPS

```bash
certbot --nginx -d ten-mien-cua-ban.vn --redirect
certbot renew --dry-run
```

Sau đó truy cập `https://ten-mien-cua-ban.vn`. HTTPS là bắt buộc để Chrome cho phép Web Serial trên website công khai.

Nginx đã chuyển `X-Forwarded-Proto`, nên cookie operator sẽ tự bật thuộc tính `Secure`. Upload audio được giới hạn ở 50 MB trong ứng dụng và 52 MB tại Nginx.

## 6. Đăng nhập và thử EV3

1. Mở website HTTPS trên laptop Windows đã pair EV3.
2. Bấm **Chế độ trình diễn** và đăng nhập bằng mật khẩu operator.
3. Vào `/admin` để cấu hình opcode/audio.
4. Quay lại trang chính, tải lại trang, bấm **Kết nối EV3** và chọn brick.
5. Có thể dùng **Chạy mô phỏng** trước khi thử EV3 thật.

## 7. Cập nhật phiên bản mới

```bash
cd /opt/hon-roi
bash deploy/update.sh
```

Script chỉ dùng `git pull --ff-only`, build lại container, rồi chờ `/api/health`. Nếu cập nhật lỗi, xem log:

```bash
docker compose logs --tail=200 web
```

## 8. Sao lưu và khôi phục

Toàn bộ SQLite, secret dự phòng và audio nằm trong `/opt/hon-roi/data`.

Sao lưu nhất quán:

```bash
cd /opt/hon-roi
docker compose stop web
tar -czf "hon-roi-backup-$(date +%F-%H%M).tar.gz" data
docker compose start web
```

Khôi phục bằng cách dừng container, giải nén bản sao lưu vào `data`, đặt lại quyền `10001:10001`, rồi chạy `docker compose up -d`.

## 9. Lệnh vận hành

```bash
docker compose ps
docker compose logs -f web
docker compose restart web
docker compose down
docker compose up -d
```

Không chạy `docker compose down -v`, vì tùy chọn `-v` có thể xóa volume dữ liệu nếu cấu hình storage thay đổi về sau.

## Xử lý lỗi nhanh

- `502 Bad Gateway`: kiểm tra `docker compose ps` và log container.
- Website mở được nhưng không có Web Serial: kiểm tra đang dùng HTTPS và Chrome desktop.
- Upload audio báo `413`: kiểm tra `client_max_body_size 52M` trong Nginx.
- Đăng nhập không được sau khi đổi `.env`: mật khẩu trong database không tự đổi; khôi phục database hoặc dùng mật khẩu đã seed ban đầu.
- Service worker vẫn dùng bản cũ: đợi container health xong rồi nhấn `Ctrl+Shift+R` một lần.
