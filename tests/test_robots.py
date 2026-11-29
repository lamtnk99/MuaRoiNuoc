import sqlite3
from copy import deepcopy
from io import BytesIO

import pytest
from pydantic import ValidationError

from ev3_control_web.robots import RobotSettings, default_robot_settings
from ev3_control_web.storage import AppStorage


def test_robot_settings_persist_independently_of_games_and_audio(tmp_path):
    storage = AppStorage(tmp_path)
    storage.update_game(1, opcode=5, run_label="Diễn", enabled=True, timeout_ms=46000)
    original = storage.runtime_games()
    settings = default_robot_settings()
    settings["spike"]["expected"] = [1]
    settings["spike"]["ports"]["0"] = "D"
    settings["spike"]["targets"]["1"] = [1, 0]
    saved = storage.save_robot_settings(settings)
    assert saved["spike"]["targets"]["1"] == [0, 1]
    reopened = AppStorage(tmp_path)
    assert reopened.robot_settings() == saved
    assert reopened.runtime_games() == original


def test_existing_boat_race_slot_becomes_fishing_without_losing_config(tmp_path):
    storage = AppStorage(tmp_path)
    with sqlite3.connect(storage.db_path) as db:
        db.execute("UPDATE games SET name = ? WHERE id = 4", ("Đua thuyền",))
    storage.update_game(4, opcode=15, run_label="Diễn", enabled=False, timeout_ms=46000)
    before = storage.save_audio(4, BytesIO(b"RIFF\x00\x00\x00\x00WAVE"), "scene.wav", "audio/wav")
    robots = default_robot_settings()
    robots["spike"]["expected"] = [1]
    robots["spike"]["targets"]["4"] = [1]
    storage.save_robot_settings(robots)

    reopened = AppStorage(tmp_path)
    fishing = reopened.get_game(4)
    assert fishing == {**before, "name": "Đánh cá", "updatedAt": fishing["updatedAt"]}
    assert reopened.robot_settings()["spike"]["targets"]["4"] == [1]


@pytest.mark.parametrize("mutate", [
    lambda s: s.update(defaultPlatform="other"),
    lambda s: s["spike"].update(expected=[1, 1]),
    lambda s: s["spike"].update(expected=[True]),
    lambda s: s["spike"]["targets"].update({"1": []}),
    lambda s: s["spike"]["targets"].update({"1": [0, 0]}),
    lambda s: s["spike"]["targets"].update({"1": [2]}),
    lambda s: s["spike"]["ports"].update({"0": "AA"}),
    lambda s: s["spike"].update(channel=248),
    lambda s: s["ev3"]["mailboxes"].update(ack="done"),
    lambda s: s["ev3"]["mailboxes"].update(command="cmd space"),
    lambda s: s["ev3"]["timings"].update(heartbeatIntervalMs=1500, watchdogMs=2000),
])
def test_invalid_configuration_is_rejected_without_replacing_saved_settings(tmp_path, mutate):
    storage = AppStorage(tmp_path)
    valid = default_robot_settings()
    storage.save_robot_settings(valid)
    invalid = deepcopy(valid)
    mutate(invalid)
    with pytest.raises(ValidationError):
        storage.save_robot_settings(invalid)
    assert storage.robot_settings() == valid


def test_complete_spike_target_matrix_is_required():
    settings = default_robot_settings()
    del settings["spike"]["targets"]["8"]
    with pytest.raises(ValidationError):
        RobotSettings.model_validate(settings)
