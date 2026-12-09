const emit = (target, type, detail) => target.dispatchEvent(new CustomEvent(type, { detail }));
export const SPIKE_PROTOCOL = 1;
// Pybricks firmware has no long integers; uint32 wire slots use only 30 bits.
export const SPIKE_MAX_WIRE_ID = 1073741823;
export const SPIKE_MAX_ACTION_MS = 600000;
const LEGACY_MAX_ACTION_MS = 120000;

export function validateTargets(targets) {
  if (!Array.isArray(targets) || !targets.length || targets.length > 9 || new Set(targets).size !== targets.length ||
      targets.some((id) => !Number.isInteger(id) || id < 0 || id > 8)) throw new Error("Chọn não từ 0 đến 8, mỗi ID một lần.");
  return targets;
}

export class SpikeController extends EventTarget {
  constructor(logger, { heartbeatMs = 400, watchdogMs = 2200, handshakeMs = 7000, prepareMs = 4000, sendMs = 7000 } = {}) {
    super(); this.logger = logger; this.timings = { heartbeatMs, watchdogMs, handshakeMs, prepareMs, sendMs };
    this.state = "disconnected"; this.stateMessage = "Kết nối Bluetooth, rồi chạy master và nhận READY.";
    this.transport = null; this.pending = null; this.nodes = []; this.q = 0; this.session = 0; this.timer = null;
    this.masterInfo = null;
    this.autonomousIdle = false;
  }
  get connected() { return Boolean(this.transport?.connected); }
  get actionEnabled() { return this.state === "ready"; }
  get autonomousActive() { return this.pending?.type === "RUN_LOCAL" && this.pending.ack; }
  get stopEnabled() { return this.connected && this.sessionEstablished && this.transport.hubRunning !== false; }
  get prepareEnabled() { return this.connected && ["connected", "fault"].includes(this.state); }
  setState(state, message) { this.state = state; this.stateMessage = message; emit(this, "state", { state, message }); }
  async connect(transport, { expected = [], team = 2026, channel = 40 } = {}) {
    if (this.transport) throw new Error("Ngắt kết nối hiện tại trước khi chọn hub khác.");
    if (expected.length) validateTargets(expected);
    if (expected.includes(0)) throw new Error("Danh sách não phụ chỉ gồm ID 1–8.");
    if (!Number.isInteger(team) || team < 1 || team > 65535 || !Number.isInteger(channel) || channel < 0 || channel > 247) throw new Error("Mã đội hoặc kênh không hợp lệ.");
    this.expected = [...expected]; this.team = team; this.channel = channel;
    this.session = (crypto.getRandomValues(new Uint32Array(1))[0] & SPIKE_MAX_WIRE_ID) || 1;
    this.q = 0; this.nodes = []; this.transport = transport; this.masterInfo = null;
    this.autonomousIdle = false;
    this.handlers = {
      connect: (event) => this.log("STATE", "BLE", JSON.stringify(event.detail)),
      message: (event) => this.receive(event.detail),
      disconnect: (event) => {
        if (this.autonomousActive) {
          this.detachAfterHandoff(this.pending, event.detail.reason);
          return;
        }
        this.nodes = this.nodes.map((node) => ({ ...node, online: false }));
        this.fail(new Error(event.detail.reason), "disconnected");
        emit(this, "nodes", { nodes: this.nodes }); emit(this, "disconnect", event.detail);
      },
      error: (event) => {
        if (this.autonomousActive) {
          const { error, code } = event.detail;
          if (code === "BAD_JSON" || code === "STDOUT_OVERFLOW") {
            this.log("ERROR", code, error.message);
          } else {
            this.detachAfterHandoff(this.pending, error.message);
          }
          return;
        }
        this.fail(event.detail.error, "fault", event.detail);
      },
      inputcredit: (event) => {
        if (event.detail.session === this.session && ["handshaking", "ready", "sending", "running", "stopping"].includes(this.state)) this.lastReply = Date.now();
      },
      log: (event) => this.log(event.detail.direction || "RX", event.detail.event || "print", event.detail.message),
      hubstatus: (event) => {
        if (event.detail.batteryLow) this.log("ERROR", "battery", "Hub báo pin yếu.");
        if (!event.detail.running && ["handshaking", "ready", "sending", "running", "stopping", "autonomous"].includes(this.state)) this.fail(new Error("Chương trình Pybricks đã dừng. Bấm Chạy master / Nhận READY để chạy lại chương trình đã nạp."), "fault", { code: "PROGRAM_STOPPED" });
        // BLE status notifications can still arrive when the browser delays timers.
        // Use them to trigger the same checked PING, never as proof of a reply.
        if (event.detail.running && this.masterInfo && Date.now() - this.lastPingAt >= this.heartbeatMs) this.heartbeat();
      },
    };
    for (const [type, handler] of Object.entries(this.handlers)) transport.addEventListener(type, handler);
    this.setState("connecting", "Đang chọn và kết nối SPIKE…");
    try {
      await transport.connect();
      this.sessionEstablished = false;
      this.setState("connected", transport.hubRunning === false
        ? "Bluetooth đã kết nối. Bấm Chạy master / Nhận READY để khởi động chương trình đã nạp."
        : "Bluetooth đã kết nối. Bấm Chạy master / Nhận READY để kiểm tra chương trình.");
      return { connected: true };
    } catch (error) {
      this.fail(error);
      await this.disconnect();
      this.setState("fault", error.message);
      throw error;
    }
  }
  async prepareMaster() {
    if (!this.prepareEnabled) throw new Error("Kết nối Bluetooth trước khi chạy master; chờ thao tác hiện tại hoàn tất.");
    const transport = this.transport;
    clearInterval(this.timer); this.timer = null;
    this.cancelPending(new Error("Bắt đầu phiên master mới"));
    this.session = (crypto.getRandomValues(new Uint32Array(1))[0] & SPIKE_MAX_WIRE_ID) || 1;
    this.q = 0; this.lastCommandQ = 0; this.nodes = []; this.heartbeats = new Map(); this.heartbeatQueued = false;
    this.pongRttMs = null; this.maxPongRttMs = null;
    this.sessionEstablished = false;
    this.masterInfo = null;
    this.autonomousIdle = false;
    emit(this, "nodes", { nodes: [] });
    try {
      this.setState("starting", "Đang khởi động/kiểm tra master đã nạp trên hub…");
      if (transport.hubRunning === false) {
        if (!transport.startProgram) throw new Error("Chạy master bằng nút hub, rồi bấm Nhận READY.");
        await transport.startProgram();
      }
      if (this.transport !== transport || !transport.connected) throw new Error("Bluetooth đã ngắt khi chuẩn bị master.");
      if (transport.hubRunning === false) throw new Error("Master chưa chạy. Kiểm tra file đã nạp và slot đang chọn trên hub.");
      this.setState("handshaking", "Đang gửi HELLO và chờ READY; các nút test còn khóa.");
      this.lastReply = Date.now();
      this.lastPingAt = this.lastReply;
      this.sessionEstablished = true;
      this.timer = setInterval(() => this.heartbeat(), this.timings.heartbeatMs);
      return await this.request("HELLO", { expected: this.expected, team: this.team, channel: this.channel, pongCredit: 1 }, this.timings.handshakeMs, "READY");
    } catch (error) {
      if (this.transport === transport && transport.connected) this.fail(error);
      throw error;
    }
  }
  log(direction, event, message, extra = {}) { this.logger?.add({ direction, event, message, ...extra }); }
  async prepareAutonomousLaunch(reconnect) {
    if (!this.connected) await reconnect();
    if (!this.actionEnabled) await this.prepareMaster();
  }
  nextSequence() {
    if (this.q >= SPIKE_MAX_WIRE_ID) {
      const error = new Error("Đã hết mã lệnh của phiên. Ngắt kết nối rồi kết nối lại.");
      this.fail(error);
      throw error;
    }
    return ++this.q;
  }
  request(type, fields, timeoutMs, response = "DONE", priority = false) {
    if (this.pending) throw new Error("Đang chờ lệnh trước hoàn thành.");
    const q = this.nextSequence();
    this.lastCommandQ = q;
    const message = { v: SPIKE_PROTOCOL, s: this.session, q, t: type, ...fields };
    const transport = this.transport;
    const starting = type === "RUN" || type === "RUN_LOCAL";
    return new Promise((resolve, reject) => {
      this.pending = { q, type, response, resolve, reject, started: performance.now(), ack: false, targets: fields.targets?.slice(),
        passive: fields.passive === 1, timeoutMs: starting ? fields.ms : timeoutMs,
        timer: setTimeout(() => this.fail(new Error(`Quá hạn ${starting ? "gửi/ACK chuẩn bị" : response} cho ${type}.`)), starting ? this.timings.sendMs + this.timings.prepareMs : timeoutMs) };
      this.log("TX", type, JSON.stringify(message), { sequenceId: q });
      transport.send(message, { priority }).then(() => {
        const pending = this.pending;
        if (starting && this.transport === transport && this.session === message.s && pending?.q === q && !pending.ack) {
          clearTimeout(pending.timer);
          pending.timer = setTimeout(() => this.fail(new Error(`Quá hạn ACK chuẩn bị cho ${type}.`)), this.timings.prepareMs);
        }
      }).catch((error) => { if (transport.connected && this.transport === transport && this.session === message.s && this.pending?.q === q) this.fail(error); });
    });
  }
  sendAction({ opcode, label = "Chạy cảnh", timeoutMs = 30000, targets = [0], port = 0, speed = 120, angle = 45, motors = null,
    autonomous = false }) {
    if (!this.actionEnabled) throw new Error("Hệ thống chưa sẵn sàng.");
    validateTargets(targets);
    if (!Number.isInteger(opcode) || !((opcode >= 1 && opcode <= 89) || [101, 102, 103].includes(opcode))) throw new Error("Mã cảnh không hợp lệ.");
    if (autonomous && (!this.masterInfo?.autonomousOps?.includes(opcode) ||
        targets.length !== 2 || !targets.includes(0) || !targets.includes(1) || motors !== null)) {
      throw new Error("Cảnh tự chủ cần master hỗ trợ và cả hai hub tham gia.");
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > SPIKE_MAX_ACTION_MS) throw new Error("Thời hạn phải từ 1 đến 600 giây.");
    const hubMax = this.masterInfo?.maxActionMs ?? LEGACY_MAX_ACTION_MS;
    if (timeoutMs > hubMax) {
      throw new Error(`Bộ chương trình hub hiện chỉ hỗ trợ ${hubMax / 1000} giây. Nạp lại file mới cho các hub tham gia rồi kết nối lại.`);
    }
    if (!Number.isInteger(port) || port < 0 || port > 5 || !Number.isInteger(speed) || speed < 30 || speed > 600 || !Number.isInteger(angle) || !angle || Math.abs(angle) > 720) throw new Error("Thông số motor không hợp lệ.");
    const missing = targets.filter((id) => !this.nodes.some((node) => node.id === id && node.online));
    if (missing.length) throw new Error(`Não chưa trực tuyến: ${missing.join(", ")}`);
    if (motors !== null) {
      if (!this.masterInfo?.perHubMotor) throw new Error("Nạp master mới có hỗ trợ thử motor riêng từng não, rồi kết nối / nhận READY lại.");
      if (opcode !== 103 || !Array.isArray(motors) || motors.length !== targets.length) throw new Error("Danh sách motor phải khớp các não được chọn.");
      const ids = new Set();
      for (const motor of motors) {
        if (!Array.isArray(motor) || motor.length !== 4 || motor.some((value) => !Number.isInteger(value)) || !targets.includes(motor[0]) || ids.has(motor[0]) ||
            motor[1] < 0 || motor[1] > 5 || motor[2] < 30 || motor[2] > 600 || !motor[3] || Math.abs(motor[3]) > 720) throw new Error("Cổng / tốc độ / góc của từng não không hợp lệ.");
        ids.add(motor[0]);
        const node = this.nodes.find((item) => item.id === motor[0]);
        if (!(node.motorMask & (1 << motor[1]))) throw new Error(`Não ${motor[0]} chưa có motor cổng ${"ABCDEF"[motor[1]]}. Khai báo cổng khi tải file và nạp lại đúng hub.`);
      }
    }
    this.label = label; this.setState("sending", `Chuẩn bị “${label}” trên não ${targets.join(", ")}…`);
    const fields = { op: opcode, targets, port, speed, angle, ms: timeoutMs, ...(motors !== null ? { motors } : {}) };
    if (autonomous) {
      this.autonomousIdle = false;
      clearInterval(this.timer); this.timer = null;
      const mode = this.masterInfo.passiveAutonomous ? { passive: 1 } : {};
      return this.request("RUN_LOCAL", { ...fields, ...mode }, this.timings.prepareMs, "ACK");
    }
    if (this.autonomousIdle) {
      // A supervised run needs the usual watchdog once its command starts.
      this.autonomousIdle = false;
      this.lastReply = Date.now();
      this.timer = setInterval(() => this.heartbeat(), this.heartbeatMs);
    }
    return this.request("RUN", fields, this.timings.prepareMs + timeoutMs);
  }
  emergencyStop() {
    if (!this.stopEnabled) throw new Error("Master chưa vào phiên điều khiển để gửi dừng.");
    this.autonomousIdle = false;
    clearInterval(this.timer); this.timer = null;
    this.transport.clearNormalQueue?.();
    this.cancelPending(new Error("Action bị hủy bởi STOP_ALL"));
    this.setState("stopping", "Đang chờ các não xác nhận dừng…");
    return this.request("STOP", {}, 4000, "DONE", true);
  }
  receive(message) {
    if (message?.v !== SPIKE_PROTOCOL || message.s !== this.session || !Number.isInteger(message.q) || message.q < 0 || message.q > SPIKE_MAX_WIRE_ID) return;
    this.log("RX", message.t, JSON.stringify(message), { sequenceId: message.q });
    if (message.t === "PONG" && this.heartbeats?.has(message.q)) {
      this.pongRttMs = Math.max(0, Math.round(performance.now() - this.heartbeats.get(message.q)));
      this.maxPongRttMs = Math.max(this.maxPongRttMs ?? 0, this.pongRttMs);
      this.heartbeats.delete(message.q); this.lastReply = Date.now();
    }
    if (message.t === "STATUS" && Array.isArray(message.nodes)) {
      this.nodes = message.nodes;
      emit(this, "nodes", { nodes: this.nodes });
      const pending = this.pending;
      // The passive master resumes STATUS after the scene ends. Match both the
      // launch sequence and every participant before recovering a lost DONE.
      if (!this.autonomousActive || pending.q !== message.q) return;
      const complete = pending.targets?.length && pending.targets.every(id => message.nodes.some(node =>
        node.id === id && node.online === true && node.state === "done" && node.error === 0));
      if (!complete) return;
      this.log("STATE", "DONE_FROM_STATUS", `Các não xác nhận đã hoàn thành cảnh số ${pending.q}.`);
      message = { ...message, t: "DONE" };
    }
    if (message.t === "ERROR") {
      if (message.q < this.lastCommandQ && message.fatal !== true) return;
      this.fail(new Error(message.message || "Hub báo lỗi"), "fault", { code: "HUB_ERROR" }); return;
    }
    const pending = this.pending;
    if (!pending || pending.q !== message.q) return;
    if (pending.type === "RUN_LOCAL" && message.t === "ACK") {
      if (pending.ack) return;
      if (message.autonomous !== 1) {
        this.fail(new Error("Hub chưa xác nhận chế độ tự chủ. Kiểm tra robot tại chỗ."));
        return;
      }
      if (pending.passive && message.passive === 1) {
        pending.ack = true;
        pending.response = "DONE";
        clearTimeout(pending.timer);
        pending.timer = setTimeout(() => this.finishAutonomousWithoutStatus(pending), pending.timeoutMs + 4000);
        this.setState("autonomous", "Hai hub tự chạy. Có thể dừng robot từ web hoặc bằng trái + phải trên Hub 1.");
        emit(this, "ack", { type: "action", sequenceId: message.q });
      } else {
        this.detachAfterHandoff(pending);
      }
      return;
    }
    if (message.t === "ACK" && pending.type === "RUN" && !pending.ack) {
      pending.ack = true;
      clearTimeout(pending.timer);
      pending.timer = setTimeout(() => this.fail(new Error(`Quá hạn DONE cho RUN sau ${pending.timeoutMs / 1000} giây. Hệ thống đã khóa lệnh.`)), pending.timeoutMs);
      this.setState("running", `Các não đã chuẩn bị; đang chạy “${this.label}”…`);
      emit(this, "ack", { type: "action", sequenceId: message.q });
    }
    if (message.t !== pending.response) return;
    if (pending.type === "HELLO") {
      const maxActionMs = Number.isInteger(message.maxActionMs) && message.maxActionMs >= 1000
        ? Math.min(message.maxActionMs, SPIKE_MAX_ACTION_MS) : LEGACY_MAX_ACTION_MS;
      this.masterInfo = { inputLease: message.hostInputLease === 1, stdinFlow: message.stdinFlow === 1,
        speakerStop: message.speakerStop === 1, perHubMotor: message.perHubMotor === 1,
        build: message.masterBuild || null, maxActionMs,
        hostLeaseMs: Number.isInteger(message.hostLeaseMs) && message.hostLeaseMs >= 1800 && message.hostLeaseMs <= 3000 ? message.hostLeaseMs : null,
        heartbeatMs: message.pongCredit === 1 && message.heartbeatMs === 800 && message.hostLeaseMs === 3000 ? 800 : null,
        passiveAutonomous: message.passiveAutonomous === 1,
        autonomousOps: Array.isArray(message.autonomousOps) ? message.autonomousOps.filter(op => Number.isInteger(op) && op >= 1 && op <= 89) : [] };
      if (this.transport.requiresInputLease && (!this.masterInfo.inputLease || !this.masterInfo.stdinFlow)) {
        this.fail(new Error(`Hub đang chạy master cũ, chưa có bản sửa watchdog. Ngắt web, nạp và chạy file master mới bằng Pybricks Code ở slot ${this.transport.hubStatus?.selectedSlot ?? "đang chọn"}, ngắt Pybricks Code rồi kết nối lại.`));
        return;
      }
    }
    if (pending.type === "RUN" && !pending.ack) { this.fail(new Error("Hub gửi DONE trước ACK")); return; }
    clearTimeout(pending.timer); this.pending = null; this.lastReply = Date.now();
    // AUTONOMOUS_2 releases the host lease at launch. After its confirmed
    // finish, both hubs can wait without periodic GATT writes from the web.
    this.autonomousIdle = pending.type === "RUN_LOCAL" && pending.ack && pending.passive;
    const stopped = message.stopped === true;
    const status = pending.type === "HELLO" ? "Chương trình và các não yêu cầu đã sẵn sàng."
      : stopped ? "Các não đã xác nhận dừng." : "Các não đã hoàn thành.";
    this.setState("ready", status);
    if (pending.type === "HELLO") { clearInterval(this.timer); this.timer = null; }
    if (!this.timer && !this.autonomousIdle) this.timer = setInterval(() => this.heartbeat(), this.heartbeatMs);
    pending.resolve({ sequenceId: pending.q, latencyMs: performance.now() - pending.started, ...(stopped ? { stopped } : {}) });
    emit(this, "done", { type: pending.type, sequenceId: pending.q });
  }
  heartbeat() {
    if (this.autonomousIdle || this.pending?.type === "RUN_LOCAL") return;
    if (!this.connected || !["handshaking", "ready", "sending", "running", "stopping"].includes(this.state)) return;
    const now = Date.now();
    if (now - this.lastReply > this.watchdogMs) { this.fail(new Error("Mất phản hồi não chính. Các não sẽ tự dừng khi hết tín hiệu."), "fault", { code: "HEARTBEAT_TIMEOUT" }); return; }
    if (this.heartbeatQueued) return;
    let q;
    try { q = this.nextSequence(); } catch { return; }
    this.heartbeatQueued = true;
    this.lastPingAt = now;
    const transport = this.transport, session = this.session;
    this.heartbeats ??= new Map(); this.heartbeats.set(q, performance.now());
    if (this.heartbeats.size > 16) this.heartbeats.delete(this.heartbeats.keys().next().value);
    const ping = { v: 1, s: session, q, t: "PING" };
    this.log("TX", "PING", JSON.stringify(ping), { sequenceId: q });
    transport.send(ping).catch((error) => {
      if (transport.connected && this.transport === transport && this.session === session) this.fail(error);
    }).finally(() => { if (this.transport === transport && this.session === session) this.heartbeatQueued = false; });
  }
  finishAutonomousWithoutStatus(pending) {
    if (this.pending !== pending || !this.autonomousActive) return;
    clearTimeout(pending.timer);
    this.pending = null;
    this.setState("connected", "Chưa nhận xác nhận kết thúc. Kiểm tra robot rồi bấm Nhận READY.");
    pending.resolve({ sequenceId: pending.q, handedOff: true });
  }
  checkAutonomousReady() {
    if (!this.connected || !this.autonomousActive) throw new Error("Phiên chạy tự chủ đã kết thúc. Kiểm tra trạng thái kết nối.");
    this.finishAutonomousWithoutStatus(this.pending);
    // A fresh HELLO cannot start a scene. The autonomous master rejects it
    // while the previous scene is still active.
    return this.prepareMaster();
  }
  detachAfterHandoff(pending, reason) {
    clearTimeout(pending.timer);
    this.pending = null;
    const transport = this.transport;
    for (const [type, handler] of Object.entries(this.handlers)) transport.removeEventListener(type, handler);
    this.transport = null;
    this.nodes = [];
    this.sessionEstablished = false;
    this.heartbeatQueued = false;
    if (reason) this.log("STATE", "AUTONOMOUS_LINK_LOST", reason);
    this.setState("autonomous", "Hai hub tự chạy. Khi cần dừng robot, nhấn đồng thời trái và phải trên Hub 1.");
    if (!pending.ack) emit(this, "ack", { type: "action", sequenceId: pending.q });
    // ACK proves the hub processed the complete command, including if the
    // native write promise has not settled yet. Do not send or retry anything.
    Promise.resolve(transport.disconnect()).catch(error => this.log("ERROR", "BLE_CLOSE", error.message));
    pending.resolve({ sequenceId: pending.q, handedOff: true });
  }
  cancelPending(error) { if (!this.pending) return; clearTimeout(this.pending.timer); const pending = this.pending; this.pending = null; pending.reject(error); }
  fail(error, state = "fault", { code, command, expectedCredit, wire } = {}) {
    if (state === "fault" && this.state === "fault") return;
    const phase = this.state, pending = this.pending;
    clearInterval(this.timer); this.timer = null;
    this.cancelPending(error); this.transport?.clearNormalQueue?.("Hủy do lỗi kết nối");
    this.setState(state, error.message); this.log("ERROR", state, error.message);
    emit(this, "fault", { message: error.message, phase, command: command ?? pending?.type,
      sequence: pending?.q ?? this.q, code: code ?? (state === "disconnected" ? "BLE_DISCONNECTED" : "SPIKE_FAULT"), expectedCredit, wire });
    // Stop renewing the hub lease; firmware independently stops all participants.
  }
  async disconnect() {
    if (this.autonomousActive) {
      this.detachAfterHandoff(this.pending, "Người vận hành ngắt Bluetooth.");
      return;
    }
    clearInterval(this.timer); this.timer = null;
    this.cancelPending(new Error("Đã ngắt kết nối"));
    const transport = this.transport;
    if (transport) {
      for (const [type, handler] of Object.entries(this.handlers ?? {})) transport.removeEventListener(type, handler);
      await transport.disconnect();
    }
    this.transport = null; this.nodes = []; this.heartbeats = new Map(); this.heartbeatQueued = false;
    this.sessionEstablished = false;
    this.setState("disconnected", "Đã ngắt kết nối. Kết nối Bluetooth rồi chạy master / nhận READY.");
    emit(this, "nodes", { nodes: [] });
  }
  get watchdogMs() {
    const hostLeaseMs = this.masterInfo?.hostLeaseMs;
    return hostLeaseMs ? Math.max(this.timings.watchdogMs, hostLeaseMs + this.timings.heartbeatMs) : this.timings.watchdogMs;
  }

  get heartbeatMs() { return this.masterInfo?.heartbeatMs ?? this.timings.heartbeatMs; }

  getDiagnostics() { return { state: this.state, session: this.session, sequence: this.q, heartbeatAgeMs: Date.now() - this.lastReply, watchdogMs: this.watchdogMs, heartbeatMs: this.heartbeatMs, pongRttMs: this.pongRttMs, maxPongRttMs: this.maxPongRttMs, radio: this.nodes.filter(node => node.id > 0 && Number.isInteger(node.rssi)).map(node => ({ id: node.id, rssi: node.rssi, age_ms: node.radioAgeMs ?? null })), lastPingAgeMs: Date.now() - this.lastPingAt, heartbeatQueued: this.heartbeatQueued === true, expected: this.expected, master: this.masterInfo, ...this.transport?.getDiagnostics?.() }; }
}
