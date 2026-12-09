"""Run the actual master stdin loop with Pybricks-compatible bytearray behavior."""
import ast
from collections import deque
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from ev3_control_web.pybricks import core


class HubBytearray(bytearray):
    def __getattribute__(self, name):
        if name == "decode":
            raise AttributeError("'bytearray' object has no attribute 'decode'")
        return super().__getattribute__(name)


class HubBytes(bytes):
    def __getattribute__(self, name):
        if name == "decode":
            raise AttributeError("'bytes' object has no attribute 'decode'")
        return super().__getattribute__(name)


class LoopFinished(Exception):
    pass


def run_master(payload, fragment_gap_ms=10):
    source = Path(__file__).parents[1] / "ev3_control_web/pybricks/runtime.py"
    tree = ast.parse(source.read_text(encoding="utf-8"))
    definitions = [node for node in tree.body
                   if isinstance(node, (ast.ClassDef, ast.FunctionDef))
                   and node.name in ("PrimeDriver", "HostOutput", "parse_host_line", "run_hub")]
    # Deliver the same 19-byte fragments as the web, with idle reads between them.
    incoming = deque()
    for start in range(0, len(payload), 19):
        incoming.extend(payload[start:start + 19])
        incoming.append(None)
    now = 0
    outputs = []
    broadcasts = []
    pending_output = bytearray()
    empty_since = None
    next_input_at = 0

    def read_input():
        nonlocal next_input_at
        if now < next_input_at or not incoming:
            return None
        value = incoming.popleft()
        if value is None:
            next_input_at = now + fragment_gap_ms
        return value

    def write_output(chunk):
        assert len(chunk) <= 32, "A long stdout write would block the receiver loop"
        pending_output.extend(chunk)
        while b"\n" in pending_output:
            line, _, remainder = pending_output.partition(b"\n")
            pending_output[:] = remainder
            outputs.append(json.loads(str(line, "utf-8").removeprefix("@HR ")))
        return len(chunk)

    def wait(milliseconds):
        nonlocal now, empty_since
        now += milliseconds
        if not incoming:
            if empty_since is None:
                empty_since = now
            elif now - empty_since >= 1000:
                raise LoopFinished

    hub = SimpleNamespace(
        display=SimpleNamespace(number=lambda value: None),
        light=SimpleNamespace(on=lambda color: None),
        speaker=SimpleNamespace(volume=lambda value: None, beep=lambda *args: None),
        system=SimpleNamespace(info=lambda: {"host_connected_ble": True}),
    )
    colors = SimpleNamespace(**{name: name for name in
                               ("GREEN", "BLUE", "YELLOW", "RED", "WHITE", "NONE")})
    namespace = {
        "HUB_ID": 0, "TEAM_ID": 2026, "RADIO_CHANNEL": 40, "MOTOR_PORTS": (), "VERSION": core.VERSION,
        "MAX_ACTION_TIMEOUT_MS": core.MAX_ACTION_TIMEOUT_MS,
        "SCENES": {}, "Color": colors, "PrimeHub": lambda: hub,
        "StopWatch": lambda: SimpleNamespace(time=lambda: now), "wait": wait,
        "BLERadio": lambda **kwargs: SimpleNamespace(
            observe=lambda channel: None, broadcast=broadcasts.append),
        "Coordinator": core.Coordinator, "read_status": core.read_status,
        "read_input_byte": read_input,
        "bytearray": HubBytearray, "bytes": HubBytes, "json": json,
        "stdout": SimpleNamespace(write=write_output),
    }
    exec(compile(ast.Module(body=definitions, type_ignores=[]), str(source), "exec"), namespace)
    with pytest.raises(LoopFinished):
        namespace["run_hub"]()
    assert broadcasts  # The radio/watchdog loop continues while stdin is fragmented.
    return outputs


def host_line(kind, sequence=1, **fields):
    message = {"v": 1, "s": 831870061, "q": sequence, "t": kind, **fields}
    return json.dumps(message, ensure_ascii=False).encode("utf-8") + b"\n"


