from __future__ import annotations

import hashlib
import json
import os
import secrets
import sqlite3
import threading
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import BinaryIO


GAME_NAMES = (
    "Tễu giáo đầu",
    "Cày cấy",
    "Cáo bắt vịt",
    "Đánh cá",
    "Múa rồng",
    "Tứ linh hội tụ",
    "Chọi trâu",
    "Lê Lợi trả gươm",
)
ALLOWED_AUDIO = {
    "audio/mpeg": ("mp3",),
    "audio/mp3": ("mp3",),
    "audio/wav": ("wav",),
    "audio/x-wav": ("wav",),
    "audio/ogg": ("ogg",),
}
MAX_AUDIO_BYTES = 50 * 1024 * 1024


def utc_now() -> str:
    return datetime.now(UTC).isoformat()


def _default_data_dir() -> Path:
    configured = os.getenv("EV3_DATA_DIR")
    if configured:
        return Path(configured).expanduser().resolve()
    return (Path.home() / ".ev3-control-web").resolve()


@dataclass(frozen=True)
class AudioRecord:
    id: str
    game_id: int
    original_name: str
    stored_name: str
    mime_type: str
    size_bytes: int
    sha256: str
    created_at: str


class AppStorage:
    def __init__(self, data_dir: Path | None = None) -> None:
        self.data_dir = (data_dir or _default_data_dir()).resolve()
        self.audio_dir = self.data_dir / "audio"
        self.db_path = self.data_dir / "ev3-control.sqlite3"
        self.secret_path = self.data_dir / "session-secret"
        self._lock = threading.RLock()
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.audio_dir.mkdir(parents=True, exist_ok=True)
        self._initialize()

    def _connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.db_path, timeout=10)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        return connection

    def _initialize(self) -> None:
        with self._lock, self._connect() as db:
            db.execute(
                """
                CREATE TABLE IF NOT EXISTS games (
                    id INTEGER PRIMARY KEY CHECK(id BETWEEN 1 AND 8),
                    opcode INTEGER NOT NULL CHECK(opcode BETWEEN 1 AND 89),
                    name TEXT NOT NULL,
                    run_label TEXT NOT NULL,
                    enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0, 1)),
                    timeout_ms INTEGER NOT NULL DEFAULT 30000 CHECK(timeout_ms BETWEEN 1000 AND 120000),
                    updated_at TEXT NOT NULL
                )
                """
            )
            self._migrate_locked_opcode_schema(db)
            db.execute(
                """
                CREATE TABLE IF NOT EXISTS audio_assets (
                    id TEXT PRIMARY KEY,
                    game_id INTEGER NOT NULL UNIQUE REFERENCES games(id) ON DELETE CASCADE,
                    original_name TEXT NOT NULL,
                    stored_name TEXT NOT NULL UNIQUE,
                    mime_type TEXT NOT NULL,
                    size_bytes INTEGER NOT NULL,
                    sha256 TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
                """
            )
            db.execute(
                """
                CREATE TABLE IF NOT EXISTS app_secrets (
                    name TEXT PRIMARY KEY,
                    value TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            for game_id, name in enumerate(GAME_NAMES, start=1):
                db.execute(
                    """
                    INSERT OR IGNORE INTO games
                        (id, opcode, name, run_label, enabled, timeout_ms, updated_at)
                    VALUES (?, ?, ?, ?, 1, 30000, ?)
                    """,
                    (game_id, game_id, name, "Chạy tích trò", utc_now()),
                )
            # Retain the existing scene ID and its audio and robot settings.
            db.execute(
                "UPDATE games SET name = ?, updated_at = ? WHERE id = 4 AND name = ?",
                (GAME_NAMES[3], utc_now(), "Đua thuyền"),
            )
            db.execute("PRAGMA optimize")
            db.execute("CREATE TABLE IF NOT EXISTS app_settings (name TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)")
            db.execute("""
                CREATE TABLE IF NOT EXISTS survey_responses (
                    id INTEGER PRIMARY KEY,
                    answers TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
                """)

    def save_survey_response(self, answers: dict[str, str]) -> None:
        with self._lock, self._connect() as db:
            db.execute("INSERT INTO survey_responses (answers, created_at) VALUES (?, ?)",
                       (json.dumps(answers, ensure_ascii=False), utc_now()))

    def survey_responses(self) -> list[dict[str, str]]:
        with self._lock, self._connect() as db:
            rows = db.execute("SELECT answers, created_at FROM survey_responses ORDER BY id DESC").fetchall()
        return [{**json.loads(row["answers"]), "created_at": row["created_at"]} for row in rows]

    def robot_settings(self) -> dict:
        from .robots import default_robot_settings
        with self._lock, self._connect() as db:
            row = db.execute("SELECT value FROM app_settings WHERE name = 'robots'").fetchone()
        return json.loads(row["value"]) if row else default_robot_settings()

    def save_robot_settings(self, settings: dict) -> dict:
        from .robots import RobotSettings
        normalized = RobotSettings.model_validate(settings).model_dump()
        with self._lock, self._connect() as db:
            db.execute("INSERT INTO app_settings(name, value, updated_at) VALUES('robots', ?, ?) "
                       "ON CONFLICT(name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                       (json.dumps(normalized), utc_now()))
        return normalized

    def _migrate_locked_opcode_schema(self, db: sqlite3.Connection) -> None:
        """Remove the v2.1 opcode=id/UNIQUE constraints without losing data."""
        row = db.execute(
            "SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'games'"
        ).fetchone()
        schema = "".join(str(row["sql"] or "").lower().split()) if row else ""
        if "check(opcode=id)" not in schema and "opcodeintegernotnullunique" not in schema:
            return

        db.commit()
        db.execute("PRAGMA foreign_keys = OFF")
        try:
            db.execute("BEGIN IMMEDIATE")
            db.execute("DROP TABLE IF EXISTS games_opcode_migration")
            db.execute(
                """
                CREATE TABLE games_opcode_migration (
                    id INTEGER PRIMARY KEY CHECK(id BETWEEN 1 AND 8),
                    opcode INTEGER NOT NULL CHECK(opcode BETWEEN 1 AND 89),
                    name TEXT NOT NULL,
                    run_label TEXT NOT NULL,
                    enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0, 1)),
                    timeout_ms INTEGER NOT NULL DEFAULT 30000 CHECK(timeout_ms BETWEEN 1000 AND 120000),
                    updated_at TEXT NOT NULL
                )
                """
            )
            db.execute(
                """
                INSERT INTO games_opcode_migration
                    (id, opcode, name, run_label, enabled, timeout_ms, updated_at)
                SELECT id, opcode, name, run_label, enabled, timeout_ms, updated_at FROM games
                """
            )
            db.execute("DROP TABLE games")
            db.execute("ALTER TABLE games_opcode_migration RENAME TO games")
            db.commit()
        except Exception:
            db.rollback()
            raise
        finally:
            db.execute("PRAGMA foreign_keys = ON")

    def session_secret(self) -> bytes:
        env_secret = os.getenv("EV3_SESSION_SECRET")
        if env_secret:
            return env_secret.encode("utf-8")
        with self._lock:
            if self.secret_path.exists():
                return self.secret_path.read_bytes().strip()
            secret = secrets.token_hex(32).encode("ascii")
            self.secret_path.write_bytes(secret)
            return secret

    def get_password_hash(self) -> str | None:
        with self._lock, self._connect() as db:
            row = db.execute("SELECT value FROM app_secrets WHERE name = 'admin_password'").fetchone()
            return str(row["value"]) if row else None

    def set_password_hash(self, value: str) -> None:
        with self._lock, self._connect() as db:
            db.execute(
                """
                INSERT INTO app_secrets(name, value, updated_at) VALUES('admin_password', ?, ?)
                ON CONFLICT(name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
                """,
                (value, utc_now()),
            )

    def runtime_games(self) -> list[dict]:
        with self._lock, self._connect() as db:
            rows = db.execute(
                """
                SELECT g.*, a.id AS audio_id, a.original_name, a.mime_type,
                       a.size_bytes, a.sha256
                FROM games g
                LEFT JOIN audio_assets a ON a.game_id = g.id
                ORDER BY g.id
                """
            ).fetchall()
        return [self._game_payload(row) for row in rows]

    def _game_payload(self, row: sqlite3.Row) -> dict:
        audio = None
        if row["audio_id"]:
            audio = {
                "id": row["audio_id"],
                "name": row["original_name"],
                "mimeType": row["mime_type"],
                "sizeBytes": row["size_bytes"],
                "sha256": row["sha256"],
                "url": f'/media/audio/{row["audio_id"]}?v={str(row["sha256"])[:12]}',
            }
        return {
            "id": row["id"],
            "opcode": row["opcode"],
            "name": row["name"],
            "runLabel": row["run_label"],
            "enabled": bool(row["enabled"]),
            "timeoutMs": row["timeout_ms"],
            "updatedAt": row["updated_at"],
            "audio": audio,
        }

    def update_game(
        self, game_id: int, *, opcode: int, run_label: str, enabled: bool, timeout_ms: int
    ) -> dict:
        label = " ".join(run_label.split()).strip()[:40]
        if not label:
            raise ValueError("Tên nút không được để trống")
        if not 1 <= opcode <= 89:
            raise ValueError("Opcode action phải từ 1 đến 89")
        if not 1000 <= timeout_ms <= 120000:
            raise ValueError("Timeout phải từ 1 đến 120 giây")
        with self._lock, self._connect() as db:
            cursor = db.execute(
                """
                UPDATE games SET opcode = ?, run_label = ?, enabled = ?, timeout_ms = ?, updated_at = ?
                WHERE id = ?
                """,
                (opcode, label, int(enabled), timeout_ms, utc_now(), game_id),
            )
            if cursor.rowcount != 1:
                raise KeyError(game_id)
        return self.get_game(game_id)

    def get_game(self, game_id: int) -> dict:
        games = self.runtime_games()
        try:
            return next(game for game in games if game["id"] == game_id)
        except StopIteration as exc:
            raise KeyError(game_id) from exc

    def _detect_audio(self, declared_mime: str, header: bytes) -> tuple[str, str]:
        mime = declared_mime.lower().split(";", 1)[0].strip()
        if header.startswith(b"RIFF") and header[8:12] == b"WAVE":
            return "audio/wav", "wav"
        if header.startswith(b"OggS"):
            return "audio/ogg", "ogg"
        if header.startswith(b"ID3") or (len(header) >= 2 and header[0] == 0xFF and header[1] & 0xE0 == 0xE0):
            return "audio/mpeg", "mp3"
        if mime in ALLOWED_AUDIO:
            raise ValueError("Nội dung file không khớp định dạng MP3, WAV hoặc OGG")
        raise ValueError("Chỉ chấp nhận file MP3, WAV hoặc OGG")

    def save_audio(self, game_id: int, stream: BinaryIO, original_name: str, mime_type: str) -> dict:
        self.get_game(game_id)
        asset_id = secrets.token_hex(16)
        temporary = self.audio_dir / f".{asset_id}.upload"
        digest = hashlib.sha256()
        total = 0
        header = b""
        try:
            with temporary.open("wb") as target:
                while chunk := stream.read(1024 * 1024):
                    total += len(chunk)
                    if total > MAX_AUDIO_BYTES:
                        raise ValueError("Audio vượt quá giới hạn 50 MB")
                    if len(header) < 16:
                        header = (header + chunk)[:16]
                    digest.update(chunk)
                    target.write(chunk)
            if total == 0:
                raise ValueError("File audio đang rỗng")
            normalized_mime, extension = self._detect_audio(mime_type, header)
            sha256 = digest.hexdigest()
            stored_name = f"{sha256[:20]}-{asset_id[:8]}.{extension}"
            destination = self.audio_dir / stored_name
            os.replace(temporary, destination)

            previous: AudioRecord | None = None
            with self._lock, self._connect() as db:
                row = db.execute("SELECT * FROM audio_assets WHERE game_id = ?", (game_id,)).fetchone()
                if row:
                    previous = AudioRecord(**dict(row))
                    db.execute("DELETE FROM audio_assets WHERE game_id = ?", (game_id,))
                db.execute(
                    """
                    INSERT INTO audio_assets
                        (id, game_id, original_name, stored_name, mime_type, size_bytes, sha256, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        asset_id,
                        game_id,
                        Path(original_name).name[:200] or f"audio.{extension}",
                        stored_name,
                        normalized_mime,
                        total,
                        sha256,
                        utc_now(),
                    ),
                )
            if previous:
                (self.audio_dir / previous.stored_name).unlink(missing_ok=True)
            return self.get_game(game_id)
        finally:
            temporary.unlink(missing_ok=True)

    def delete_audio(self, game_id: int) -> dict:
        with self._lock, self._connect() as db:
            row = db.execute("SELECT stored_name FROM audio_assets WHERE game_id = ?", (game_id,)).fetchone()
            if row:
                db.execute("DELETE FROM audio_assets WHERE game_id = ?", (game_id,))
        if row:
            (self.audio_dir / str(row["stored_name"])).unlink(missing_ok=True)
        return self.get_game(game_id)

    def find_audio(self, asset_id: str) -> tuple[Path, str] | None:
        with self._lock, self._connect() as db:
            row = db.execute(
                "SELECT stored_name, mime_type FROM audio_assets WHERE id = ?", (asset_id,)
            ).fetchone()
        if not row:
            return None
        path = (self.audio_dir / str(row["stored_name"])).resolve()
        if path.parent != self.audio_dir or not path.is_file():
            return None
        return path, str(row["mime_type"])
