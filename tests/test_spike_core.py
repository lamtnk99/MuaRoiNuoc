"""Exercise the actual hub core through radio packets, without a LEGO hub."""
import importlib.util
from pathlib import Path
import struct

import pytest

from ev3_control_web.spike import build_program

spec = importlib.util.spec_from_file_location("spike_core", Path(__file__).parents[1] / "ev3_control_web/pybricks/core.py")
c = importlib.util.module_from_spec(spec)
spec.loader.exec_module(c)


class Driver:
    motor_mask = 1

    def __init__(self, duration=150, failure=0):
        self.duration = duration
        self.failure = failure
        self.starts = 0
        self.stops = 0
        self.until = None
        self.command = None

    def validate(self, command):
        return self.failure

    def start(self, command, now):
        self.starts += 1
        self.until = now + self.duration
        self.command = command.copy()
        return 0

    def tick(self, now):
        return 0 if self.until is not None and now >= self.until else None

    def stop(self):
        self.stops += 1
        self.until = None


class Network:
    def __init__(self, count=2, duration=150):
        self.master = c.Coordinator(Driver(duration), 2026, 40)
        self.slaves = {i: c.Satellite(i, Driver(duration)) for i in range(1, count + 1)}
        self.now = 0
        self.events = []
        self.last_packet = None
        self.status_tick = 0
        self.ping_q = 10
        self.master.handle(self.host("HELLO", 1, expected=list(self.slaves), team=2026, channel=40), 0)

    def host(self, kind, q, **fields):
        return {"v": 1, "s": 123456, "q": q, "t": kind, **fields}

    def run(self, q=2, targets=None, op=102, ms=1000):
        self.master.handle(self.host("RUN", q, targets=targets or [0, *self.slaves], op=op, port=0, speed=120, angle=45, ms=ms), self.now)

    def advance(self, duration, *, host=True, drop_command=(), drop_status=()):
        for _ in range(duration // 10):
            self.now += 10
            if host and self.now % 400 == 0:
                self.ping_q += 1
                self.master.handle(self.host("PING", self.ping_q), self.now)
            if self.now % 100 == 0:
                self.last_packet = self.master.packet()
                self.status_tick = (self.status_tick + 1) % 256
            for identity, slave in self.slaves.items():
                if self.last_packet and identity not in drop_command:
                    slave.receive(c.read_command(self.last_packet, 2026), self.now)
                slave.tick(self.now)
                if identity not in drop_status:
                    raw = c.status_bytes(identity, 2026, slave.session, slave.seq, self.status_tick, slave.state, slave.error, slave.driver.motor_mask)
                    self.master.observe(identity, c.read_status(raw, 2026, identity), self.now)
            self.master.tick(self.now)
            self.events.extend(self.master.outputs)
            self.master.outputs = []


def test_packets_fit_broadcast_and_reject_other_team():
    packet = c.command_bytes(2026, c.MAX_WIRE_ID, c.MAX_WIRE_ID, 255, c.GO, 511, 103, 5, 600, -720, 600000)
    assert len(packet) + 1 <= 26
    assert c.read_command(packet, 2026)["ms"] == 600000
    assert c.valid_action(103, 5, 600, -720, 600000)
    assert not c.valid_action(103, 5, 600, -720, 600001)
    assert c.read_command(packet, 2027) is None
    status = c.status_bytes(8, 2026, 9, 10, 1, c.RUNNING, 0, 63)
    assert len(status) + 1 <= 26
    assert c.read_status(status, 2026, 7) is None
    assert c.read_status(status, 2026, 8)["state"] == c.RUNNING


def motor_group(network, motors, targets):
    network.master.handle(network.host("RUN", 2, targets=targets, op=103, port=0, speed=120, angle=45, ms=5000, motors=motors), network.now)


def test_different_motor_ports_are_staged_before_one_common_go_and_complete_once():
    network = Network(count=2)
    network.advance(300)
    motor_group(network, [[0, 3, 120, 45], [1, 1, 180, -90], [2, 5, 150, 60]], [0, 1, 2])
    network.advance(90)
    assert network.master.driver.starts == 0
    assert all(slave.driver.starts == 0 for slave in network.slaves.values())
    network.advance(1110)
    commands = [network.master.driver.command, network.slaves[1].driver.command, network.slaves[2].driver.command]
    assert [(item["port"], item["speed"], item["angle"]) for item in commands] == [(3, 120, 45), (1, 180, -90), (5, 150, 60)]
    assert network.master.driver.starts == 1
    assert all(slave.driver.starts == 1 for slave in network.slaves.values())
    events = [item["t"] for item in network.events if item["q"] == 2]
    assert events.index("ACK") < events.index("DONE")


def test_motor_group_missing_preparation_never_starts_any_participant():
    network = Network(count=1)
    network.advance(300)
    motor_group(network, [[0, 3, 120, 45], [1, 1, 120, 45]], [0, 1])
    network.advance(3300, drop_command=(1,))
    assert network.master.driver.starts == 0 and network.slaves[1].driver.starts == 0
    assert any(item["t"] == "ERROR" for item in network.events)


def test_motor_group_stop_cancels_local_and_remote_motion():
    network = Network(count=1, duration=3000)
    network.advance(300)
    motor_group(network, [[0, 3, 120, 45], [1, 1, 120, -45]], [0, 1])
    network.advance(400)
    assert network.master.driver.starts == 1 and network.slaves[1].driver.starts == 1
    network.master.handle(network.host("STOP", 3), network.now)
    network.advance(400)
    assert network.master.driver.until is None and network.slaves[1].driver.until is None
    assert any(item["t"] == "DONE" and item["q"] == 3 for item in network.events)


@pytest.mark.parametrize("motors", [[], [[0, 3, 120, 45]], [[0, 3, 120, 45], [0, 1, 120, 45]],
                                    [[0, 3, 120, 45], [1, 6, 120, 45]], [[0, 3, 120, 45], [1, 1, 120, 0]],
                                    [[0, 3, 120, 45], [1, 1, True, 45]]])
def test_invalid_motor_group_cannot_partially_start(motors):
    network = Network(count=1)
    network.advance(300)
    motor_group(network, motors, [0, 1])
    network.advance(500)
    assert network.master.driver.starts == 0 and network.slaves[1].driver.starts == 0
    assert any(item["t"] == "ERROR" for item in network.events)


@pytest.mark.parametrize("value", [1073741824, 2147483648, 4294967295])
@pytest.mark.parametrize("field", ["session", "seq"])
def test_oversized_radio_ids_are_rejected_before_small_int_unpack(monkeypatch, value, field):
    session, seq = (value, 1) if field == "session" else (1, value)
    command = struct.pack(c.COMMAND_FORMAT, 1, c.IDLE, 2026, session, seq, 1, 0, 0, 0, 120, 45, 300)
    status = struct.pack(c.STATUS_FORMAT, 1, 1, 2026, session, seq, 1, c.READY, 0, 0)
    with pytest.raises(ValueError):
        c.command_bytes(2026, session, seq, 1, c.IDLE)
    with pytest.raises(ValueError):
        c.status_bytes(1, 2026, session, seq, 1, c.READY, 0, 0)

    def unsupported_unpack(*args):
        raise OverflowError("small int overflow")

    monkeypatch.setattr(c.struct, "unpack", unsupported_unpack)
    assert c.read_command(command, 2026) is None
    assert c.read_status(status, 2026, 1) is None


def test_master_and_satellites_complete_with_highest_supported_ids():
    network = Network()
    network.host = lambda kind, q, **fields: {"v": 1, "s": c.MAX_WIRE_ID, "q": q, "t": kind, **fields}
    network.master.handle(network.host("HELLO", c.MAX_WIRE_ID - 2, expected=[1, 2], team=2026, channel=40), 0)
    network.advance(300, host=False)
    network.run(q=c.MAX_WIRE_ID - 1)
    network.advance(800, host=False)
    assert any(m["t"] == "DONE" and m["q"] == c.MAX_WIRE_ID - 1 for m in network.events)
    assert all(slave.driver.starts == 1 for slave in network.slaves.values())
    network.master.handle(network.host("STOP", c.MAX_WIRE_ID), network.now)
    network.advance(300, host=False)
    assert all(slave.state == c.STOPPED for slave in network.slaves.values())


def test_oversized_host_ids_do_not_adopt_a_session():
    master = c.Coordinator(Driver(), 2026, 40)
    for field in ("s", "q"):
        message = {"v": 1, "s": 1, "q": 1, "t": "HELLO", "expected": [], "team": 2026, "channel": 40}
        message[field] = c.MAX_WIRE_ID + 1
        master.handle(message, 0)
        assert master.session == 0 and not master.outputs


def test_all_nodes_prepare_before_ack_then_complete_once():
    network = Network()
    network.advance(300)
    assert any(m["t"] == "READY" for m in network.events)
    network.run()
    network.advance(50, drop_command=(2,))
    assert not any(m["t"] == "ACK" for m in network.events)
    assert network.master.driver.starts == 0
    network.advance(650)
    action = [m["t"] for m in network.events if m["q"] == 2]
    assert action == ["ACK", "DONE"]
    assert network.master.driver.starts == 1
    assert all(slave.driver.starts == 1 for slave in network.slaves.values())
    network.run()  # duplicate RUN cannot execute twice
    network.advance(400)
    assert all(slave.driver.starts == 1 for slave in network.slaves.values())


def test_prepare_failure_never_starts_other_nodes():
    network = Network()
    network.slaves[2].driver.failure = 2
    network.advance(300)
    network.run()
    network.advance(500)
    assert any(m["t"] == "ERROR" for m in network.events)
    assert network.master.driver.starts == 0
    assert all(slave.driver.starts == 0 for slave in network.slaves.values())


def test_web_loss_stops_master_and_every_satellite():
    network = Network(duration=20000)
    network.advance(300)
    network.run(ms=30000)
    network.advance(500)
    assert network.master.local.state == c.RUNNING
    network.advance(2400, host=False)
    assert network.master.local.state == c.STOPPED
    assert all(slave.state == c.STOPPED for slave in network.slaves.values())
    assert any(m["t"] == "ERROR" and "web" in m["message"] for m in network.events)


def test_cached_packet_does_not_renew_slave_lease_or_restart_after_watchdog():
    driver = Driver(20000)
    slave = c.Satellite(1, driver)
    base = {"s": 4, "q": 1, "tick": 1, "kind": c.IDLE, "mask": 2, "op": 102, "port": 0, "speed": 120, "angle": 45, "ms": 30000}
    slave.receive(base, 0)
    slave.receive({**base, "q": 2, "kind": c.PREPARE, "tick": 2}, 100)
    commit = {**base, "q": 2, "kind": c.GO, "tick": 3}
    slave.receive(commit, 200)
    for now in range(300, 2000, 100):
        slave.receive(commit, now)
        slave.tick(now)
    assert slave.state == c.ERROR and slave.error == 4
    slave.receive({**commit, "tick": 4}, 2100)
    assert driver.starts == 1 and slave.state == c.ERROR


def test_cached_status_cannot_keep_dead_peer_online():
    network = Network(duration=20000)
    network.advance(300)
    network.run(ms=30000)
    network.advance(500)
    cached = {k: v for k, v in network.master.peers[1].items() if k != "at"}
    old_time = network.master.peers[1]["at"]
    for now in range(network.now + 100, network.now + 2000, 100):
        network.master.observe(1, cached.copy(), now)
    assert network.master.peers[1]["at"] == old_time
    assert not network.master.online(1, network.now + 2000)


def test_stop_waits_for_remote_confirmation_and_cancels_pending_motion():
    network = Network(duration=20000)
    network.advance(300)
    network.run(ms=30000)
    network.advance(500)
    network.master.handle(network.host("STOP", 20), network.now)
    network.advance(200, drop_command=(2,))
    assert not any(m["t"] == "DONE" and m["q"] == 20 for m in network.events)
    network.advance(400)
    assert any(m["t"] == "DONE" and m["q"] == 20 for m in network.events)
    assert all(slave.state == c.STOPPED for slave in network.slaves.values())
    assert all(slave.driver.starts == 1 for slave in network.slaves.values())


def test_stop_missing_peer_reports_error_instead_of_success():
    network = Network()
    network.advance(300)
    network.master.handle(network.host("STOP", 20), network.now)
    network.advance(3400, drop_status=(2,))
    assert any(m["t"] == "ERROR" and m["q"] == 20 for m in network.events)
    assert not any(m["t"] == "DONE" and m["q"] == 20 for m in network.events)
    assert network.master.phase == c.STOP


def test_rebooted_slave_cannot_execute_commit_without_prepare():
    slave = c.Satellite(1, Driver())
    command = c.read_command(c.command_bytes(2026, 123, 2, 4, c.GO, 2, 103), 2026)
    slave.receive(command, 0)
    assert slave.driver.starts == 0
    slave.receive({**command, "kind": c.IDLE}, 100)
    slave.receive(command, 200)
    assert slave.driver.starts == 0


def test_commit_uses_only_prepared_parameters():
    slave = c.Satellite(1, Driver())
    command = c.read_command(c.command_bytes(2026, 123, 2, 1, c.IDLE, 2, 103, 0, 120, 45), 2026)
    slave.receive(command, 0)
    slave.receive({**command, "kind": c.PREPARE}, 100)
    slave.receive({**command, "kind": c.GO, "angle": 720, "port": 5}, 200)
    assert slave.driver.command["angle"] == 45 and slave.driver.command["port"] == 0


def test_generated_program_is_one_file_with_editable_config_and_scenes():
    source = build_program(2, 999, 60, "AB")
    assert "HUB_ID = 2" in source and "TEAM_ID = 999" in source
    assert "MOTOR_PORTS = ('A', 'B')" in source and "SCENES =" in source
    compile(source, "spike_satellite_2.py", "exec")


def test_wrong_network_config_cannot_unlock_robot():
    master = c.Coordinator(Driver(), 2026, 40)
    master.handle({"v": 1, "s": 123, "q": 1, "t": "HELLO", "expected": [], "team": 999, "channel": 40}, 0)
    assert any(m["t"] == "ERROR" for m in master.outputs)
    assert not any(m["t"] == "READY" for m in master.outputs)


def test_fault_requires_fresh_hello_or_confirmed_explicit_stop_before_another_run():
    network = Network()
    network.advance(300)
    network.slaves[1].driver.failure = 2
    network.run()
    network.advance(500)
    assert network.master.faulted
    network.slaves[1].driver.failure = 0
    network.run(q=20)
    network.advance(500)
    assert all(slave.driver.starts == 0 for slave in network.slaves.values())
    network.master.handle(network.host("STOP", 30), network.now)
    network.advance(400)
    assert not network.master.faulted
    network.run(q=40)
    network.advance(700)
    assert all(slave.driver.starts == 1 for slave in network.slaves.values())


def test_replayed_heartbeat_does_not_renew_host_watchdog():
    network = Network()
    network.advance(300)
    message = network.host("PING", 8)
    network.master.handle(message, network.now)
    network.master.handle(message, network.now + 1600)
    network.master.tick(network.now + 1900)
    assert network.master.faulted


def test_slow_partial_run_keeps_host_lease_only_until_valid_command_completes():
    network = Network(count=0)
    network.master.tick(0)
    network.master.handle(network.host("PING", 2), 100)
    for now in (500, 900, 1300, 1700, 2100, 2500):
        network.master.host_input(now, True)
        network.master.tick(now)
        assert not network.master.faulted
    network.master.handle(network.host("RUN", 3, targets=[0], op=101, port=0, speed=120, angle=45, ms=10000), 2900)
    network.master.host_input(2900, False)
    network.master.tick(2900)
    network.master.tick(3100)
    assert network.master.driver.starts == 1
    assert any(event["t"] == "DONE" and event["q"] == 3 for event in network.master.outputs)


@pytest.mark.parametrize("trickle", [False, True])
def test_incomplete_stalled_or_endlessly_trickled_frame_still_stops_robot(trickle):
    network = Network(count=0, duration=20000)
    network.master.tick(0)
    network.run(ms=30000)
    network.master.tick(100)
    assert network.master.local.state == c.RUNNING
    network.master.host_input(500, True)
    if trickle:
        for now in range(900, 5900, 400):
            network.master.host_input(now, True)
            network.master.tick(now)
    else:
        network.master.tick(500 + c.HOST_LEASE_MS + 1)
    assert network.master.faulted
    assert network.master.local.state == c.STOPPED
    assert any(event["t"] == "ERROR" and event.get("fatal") for event in network.master.outputs)


def test_complete_replayed_input_does_not_extend_valid_heartbeat_lease():
    network = Network(count=0)
    network.master.tick(0)
    message = network.host("PING", 8)
    network.master.handle(message, 100)
    network.master.handle(message, 1700)
    network.master.host_input(1700, False)
    network.master.tick(2000)
    assert network.master.faulted


def test_repeated_partial_frames_cannot_defer_host_loss_without_a_valid_command():
    network = Network(count=0)
    network.master.tick(0)
    for now in range(500, 7500, 400):
        network.master.host_input(now, False)
        network.master.host_input(now, True)
        network.master.tick(now)
    assert network.master.faulted


def test_eight_satellites_complete_and_stop_in_one_network():
    network = Network(count=8)
    network.advance(300)
    network.run()
    network.advance(800)
    assert any(m["t"] == "DONE" and m["q"] == 2 for m in network.events)
    assert all(slave.driver.starts == 1 for slave in network.slaves.values())
    network.master.handle(network.host("STOP", 20), network.now)
    network.advance(400)
    assert all(slave.state == c.STOPPED for slave in network.slaves.values())


def test_stop_includes_online_hubs_that_were_not_selected_for_the_scene():
    network = Network(duration=20000)
    network.advance(300)
    network.run(targets=[1], ms=30000)
    network.advance(400)
    assert network.slaves[1].driver.starts == 1 and network.slaves[2].driver.starts == 0
    network.master.handle(network.host("STOP", 20), network.now)
    network.advance(400)
    assert all(slave.state == c.STOPPED and slave.seq == 20 for slave in network.slaves.values())
