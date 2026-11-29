from __future__ import annotations

from copy import deepcopy

from . import __version__

APP_VERSION = __version__
PROTOCOL_VERSION = "1"

DEFAULT_CONFIG: dict = {
    "schemaVersion": 2,
    "appVersion": APP_VERSION,
    "protocolVersion": PROTOCOL_VERSION,
    "mailboxes": {
        "command": "cmd",
        "ready": "ready",
        "ack": "ack",
        "done": "done",
        "error": "error",
    },
    "opcodes": {
        "hello": 90,
        "heartbeat": 91,
        "stopAll": 99,
    },
    "timings": {
        "baudRate": 115200,
        "handshakeTimeoutMs": 3000,
        "ackTimeoutMs": 1500,
        "heartbeatIntervalMs": 500,
        "watchdogMs": 2000,
    },
    "buttons": [
        {
            "opcode": index,
            "label": f"Thao tác {index}",
            "color": color,
            "enabled": True,
            "timeoutMs": 30000,
        }
        for index, color in enumerate(
            [
                "#39d98a",
                "#4ea7ff",
                "#8b7cff",
                "#21c7d9",
                "#f2b84b",
                "#ff8f5c",
                "#d675ff",
                "#64d7ff",
            ],
            start=1,
        )
    ],
}


def get_default_config() -> dict:
    """Return an isolated copy so callers cannot mutate application defaults."""

    return deepcopy(DEFAULT_CONFIG)
