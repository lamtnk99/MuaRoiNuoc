from __future__ import annotations

import json
import os
import sqlite3
import tempfile
from pathlib import Path

import pytest


TEST_DATA_DIR = Path(tempfile.mkdtemp(prefix="ev3-control-tests-"))
os.environ["EV3_DATA_DIR"] = str(TEST_DATA_DIR)
os.environ["EV3_SESSION_SECRET"] = "test-session-secret-with-enough-entropy"

from fastapi.testclient import TestClient  # noqa: E402

from ev3_control_web.app import app  # noqa: E402


@pytest.fixture(scope="session")
def authenticated_client() -> tuple[TestClient, str]:
    client = TestClient(app)
    response = client.post("/api/auth/setup", json={"password": "mat-khau-test"})
    assert response.status_code == 200
    return client, response.json()["csrfToken"]


def test_index_serves_heritage_experience() -> None:
    response = TestClient(app).get("/")
    assert response.status_code == 200
    assert "Hồn Rối Nhân Hòa" in response.text
    assert 'id="actGrid"' in response.text
    assert "/static/js/heritage-main.js" in response.text
    assert "data:image/" not in response.text


def test_health_and_default_protocol_schema() -> None:
    client = TestClient(app)
    assert client.get("/api/health").json() == {
        "status": "ok",
        "appVersion": "2.5.11",
        "protocolVersion": "1",
    }
    payload = client.get("/api/default-config").json()
    assert payload["schemaVersion"] == 2
    assert payload["opcodes"] == {"hello": 90, "heartbeat": 91, "stopAll": 99}
    assert [button["opcode"] for button in payload["buttons"]] == list(range(1, 9))


def test_runtime_config_has_exactly_eight_games_with_default_opcodes() -> None:
    payload = TestClient(app).get("/api/runtime-config").json()
    assert [game["id"] for game in payload["games"]] == list(range(1, 9))
    assert [game["opcode"] for game in payload["games"]] == list(range(1, 9))
    assert payload["games"][3]["name"] == "Đánh cá"
    assert "buttons" not in payload


def test_admin_redirects_and_api_rejects_anonymous_user() -> None:
    client = TestClient(app)
    response = client.get("/admin", follow_redirects=False)
    assert response.status_code == 303
    assert response.headers["location"] == "/?login=1&next=/admin"
    assert client.get("/api/admin/games").status_code == 401


def test_spike_fault_requires_operator_csrf_and_logs_one_structured_record(authenticated_client, caplog):
    client, csrf = authenticated_client
    path = "/api/admin/robot-faults"
    fault = {"source": "performance", "phase": "handshaking", "code": "BAD_JSON", "message": "JSON lỗi",
             "session": 74, "sequence": 1, "command": "HELLO", "firmware": "4.0.1", "profile": "1.5.0",
             "master_build": "", "slot": 0, "running": True, "heartbeat_age_ms": 30, "stdout_age_ms": 2,
             "expected": [1], "counters": {"sent": 6, "read": 4}, "wire": "@HR {\npartial", "recent": [],
             "compact_ping": True, "pong_credit": True, "heartbeat_ms": 800,
             "pong_rtt_ms": 73, "max_pong_rtt_ms": 157,
             "radio": [{"id": 1, "rssi": -60, "age_ms": 120}],
             "last_write": {"type": "PING", "offset": 0, "size": 20, "expectedCredit": 19,
                            "elapsedMs": 1800, "outcome": "timeout", "read": 19,
                            "visibility": "visible", "gattConnected": True}}
    assert TestClient(app).post(path, json=fault).status_code == 401
    assert client.post(path, json=fault).status_code == 403
    headers = {"X-CSRF-Token": csrf}
    assert client.post(path, json={**fault, "wire": "x" * 421}, headers=headers).status_code == 422
    assert client.post(path, json={**fault, "last_write": {**fault["last_write"], "read": 65536}}, headers=headers).status_code == 422
    result = client.post(path, json=fault, headers=headers)
    assert result.status_code == 201
    assert len(caplog.records) == 1
    line = caplog.records[0].getMessage()
    prefix = f"SPIKE_FAULT id={result.json()['id']} "
    assert line.startswith(prefix) and "\n" not in line
    assert json.loads(line[len(prefix):]) == fault


def test_spike_page_and_download_require_operator() -> None:
    client = TestClient(app)
    response = client.get("/spike", follow_redirects=False)
    assert response.status_code == 303
    assert response.headers["location"] == "/admin/robots?tab=spike"
    assert client.get("/admin/robots", follow_redirects=False).headers["location"] == "/?login=1&next=/admin/robots"
    assert client.get("/api/spike/program").status_code == 401