def test_fragmented_hello_ping_and_stop_use_bytearray_without_decode():
    assert not hasattr(HubBytearray(), "decode")
    assert not hasattr(HubBytes(), "decode")
    outputs = run_master(
        host_line("HELLO", expected=[], team=2026, channel=40, note="não chính")
        + host_line("PING", 2) + host_line("STOP", 3))
    assert [event["t"] for event in outputs if event["t"] not in ("STATUS", "INPUT")] == [
        "READY", "PONG", "DONE"]
    assert outputs[-1]["q"] == 3  # DONE acknowledges the STOP request.
    assert all(event["s"] == 831870061 for event in outputs if event["t"] != "INPUT")
    ready = next(event for event in outputs if event["t"] == "READY")
    assert ready["stdinFlow"] == 1
    assert ready["compactPing"] == 1
    assert ready["hostInputLease"] == 1
    assert ready["masterBuild"] == "spike-master-input-lease-1-speaker-stop-1-per-hub-motor-1"
    assert ready["speakerStop"] == 1
    assert ready["maxActionMs"] == 600000
    assert ready["perHubMotor"] == 1
    assert ready["helloInputCount"] == len(host_line("HELLO", expected=[], team=2026, channel=40, note="não chính"))


def test_compact_ping_checks_session_and_duplicate_sequence_before_renewing():
    def ping(session, sequence):
        return ("@P%08x%08x\n" % (session, sequence)).encode("ascii")

    outputs = run_master(host_line("HELLO", expected=[], team=2026, channel=40)
                         + ping(831870062, 2) + ping(831870061, 2)
                         + ping(831870061, 2) + ping(831870061, core.MAX_WIRE_ID)
                         + host_line("STOP", 3))
    assert [o["q"] for o in outputs if o["t"] == "PONG"] == [2, core.MAX_WIRE_ID]
    assert any(o["t"] == "DONE" and o["q"] == 3 for o in outputs)
    assert not any(o["t"] == "ERROR" for o in outputs)


@pytest.mark.parametrize("bad_line", [b"@Pffffffff00000001\n", b"@P0000000140000000\n",
                                    b"@P000000010000000z\n", b"@P00\n"])
def test_invalid_compact_ping_recovers_without_large_integer_parsing(bad_line):
    outputs = run_master(bad_line + host_line("HELLO", expected=[], team=2026, channel=40))
    assert [o["t"] for o in outputs if o["t"] not in ("STATUS", "INPUT")] == ["ERROR", "READY"]


@pytest.mark.parametrize("bad_line", [b"{invalid json}\n", b"\xff\n", b"x" * 513 + b"\n"])
def test_invalid_line_reports_error_and_recovers_for_next_hello(bad_line):
    outputs = run_master(bad_line + host_line("HELLO", expected=[], team=2026, channel=40))
    assert [event["t"] for event in outputs if event["t"] not in ("STATUS", "INPUT")] == ["ERROR", "READY"]


def test_long_status_output_does_not_block_repeated_ping_or_stop():
    payload = host_line("HELLO", expected=[], team=2026, channel=40)
    payload += b"".join(host_line("PING", q) for q in range(2, 22))
    payload += host_line("STOP", 22)
    outputs = run_master(payload)
    assert len([event for event in outputs if event["t"] == "PONG"]) == 20
    assert any(event["t"] == "DONE" and event["q"] == 22 for event in outputs)
    assert not any(event["t"] == "ERROR" for event in outputs)
    assert all(len(event["nodes"]) == 1 for event in outputs if event["t"] == "STATUS")


def test_light_command_fragmented_at_hardware_log_speed_does_not_expire_host_lease():
    outputs = run_master(
        host_line("HELLO", expected=[], team=2026, channel=40)
        + host_line("PING", 2)
        + host_line("RUN", 3, op=101, targets=[0], port=0, speed=120, angle=45, ms=10000)
        + host_line("PING", 4), fragment_gap_ms=400)
    assert not any(event["t"] == "ERROR" for event in outputs)
    assert [event["t"] for event in outputs if event.get("q") == 3 and event["t"] != "STATUS"] == ["ACK", "DONE"]
