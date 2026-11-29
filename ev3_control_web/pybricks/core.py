"""Portable coordination core. Bundled into each single-file Pybricks download.

No hardware or clock imports: milliseconds and a nonblocking driver are injected.
Radio packets contain a team ID, host session, monotonic command ID and lease tick.
"""
import struct

VERSION = 1
# Pybricks on a 32-bit hub has signed small ints and no long-int support.
# Keep IDs inside its positive 30-bit range, including constants in the .mpy.
MAX_WIRE_ID = 1073741823
IDLE, PREPARE, GO, STOP = 0, 1, 2, 3
READY, PREPARED, RUNNING, DONE, STOPPED, ERROR = 0, 1, 2, 3, 4, 5
STATE_NAMES = ("ready", "prepared", "running", "done", "stopped", "error")
COMMAND_FORMAT = "<BBHIIBHBBhhH"
STATUS_FORMAT = "<BBHIIBBBH"
LEASE_MS = 1400
HOST_LEASE_MS = 1800
HOST_FRAME_MS = 5000
PEER_MS = 1400
PREPARE_MS = 3000
MAX_ACTION_TIMEOUT_MS = 600000


def command_bytes(team, session, seq, tick, kind, mask=0, op=0, port=0, speed=120, angle=45, ms=30000):
    check_wire_ids(session, seq)
    return struct.pack(COMMAND_FORMAT, VERSION, kind, team, session, seq, tick, mask, op, port, speed, angle, (ms + 99) // 100)


def check_wire_ids(session, seq):
    if type(session) is not int or not 0 <= session <= MAX_WIRE_ID or type(seq) is not int or not 0 <= seq <= MAX_WIRE_ID:
        raise ValueError("Session/sequence outside Pybricks small-int range")


def readable_packet(data, format):
    if not isinstance(data, bytes) or len(data) != struct.calcsize(format):
        return False
    # Both packet formats place uint32 IDs at offsets 4 and 8. Reject their
    # upper bits BEFORE unpacking: unpack('I') itself can overflow on the hub.
    return data[7] <= 63 and data[11] <= 63


def read_command(data, team):
    if not readable_packet(data, COMMAND_FORMAT):
        return None
    v, kind, network, session, seq, tick, mask, op, port, speed, angle, units = struct.unpack(COMMAND_FORMAT, data)
    if v != VERSION or network != team or kind not in (IDLE, PREPARE, GO, STOP) or mask > 511:
        return None
    return {"kind": kind, "s": session, "q": seq, "tick": tick, "mask": mask, "op": op,
            "port": port, "speed": speed, "angle": angle, "ms": units * 100}


def status_bytes(hub_id, team, session, seq, tick, state, error, motor_mask):
    check_wire_ids(session, seq)
    return struct.pack(STATUS_FORMAT, VERSION, hub_id, team, session, seq, tick, state, error, motor_mask)


def read_status(data, team, hub_id):
    if not readable_packet(data, STATUS_FORMAT):
        return None
    v, identity, network, session, seq, tick, state, error, motors = struct.unpack(STATUS_FORMAT, data)
    if v != VERSION or network != team or identity != hub_id or state > ERROR or motors > 63:
        return None
    return {"id": identity, "s": session, "q": seq, "tick": tick, "state": state, "error": error, "motorMask": motors}


def valid_action(op, port, speed, angle, ms):
    return ((1 <= op <= 89 or op in (101, 102, 103)) and 0 <= port <= 5 and
            30 <= speed <= 600 and 0 < abs(angle) <= 720 and 1000 <= ms <= MAX_ACTION_TIMEOUT_MS)


class Satellite:
    def __init__(self, hub_id, driver):
        self.id = hub_id
        self.driver = driver
        self.session = 0
        self.seq = 0
        self.state = READY
        self.error = 0
        self.last_tick = None
        self.last_signal = None
        self.deadline = 0
        self.command = None

    def stop(self, error=0):
        self.driver.stop()
        self.state = ERROR if error else STOPPED
        self.error = error

    def receive(self, command, now):
        if command is None:
            return
        session, seq, kind = command["s"], command["q"], command["kind"]
        # Only idle/stop can adopt a new session. An old GO cannot start a rebooted hub.
        if session != self.session:
            if kind not in (IDLE, STOP):
                return
            self.stop()
            self.session, self.seq, self.command = session, 0, None
            self.last_tick = None
            self.state = READY
        if command["tick"] != self.last_tick:
            self.last_tick = command["tick"]
            self.last_signal = now
        if kind == STOP:
            if seq >= self.seq:
                self.seq = seq
                self.stop()
            return
        if kind == IDLE:
            if self.state in (PREPARED, RUNNING):
                self.stop()
            return
        if not command["mask"] & (1 << self.id) or seq < self.seq:
            return
        if kind == PREPARE and seq > self.seq:
            self.stop()
            self.seq, self.command = seq, command
            if not valid_action(command["op"], command["port"], command["speed"], command["angle"], command["ms"]):
                self.state, self.error = ERROR, 7
                return
            self.error = self.driver.validate(command)
            self.state = ERROR if self.error else PREPARED
            self.deadline = now + PREPARE_MS + command["ms"]
        elif kind == GO and seq == self.seq and self.state == PREPARED:
            # Use the validated stored parameters, never a modified commit packet.
            self.error = self.driver.start(self.command, now)
            self.state = ERROR if self.error else RUNNING
            self.deadline = now + self.command["ms"]

    def tick(self, now):
        if self.state in (PREPARED, RUNNING):
            if self.last_signal is None or now - self.last_signal > LEASE_MS:
                self.stop(4)
            elif now > self.deadline:
                self.stop(3)
            elif self.state == RUNNING:
                result = self.driver.tick(now)
                if result is not None:
                    self.error = result
                    self.state = ERROR if result else DONE
                    if result:
                        self.driver.stop()


class Coordinator:
    def __init__(self, driver, team, channel):
        self.driver = driver
        self.team, self.channel = team, channel
        self.local = Satellite(0, driver)
        self.session = 0
        self.seq = 0
        self.expected = []
        self.peers = {}
        self.phase = IDLE
        self.active = None
        self.hello = None
        self.last_host = None
        self.input_started = None
        self.last_input = None
        self.outputs = []
        self.tick_id = 0
        self.deadline = 0
        self.stop_targets = []
        self.last_request = 0
        self.last_ping = 0
        self.faulted = False
        self.confirm_stop = False
        self.prepare_index = 0

    def emit(self, type_name, seq=None, **fields):
        message = {"v": VERSION, "s": self.session, "q": self.seq if seq is None else seq, "t": type_name}
        message.update(fields)
        self.outputs.append(message)

    def online(self, hub_id, now):
        peer = self.peers.get(hub_id)
        return bool(peer and peer["s"] == self.session and now - peer["at"] <= PEER_MS)

    def observe(self, hub_id, status, now):
        if not status or status["s"] != self.session:
            return
        previous = self.peers.get(hub_id)
        if previous and all(previous[k] == status[k] for k in ("s", "q", "tick", "state", "error", "motorMask")):
            return  # observe() returns cached data; it must not renew the lease.
        status["at"] = now
        self.peers[hub_id] = status

    def all_state(self, targets, accepted, now):
        for hub_id in targets:
            if hub_id == 0:
                if self.local.seq != self.seq or self.local.state not in accepted:
                    return False
            else:
                peer = self.peers.get(hub_id)
                if not self.online(hub_id, now) or peer["q"] != self.seq or peer["state"] not in accepted:
                    return False
        return True

    def halt(self, now, seq=None, confirm=False):
        if seq is not None:
            self.seq = seq
        self.local.seq = self.seq
        self.local.stop()
        self.phase = STOP
        self.confirm_stop = confirm
        self.active = None
        self.stop_targets = sorted(set(self.expected + [i for i in self.peers if self.online(i, now)]))
        self.deadline = now + PREPARE_MS

    def error(self, message, now, seq=None):
        self.halt(now, seq)
        self.faulted = True
        self.hello = None
        self.emit("ERROR", message=message, fatal=True)

    def host_input(self, now, partial):
        # Defer the lease only for a line whose bytes actually keep arriving.
        # A complete/replayed line does not renew the valid-command lease.
        if partial:
            if self.input_started is None:
                self.input_started = now
            self.last_input = now
        else:
            self.input_started = None
            self.last_input = None

    def handle(self, message, now):
        if not isinstance(message, dict) or message.get("v") != VERSION:
            return
        session, seq, kind = message.get("s"), message.get("q"), message.get("t")
        if type(session) is not int or not 1 <= session <= MAX_WIRE_ID or type(seq) is not int or not 1 <= seq <= MAX_WIRE_ID:
            return
        if kind == "HELLO":
            expected = message.get("expected", [])
            if (not isinstance(expected, list) or len(expected) > 8 or any(type(i) is not int or not 1 <= i <= 8 for i in expected) or len(set(expected)) != len(expected)):
                return
            self.driver.stop()
            self.session, self.seq, self.last_request = session, seq, seq
            self.last_ping = 0
            self.faulted = False
            self.local = Satellite(0, self.driver)
            self.local.session = session
            self.peers = {}
            self.expected = expected
            self.phase, self.active = IDLE, None
            self.last_host = now
            self.input_started = None
            self.last_input = None
            self.hello = seq
            self.deadline = now + 5000
            if message.get("team") != self.team or message.get("channel") != self.channel:
                self.error("Mã đội/kênh trên web khác chương trình hub. Tải và nạp lại cùng cấu hình.", now)
            return
        if session != self.session:
            return
        if kind == "PING":
            if seq <= self.last_ping:
                return
            self.last_ping = seq
            self.last_host = now
            self.emit("PONG", seq)
            return
        if seq <= self.last_request:
            return  # duplicate/late browser requests must not execute twice.
        self.last_request = seq
        self.last_host = now
        if kind == "STOP":
            self.hello = None
            self.halt(now, seq, confirm=True)
            return
        if kind != "RUN":
            return
        if self.faulted:
            self.error("Hệ thống đã khóa sau lỗi. Kết nối lại hoặc dừng khẩn và chờ đủ xác nhận.", now, seq)
            return
        if self.hello is not None or self.phase in (PREPARE, GO, STOP):
            self.error("Hệ thống đang bận hoặc chưa sẵn sàng.", now, seq)
            return
        targets = message.get("targets")
        values = [message.get(k) for k in ("op", "port", "speed", "angle", "ms")]
        if (not isinstance(targets, list) or not targets or len(targets) > 9 or
                any(type(i) is not int or not 0 <= i <= 8 for i in targets) or len(set(targets)) != len(targets) or
                any(type(v) is not int for v in values) or not valid_action(*values)):
            self.error("Lệnh chạy hoặc thông số motor không hợp lệ.", now, seq)
            return
        missing = [i for i in targets if i and not self.online(i, now)]
        if missing:
            self.error("Não chưa trực tuyến: " + str(missing), now, seq)
            return
        plans = {}
        if "motors" in message:
            motors = message["motors"]
            if values[0] != 103 or not isinstance(motors, list) or len(motors) != len(targets):
                self.error("Danh sách motor từng não không hợp lệ.", now, seq)
                return
            for motor in motors:
                if (not isinstance(motor, list) or len(motor) != 4 or any(type(v) is not int for v in motor) or
                        motor[0] not in targets or motor[0] in plans or not valid_action(103, motor[1], motor[2], motor[3], values[4])):
                    self.error("Thông số motor từng não không hợp lệ.", now, seq)
                    return
                plans[motor[0]] = motor[1:]
        self.seq = seq
        self.active = {"s": session, "q": seq, "kind": PREPARE, "tick": self.tick_id,
                       "mask": sum(1 << i for i in targets), "targets": targets,
                       "op": values[0], "port": values[1], "speed": values[2], "angle": values[3], "ms": values[4]}
        if plans:
            self.active["motorPlans"] = plans
        self.prepare_index = 0
        self.phase = PREPARE
        self.deadline = now + PREPARE_MS
        if 0 in targets:
            local_command = dict(self.active)
            if plans:
                local_command["port"], local_command["speed"], local_command["angle"] = plans[0]
            self.local.receive(local_command, now)

    def tick(self, now):
        receiving = (self.input_started is not None and
                     self.last_host is not None and
                     now - self.last_host <= HOST_LEASE_MS + HOST_FRAME_MS and
                     now - self.input_started <= HOST_FRAME_MS and
                     now - self.last_input <= HOST_LEASE_MS)
        if self.last_host is not None and now - self.last_host > HOST_LEASE_MS and not receiving:
            self.error("Mất tín hiệu web; đã yêu cầu dừng toàn bộ.", now)
            self.last_host = None
        self.local.last_signal = now
        self.local.tick(now)
        if self.hello is not None:
            if all(self.online(i, now) for i in self.expected):
                self.emit("STATUS", self.hello, nodes=self.nodes(now), initial=True)
                self.emit("READY", self.hello)
                self.hello = None
            elif now > self.deadline:
                self.error("Không thấy đủ não phụ yêu cầu: " + str(self.expected), now)
        if self.phase in (PREPARE, GO) and self.active:
            targets = self.active["targets"]
            for hub_id in targets:
                node = self.local if hub_id == 0 else self.peers.get(hub_id)
                state = node.state if hub_id == 0 else node["state"] if node else None
                matching = self.local.seq == self.seq if hub_id == 0 else node and node["q"] == self.seq
                if hub_id and not self.online(hub_id, now):
                    self.error("Mất phản hồi não " + str(hub_id), now)
                    return
                if matching and state in (ERROR, STOPPED):
                    code = node.error if hub_id == 0 else node["error"]
                    self.error("Não " + str(hub_id) + " báo lỗi/dừng, mã " + str(code), now)
                    return
            if now > self.deadline:
                self.error("Quá hạn chuẩn bị/chạy cảnh; đã yêu cầu dừng.", now)
            elif self.phase == PREPARE and self.all_state(targets, (PREPARED,), now):
                self.phase = GO
                self.active["kind"] = GO
                self.deadline = now + self.active["ms"]
                self.emit("ACK")
                if 0 in targets:
                    self.local.receive(self.active, now)
            elif self.phase == GO and self.all_state(targets, (DONE,), now):
                self.emit("DONE")
                self.phase, self.active = IDLE, None
        elif self.phase == STOP:
            if self.all_state(self.stop_targets, (STOPPED,), now):
                # Local motor brake and all known/required satellites have confirmed.
                if self.confirm_stop:
                    self.emit("DONE")
                    self.faulted = False
                self.phase = IDLE
            elif now > self.deadline:
                self.emit("ERROR", message="Chưa xác nhận dừng đủ não. Kiểm tra trực tiếp các hub.")
                self.deadline = now + 3600000  # retain STOP broadcasts; do not falsely report success.

    def packet(self):
        self.tick_id = (self.tick_id + 1) % 256
        action = self.active or {}
        # Preserve the existing radio format. Stage each satellite's own motor
        # parameters, then send one GO mask after EVERY participant is prepared.
        # Satellites already commit their stored parameters instead of GO fields.
        if self.phase == PREPARE and action.get("motorPlans"):
            remotes = [i for i in action["targets"] if i]
            if remotes:
                hub_id = remotes[self.prepare_index % len(remotes)]
                self.prepare_index += 1
                port, speed, angle = action["motorPlans"][hub_id]
                return command_bytes(self.team, self.session, self.seq, self.tick_id, PREPARE,
                                     1 << hub_id, 103, port, speed, angle, action["ms"])
        return command_bytes(self.team, self.session, self.seq, self.tick_id, self.phase,
                             action.get("mask", 0), action.get("op", 0), action.get("port", 0),
                             action.get("speed", 120), action.get("angle", 45), action.get("ms", 30000))

    def nodes(self, now):
        nodes = [{"id": 0, "online": True, "state": STATE_NAMES[self.local.state], "error": self.local.error, "motorMask": self.driver.motor_mask}]
        for hub_id in range(1, 9):
            peer = self.peers.get(hub_id)
            if peer is None and hub_id not in self.expected:
                continue  # Omit unused unknown hubs from repetitive BLE snapshots.
            nodes.append({"id": hub_id, "online": self.online(hub_id, now),
                          "state": STATE_NAMES[peer["state"]] if peer else "unknown",
                          "error": peer["error"] if peer else 0, "motorMask": peer["motorMask"] if peer else 0})
        return nodes
