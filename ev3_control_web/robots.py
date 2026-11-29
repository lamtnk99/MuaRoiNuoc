"""Validated robot configuration shared by administration and performance pages."""
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from .config import get_default_config

HubId = Annotated[int, Field(strict=True, ge=0, le=8)]
SatelliteId = Annotated[int, Field(strict=True, ge=1, le=8)]
Mailbox = Annotated[str, StringConstraints(pattern=r"^[A-Za-z][A-Za-z0-9_]{0,19}$")]


class RobotModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Mailboxes(RobotModel):
    command: Mailbox = "cmd"
    ready: Mailbox = "ready"
    ack: Mailbox = "ack"
    done: Mailbox = "done"
    error: Mailbox = "error"

    @model_validator(mode="after")
    def unique_names(self):
        if len(set(self.model_dump().values())) != 5:
            raise ValueError("Tên các mailbox không được trùng nhau")
        return self


class Ev3Timings(RobotModel):
    baudRate: int = Field(default=115200, ge=9600, le=921600)
    handshakeTimeoutMs: int = Field(default=3000, ge=1000, le=30000)
    ackTimeoutMs: int = Field(default=1500, ge=500, le=30000)
    heartbeatIntervalMs: int = Field(default=500, ge=100, le=5000)
    watchdogMs: int = Field(default=2000, ge=500, le=30000)

    @model_validator(mode="after")
    def heartbeat_before_watchdog(self):
        if self.heartbeatIntervalMs * 2 > self.watchdogMs:
            raise ValueError("Watchdog phải ít nhất gấp đôi nhịp heartbeat")
        return self


class Ev3Settings(RobotModel):
    mailboxes: Mailboxes = Field(default_factory=Mailboxes)
    timings: Ev3Timings = Field(default_factory=Ev3Timings)


class SpikeSettings(RobotModel):
    team: int = Field(default=2026, ge=1, le=65535)
    channel: int = Field(default=40, ge=0, le=247)
    expected: list[SatelliteId] = Field(default_factory=list, max_length=8)
    ports: dict[str, str] = Field(default_factory=lambda: {str(i): "" for i in range(9)})
    targets: dict[str, list[HubId]] = Field(default_factory=lambda: {str(i): [0] for i in range(1, 9)})

    @model_validator(mode="after")
    def valid_network(self):
        if len(set(self.expected)) != len(self.expected):
            raise ValueError("ID não phụ không được trùng nhau")
        if set(self.ports) != {str(i) for i in range(9)}:
            raise ValueError("Cần khai báo cổng cho đủ ID 0–8")
        for ports in self.ports.values():
            if len(ports) > 6 or len(set(ports)) != len(ports) or any(p not in "ABCDEF" for p in ports):
                raise ValueError("Cổng motor chỉ gồm A–F, không được trùng")
        if set(self.targets) != {str(i) for i in range(1, 9)}:
            raise ValueError("Cần chọn não tham gia cho đủ 8 tích trò")
        allowed = {0, *self.expected}
        for targets in self.targets.values():
            if not targets or len(set(targets)) != len(targets) or not set(targets) <= allowed:
                raise ValueError("Mỗi trò cần ít nhất một não, không trùng; não phụ phải có trong danh sách bắt buộc")
        self.expected.sort()
        self.ports = {id: "".join(sorted(ports)) for id, ports in self.ports.items()}
        self.targets = {id: sorted(targets) for id, targets in self.targets.items()}
        return self


class RobotSettings(RobotModel):
    defaultPlatform: Literal["spike", "ev3"] = "spike"
    spike: SpikeSettings = Field(default_factory=SpikeSettings)
    ev3: Ev3Settings = Field(default_factory=Ev3Settings)


def default_robot_settings() -> dict:
    config = get_default_config()
    return RobotSettings(ev3=Ev3Settings(mailboxes=Mailboxes(**config["mailboxes"]),
                                       timings=Ev3Timings(**config["timings"]))).model_dump()
