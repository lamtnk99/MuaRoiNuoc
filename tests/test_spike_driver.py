"""Check the real nonblocking motor adapter using controlled device feedback."""
import ast
from pathlib import Path
from types import SimpleNamespace


class SpeakerDouble:
    """4.0.1 captures gain at beep start; volume() does not mute an active tone."""
    def __init__(self):
        self.gain = 100
        self.active = None
        self.calls = []

    def volume(self, value):
        self.gain = value

    def beep(self, frequency, duration):
        assert duration <= 0, "Receiver loop must not block for an audible beep"
        self.calls.append((frequency, duration, self.gain))
        self.active = (frequency, self.gain) if duration < 0 else None


class MotorDouble:
    def __init__(self, port):
        self.port = port
        self.control = SimpleNamespace(limits=lambda **settings: None)
        self.is_done = False
        self.is_stalled = False
        self.brakes = 0
        self.calls = []

    def brake(self):
        self.brakes += 1

    def done(self):
        return self.is_done

    def stalled(self):
        return self.is_stalled

    def run_angle(self, speed, angle, **kwargs):
        self.calls.append((speed, angle, kwargs))


def driver():
    source = Path(__file__).parents[1] / "ev3_control_web/pybricks/runtime.py"
    tree = ast.parse(source.read_text(encoding="utf-8"))
    # Import only the production adapter class, without starting the hardware loop.
    definition = next(node for node in tree.body if isinstance(node, ast.ClassDef) and node.name == "PrimeDriver")
    colors = SimpleNamespace(**{name: name for name in ("GREEN", "BLUE", "YELLOW", "RED", "WHITE", "NONE")})
    namespace = {"MOTOR_PORTS": ("A",), "Color": colors, "Port": SimpleNamespace(A="A"),
                 "Motor": MotorDouble, "Stop": SimpleNamespace(BRAKE="BRAKE"),
                 "SCENES": {5: [("motor", "A", 120, 45), ("wait", 200)]}}
    exec(compile(ast.Module(body=[definition], type_ignores=[]), str(source), "exec"), namespace)
    hub = SimpleNamespace(light=SimpleNamespace(on=lambda color: None),
                          speaker=SpeakerDouble())
    return namespace["PrimeDriver"](hub)


def test_motor_returns_immediately_but_scene_waits_for_actual_done_feedback():
    adapter = driver()
    command = {"op": 5}
    assert adapter.validate(command) == 0
    assert adapter.start(command, 0) == 0
    assert adapter.tick(10) is None
    motor = adapter.motors["A"]
    assert motor.calls == [(120, 45, {"then": "BRAKE", "wait": False})]
    assert adapter.tick(500) is None  # time elapsed is not proof of motor completion
    motor.is_done = True
    assert adapter.tick(600) is None  # following wait step
    assert adapter.tick(800) == 0


def test_stall_brakes_motor_and_returns_error():
    adapter = driver()
    adapter.start({"op": 5}, 0)
    adapter.tick(10)
    motor = adapter.motors["A"]
    motor.is_stalled = True
    previous = motor.brakes
    assert adapter.tick(20) == 8
    assert motor.brakes > previous and adapter.steps == []


def test_stop_clears_future_steps_and_unavailable_port_is_rejected():
    adapter = driver()
    command = {"op": 103, "port": 1, "speed": 120, "angle": 45}
    assert adapter.validate(command) == 2
    adapter.start({"op": 5}, 0)
    adapter.tick(10)
    adapter.stop()
    assert adapter.steps == [] and adapter.current is None
    assert len(adapter.motors["A"].calls) == 1


def test_beep_has_two_short_tones_a_silent_gap_and_no_sound_after_done():
    adapter = driver()
    adapter.start({"op": 102}, 0)
    speaker = adapter.hub.speaker
    adapter.tick(0)
    assert speaker.active == (800, 50)
    adapter.tick(249)
    assert speaker.active == (800, 50)
    adapter.tick(250)
    assert speaker.active is None
    adapter.tick(449)
    assert speaker.active is None
    adapter.tick(450)
    assert speaker.active == (1000, 50)
    assert adapter.tick(700) == 0
    assert speaker.active is None


def test_stop_cancels_current_tone_and_the_next_tone_can_play():
    adapter = driver()
    adapter.start({"op": 102}, 0)
    adapter.tick(0)
    adapter.stop()
    assert adapter.hub.speaker.active is None
    assert adapter.steps == [] and adapter.current is None
    adapter.start({"op": 102}, 100)
    adapter.tick(100)
    assert adapter.hub.speaker.active == (800, 50)


def test_slave_watchdog_stops_an_ongoing_tone_without_a_stop_packet():
    from ev3_control_web.pybricks import core
    adapter = driver()
    slave = core.Satellite(1, adapter)
    adapter.steps_for = lambda command: [("beep", 800, 10000)]
    command = core.read_command(core.command_bytes(2026, 123, 1, 1, core.IDLE, 2, 102), 2026)
    slave.receive(command, 0)
    slave.receive({**command, "q": 2, "tick": 2, "kind": core.PREPARE}, 100)
    slave.receive({**command, "q": 2, "tick": 3, "kind": core.GO}, 200)
    slave.tick(200)
    assert adapter.hub.speaker.active == (800, 50)
    slave.tick(200 + core.LEASE_MS + 1)
    assert slave.state == core.ERROR and slave.error == 4
    assert adapter.hub.speaker.active is None