def test_spike_download_has_requested_hub_configuration(authenticated_client: tuple[TestClient, str]) -> None:
    client, _ = authenticated_client
    response = client.get("/api/spike/program", params={"hub_id": 2, "team": 1234, "channel": 80, "ports": "AF"})
    assert response.status_code == 200
    assert "spike_satellite_2.py" in response.headers["content-disposition"]
    assert response.headers["cache-control"] == "no-store"
    assert "HUB_ID = 2" in response.text and "TEAM_ID = 1234" in response.text
    assert "RADIO_CHANNEL = 80" in response.text and "MOTOR_PORTS = ('A', 'F')" in response.text
    assert "class Coordinator" in response.text and "class PrimeDriver" in response.text
    compile(response.text, "download.py", "exec")
    for params in ({"ports": "AA"}, {"ports": "AZ"}, {"hub_id": 9}, {"channel": 248}, {"team": 0}):
        assert client.get("/api/spike/program", params=params).status_code == 422


def test_spike_page_has_operator_tools_and_all_assets(authenticated_client: tuple[TestClient, str]) -> None:
    client, _ = authenticated_client
    response = client.get("/admin/robots")
    assert response.status_code == 200
    assert 'id="test-motor"' in response.text and 'id="stop"' in response.text
    assert 'id="prepare-master" disabled' in response.text
    assert 'id="master-version"' in response.text
    assert '/static/js/spike-main.js?v=spike-20' in response.text
    assert "SCENES" in response.text
    assert 'id="tab-spike"' in response.text and 'id="tab-ev3"' in response.text
    assert 'id="game-targets"' in response.text
    for name in ("spike-main.js", "spike-controller.js", "spike-transport.js", "spike-simulator.js"):
        assert client.get(f"/static/js/{name}").status_code == 200


def test_robot_settings_auth_csrf_and_runtime_share_saved_config(authenticated_client):
    client, csrf = authenticated_client
    anonymous = TestClient(app)
    assert anonymous.get("/api/admin/robots").status_code == 401
    original = client.get("/api/admin/robots").json()["robots"]
    import copy
    draft = copy.deepcopy(original)
    draft["spike"]["expected"] = [1]
    draft["spike"]["targets"]["5"] = [1]
    draft["ev3"]["mailboxes"]["command"] = "robot_cmd"
    assert client.put("/api/admin/robots", json=draft).status_code == 403
    try:
        result = client.put("/api/admin/robots", json=draft, headers={"X-CSRF-Token": csrf})
        assert result.status_code == 200
        runtime = client.get("/api/runtime-config").json()
        assert runtime["robots"] == result.json()["robots"]
        assert runtime["robots"]["spike"]["targets"]["5"] == [1]
        assert runtime["mailboxes"]["command"] == "robot_cmd"
        assert len(runtime["games"]) == 8
    finally:
        client.put("/api/admin/robots", json=original, headers={"X-CSRF-Token": csrf})


def test_authenticated_game_update_requires_csrf(authenticated_client: tuple[TestClient, str]) -> None:
    client, csrf = authenticated_client
    payload = {"opcode": 1, "runLabel": "Khởi động Tễu", "enabled": True, "timeoutMs": 45000}
    assert client.put("/api/admin/games/1", json=payload).status_code == 403
    response = client.put("/api/admin/games/1", json=payload, headers={"X-CSRF-Token": csrf})
    assert response.status_code == 200
    game = response.json()["game"]
    assert game["opcode"] == 1
    assert game["runLabel"] == "Khởi động Tễu"
    assert game["timeoutMs"] == 45000


def test_opcode_is_editable_and_can_be_reused(authenticated_client: tuple[TestClient, str]) -> None:
    client, csrf = authenticated_client
    response = client.put(
        "/api/admin/games/2",
        json={"runLabel": "Chạy chung action", "enabled": True, "timeoutMs": 30000, "opcode": 1},
        headers={"X-CSRF-Token": csrf},
    )
    assert response.status_code == 200
    assert response.json()["game"]["opcode"] == 1
    games = client.get("/api/runtime-config").json()["games"]
    assert games[0]["opcode"] == games[1]["opcode"] == 1


@pytest.mark.parametrize("opcode", [0, 90])
def test_opcode_rejects_values_outside_action_range(
    authenticated_client: tuple[TestClient, str], opcode: int
) -> None:
    client, csrf = authenticated_client
    response = client.put(
        "/api/admin/games/3",
        json={"runLabel": "Chạy", "enabled": True, "timeoutMs": 30000, "opcode": opcode},
        headers={"X-CSRF-Token": csrf},
    )
    assert response.status_code == 422


