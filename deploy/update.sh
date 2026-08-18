#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

git pull --ff-only
docker compose up -d --build --remove-orphans

for attempt in {1..30}; do
  if curl --fail --silent http://127.0.0.1:8000/api/health >/dev/null; then
    docker compose ps
    echo "Cập nhật thành công."
    exit 0
  fi
  sleep 2
done

docker compose logs --tail=100 web
echo "Ứng dụng chưa vượt qua health check." >&2
exit 1