@pytest.mark.parametrize("opcode_rule", ["UNIQUE CHECK(opcode = id)", "CHECK(opcode BETWEEN 1 AND 89)"])
def test_storage_migrates_old_games_schema(tmp_path: Path, opcode_rule: str) -> None:
    from ev3_control_web.storage import AppStorage

    db_path = tmp_path / "ev3-control.sqlite3"
    with sqlite3.connect(db_path) as db:
        db.execute(
            f"""
            CREATE TABLE games (
                id INTEGER PRIMARY KEY CHECK(id BETWEEN 1 AND 8),
                opcode INTEGER NOT NULL {opcode_rule},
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
            CREATE TABLE audio_assets (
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
        for game_id in range(1, 9):
            db.execute(
                "INSERT INTO games VALUES (?, ?, ?, 'Chạy', 1, 30000, 'legacy')",
                (game_id, game_id, f"Trò {game_id}"),
            )
        db.execute(
            "INSERT INTO audio_assets VALUES ('old-audio', 1, 'old.wav', 'old.wav', 'audio/wav', 44, 'abc', 'legacy')"
        )

    migrated = AppStorage(tmp_path)
    assert migrated.get_game(1)["timeoutMs"] == 30000
    migrated.update_game(1, opcode=2, run_label="Dùng action 2", enabled=True, timeout_ms=600000)
    games = migrated.runtime_games()
    assert games[0]["opcode"] == games[1]["opcode"] == 2
    assert games[0]["timeoutMs"] == 600000
    assert games[0]["audio"]["id"] == "old-audio"
    assert AppStorage(tmp_path).get_game(1) == games[0]
    with sqlite3.connect(db_path) as db:
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []


def test_admin_can_save_long_scene_timeout(authenticated_client) -> None:
    client, csrf = authenticated_client
    path = "/api/admin/games/4"
    headers = {"X-CSRF-Token": csrf}
    response = client.get("/api/admin/games").json()
    assert response["maxActionTimeoutMs"] == 600000
    original = next(game for game in response["games"] if game["id"] == 4)
    body = {key: original[key] for key in ("opcode", "runLabel", "enabled", "timeoutMs")}
    try:
        for timeout in (180000, 600000):
            assert client.put(path, headers=headers, json={**body, "timeoutMs": timeout}).status_code == 200
            assert client.get("/api/runtime-config").json()["games"][3]["timeoutMs"] == timeout
        assert client.put(path, headers=headers, json={**body, "timeoutMs": 601000}).status_code == 422
        assert client.get("/api/runtime-config").json()["games"][3]["timeoutMs"] == 600000
    finally:
        client.put(path, headers=headers, json=body).raise_for_status()


def test_audio_upload_serve_and_delete(authenticated_client: tuple[TestClient, str]) -> None:
    client, csrf = authenticated_client
    wav = b"RIFF" + (36).to_bytes(4, "little") + b"WAVEfmt " + b"\x00" * 28
    response = client.post(
        "/api/admin/games/3/audio",
        files={"audio": ("test.wav", wav, "audio/wav")},
        headers={"X-CSRF-Token": csrf},
    )
    assert response.status_code == 200
    audio = response.json()["game"]["audio"]
    media = client.get(audio["url"])
    assert media.status_code == 200
    assert media.headers["content-type"].startswith("audio/wav")
    assert "immutable" in media.headers["cache-control"]
    partial = client.get(audio["url"], headers={"Range": "bytes=0-15"})
    assert partial.status_code == 206
    assert partial.headers["content-range"].startswith("bytes 0-15/")
    deleted = client.delete("/api/admin/games/3/audio", headers={"X-CSRF-Token": csrf})
    assert deleted.status_code == 200
    assert deleted.json()["game"]["audio"] is None


def test_audio_rejects_fake_content(authenticated_client: tuple[TestClient, str]) -> None:
    client, csrf = authenticated_client
    response = client.post(
        "/api/admin/games/4/audio",
        files={"audio": ("fake.mp3", b"not really an mp3", "audio/mpeg")},
        headers={"X-CSRF-Token": csrf},
    )
    assert response.status_code == 422


def test_pwa_and_static_assets_are_available() -> None:
    client = TestClient(app)
    assert client.get("/manifest.webmanifest").status_code == 200
    service_worker = client.get("/sw.js")
    assert service_worker.status_code == 200
    assert 'request.headers.has("range")' in service_worker.text
    assert "response.status !== 200" in service_worker.text
    assert client.get("/static/css/heritage-control.css").status_code == 200
    assert client.get("/static/js/admin.js").status_code == 200
