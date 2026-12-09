export const PYBRICKS_SERVICE = "c5f50001-8280-46da-89f4-6d8051e4aeef";
export const PYBRICKS_COMMAND = "c5f50002-8280-46da-89f4-6d8051e4aeef";
export const PYBRICKS_CAPABILITIES = "c5f50003-8280-46da-89f4-6d8051e4aeef";
const emit = (target, type, detail) => target.dispatchEvent(new CustomEvent(type, { detail }));
const STDIN_PACKET_BYTES = 20;
const STDIN_GAP_MS = 20;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Recognize the flat header before the nodes array, even if the array was
// truncated. Commands and acknowledgements never match this telemetry shape.
const STATUS_HEADER = /^@HR \{((?:\s*"(?:s|q|v)"\s*:\s*\d+\s*,|\s*"t"\s*:\s*"STATUS"\s*,){2,4})\s*"nodes"\s*:\s*\[/;
const INPUT_PREFIX = /^@HR \{\s*"n"\s*:\s*\d{1,5}\s*,\s*"t"\s*:\s*"INPUT"\s*,\s*"s"\s*(?::\s*\d*)?\s*$/;

// Pybricks profile >= 1.3: command 6 writes stdin; event 1 carries stdout.
export class SpikeTransport extends EventTarget {
  constructor({ statusTimeoutMs = 3000, inputTimeoutMs = 1200, writeTimeoutMs = 1800, selectedDevice = null } = {}) {
    super();
    this.connected = false;
    this.requiresInputLease = true;
    this.device = null;
    this.selectedDevice = selectedDevice;
    this.characteristic = null;
    this.maxWrite = 20;
    this.hubMaxWrite = null;
    this.hubRunning = null;
    this.hubStatus = null;
    this.statusTimeoutMs = statusTimeoutMs;
    this.gattProperties = null;
    this.inputTimeoutMs = inputTimeoutMs;
    this.writeTimeoutMs = writeTimeoutMs;
    this.activeWrite = null;
    this.lastWrite = null;
    this.compactPing = false;
    this.pongCredit = false;
    this.sentBytes = 0;
    this.helloEndCount = null;
    this.helloSession = null;
    this.stdinFlow = false;
    this.flowSession = null;
    this.inputBase = 0;
    this.hubInputCount = 0;
    this.lastInput = null;
    this.queue = [];
    this.priority = [];
    this.draining = false;
    this.decoder = new TextDecoder();
    this.buffer = "";
    this.lastStdoutAt = null;
    this.droppedStatus = 0;
    this.onNotification = (event) => this.receive(event.target.value);
    this.onDisconnect = () => this.closed("SPIKE đã mất kết nối Bluetooth");
  }

  async connect() {
    if (!globalThis.isSecureContext) throw new Error("Kết nối SPIKE cần localhost hoặc HTTPS.");
    if (!globalThis.navigator?.bluetooth) throw new Error("Hãy dùng Chrome/Edge hỗ trợ Web Bluetooth trên máy vận hành.");
    // requestDevice must run directly from the user's click, before another await.
    this.device = this.selectedDevice ?? await navigator.bluetooth.requestDevice({
      filters: [{ services: [PYBRICKS_SERVICE] }], optionalServices: ["device_information"],
    });
    this.selectedDevice = this.device;
    this.device.addEventListener("gattserverdisconnected", this.onDisconnect);
    try {
      const server = await this.device.gatt.connect();
      const info = await server.getPrimaryService("device_information");
      const version = await (await info.getCharacteristic("software_revision_string")).readValue();
      this.profile = new TextDecoder().decode(version);
      const parts = this.profile.split(".").map(Number);
      if (!Number.isInteger(parts[0]) || parts[0] < 1 || (parts[0] === 1 && parts[1] < 3)) {
        throw new Error(`Pybricks profile ${this.profile} quá cũ. Cài Pybricks 4.0 stable và nạp bộ chương trình mới.`);
      }
      const firmware = await (await info.getCharacteristic("firmware_revision_string")).readValue();
      this.firmware = new TextDecoder().decode(firmware);
      const service = await server.getPrimaryService(PYBRICKS_SERVICE);
      const caps = await (await service.getCharacteristic(PYBRICKS_CAPABILITIES)).readValue();
      this.hubMaxWrite = caps.getUint16(0, true);
      // Capabilities describe the ATT packet, NOT free stdin space. Prime has
      // a 64-byte ring buffer (63 usable). A large MTU must not enlarge stdin
      // writes. Small paced packets also avoid unsupported GATT long writes.
      this.maxWrite = Math.min(STDIN_PACKET_BYTES, this.hubMaxWrite);
      if (this.maxWrite < 2) throw new Error("Hub báo kích thước gói không hợp lệ.");
      this.characteristic = await service.getCharacteristic(PYBRICKS_COMMAND);
      const properties = this.characteristic.properties;
      this.gattProperties = { write: properties.write, notify: properties.notify,
        writeWithoutResponse: properties.writeWithoutResponse };
      if (!properties.write || !properties.notify) throw new Error("Characteristic Pybricks không hỗ trợ write/notify. Xóa thiết bị Bluetooth đã ghép trong Windows, tắt/bật hub rồi chọn lại.");
      this.characteristic.addEventListener("characteristicvaluechanged", this.onNotification);
      await this.characteristic.startNotifications();
      // startNotifications() acknowledges subscription, not delivery of the
      // first firmware status. Wait for it before writing the first HELLO.
      await this.waitForHubStatus();
      if (!this.device.gatt.connected) throw new Error("Hub đã ngắt trong lúc kết nối.");
      this.connected = true;
      emit(this, "connect", { name: this.device.name, ...this.getDiagnostics() });
    } catch (error) {
      await this.disconnect();
      throw error;
    }
  }

  waitForHubStatus() {
    if (this.hubRunning !== null) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const device = this.device;
      const cleanup = () => {
        clearTimeout(timer);
        this.removeEventListener("hubstatus", status);
        device.removeEventListener("gattserverdisconnected", disconnected);
      };
      const status = () => { cleanup(); resolve(); };
      const disconnected = () => { cleanup(); reject(new Error("Hub đã ngắt trước khi gửi trạng thái Bluetooth.")); };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error("Không nhận được trạng thái hub qua Bluetooth sau 3 giây; chưa gửi HELLO. Đóng các tab Pybricks Code, tắt/bật hub, chạy master rồi kết nối lại."));
      }, this.statusTimeoutMs);
      this.addEventListener("hubstatus", status);
      device.addEventListener("gattserverdisconnected", disconnected);
    });
  }

  async startProgram() {
    if (!this.connected || !this.characteristic) throw new Error("Kết nối Bluetooth trước khi chạy master.");
    if (this.hubRunning === true) return;
    if (this.draining || this.queue.length || this.priority.length) throw new Error("Chờ gửi dữ liệu xong trước khi chạy master.");
    const slot = this.hubStatus?.selectedSlot;
    const packet = slot === null || slot === undefined ? new Uint8Array([1]) : new Uint8Array([1, slot]);
    emit(this, "log", { direction: "TX", event: "START_PROGRAM", message: `Khởi động chương trình đã nạp${slot === null || slot === undefined ? "" : ` ở slot ${slot}`}.` });
    await this.characteristic.writeValueWithResponse(packet);
    if (!this.connected) throw new Error("Bluetooth đã ngắt khi khởi động master.");
    if (this.hubRunning !== true) {
      await new Promise((resolve, reject) => {
        const cleanup = () => { clearTimeout(timer); this.removeEventListener("hubstatus", status); this.removeEventListener("disconnect", disconnected); };
        const status = () => { if (this.hubRunning) { cleanup(); resolve(); } };
        const disconnected = () => { cleanup(); reject(new Error("Bluetooth đã ngắt khi khởi động master.")); };
        const timer = setTimeout(() => { cleanup(); reject(new Error("Hub chưa báo chương trình chạy. Kiểm tra file đã nạp và slot đang chọn; có thể chạy bằng nút hub rồi bấm Nhận READY.")); }, 5000);
        this.addEventListener("hubstatus", status); this.addEventListener("disconnect", disconnected);
      });
    }
    // Firmware marks running before Python hardware initialization has finished.
    await pause(300);
  }

  receive(value) {
    const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    if (bytes[0] === 0 && bytes.length >= 5) {
      const flags = value.getUint32(1, true);
      this.hubRunning = Boolean(flags & (1 << 6));
      this.hubStatus = { running: this.hubRunning, flags,
        programId: bytes.length >= 6 ? bytes[5] : null,
        selectedSlot: bytes.length >= 7 ? bytes[6] : null,
        batteryLow: Boolean(flags & 3) };
      emit(this, "log", { direction: "STATE", event: "HUB_STATUS", message: JSON.stringify(this.hubStatus) });
      emit(this, "hubstatus", this.hubStatus);
      return;
    }
    if (bytes[0] !== 1) return;
    this.lastStdoutAt = Date.now();
    this.buffer += this.decoder.decode(bytes.subarray(1), { stream: true });
    if (this.buffer.length > 8192) {
      const line = this.buffer;
      this.buffer = "";
      this.invalidStdout("STDOUT_OVERFLOW", "Phản hồi SPIKE quá dài", line);
      return;
    }
    let index;
    while ((index = this.buffer.indexOf("\n")) >= 0) {
      let line = this.buffer.slice(0, index).trim();
      this.buffer = this.buffer.slice(index + 1);
      if (!line) continue;
      // User print/debug output is allowed; protocol messages have a fixed prefix.
      if (!line.startsWith("@HR ")) { emit(this, "log", { message: line }); continue; }
      const nextFrame = line.indexOf("@HR ", 4);
      if (nextFrame > 0 && (this.discardBrokenStatus(line.slice(0, nextFrame)) || this.discardBrokenInput(line.slice(0, nextFrame)))) {
        // A truncated telemetry line can be followed by a complete INPUT or
        // control frame. Parse that frame normally, preserving its session.
        line = line.slice(nextFrame);
      }
      let message;
      try { message = JSON.parse(line.slice(4)); } catch { /* handled below */ }
      if (!message || typeof message !== "object" || Array.isArray(message)) {
        if (this.discardBrokenStatus(line)) continue;
        this.invalidStdout("BAD_JSON", "Phản hồi JSON của SPIKE không hợp lệ", line);
        continue;
      }
      if (this.helloSession != null && Number.isInteger(message.s) && message.s !== this.helloSession) continue;
      if (message.v === 1 && message.t === "INPUT" && Number.isInteger(message.n) && message.n >= 0 && message.n <= 65535) {
        this.lastInput = message;
        if (this.stdinFlow && message.s === this.flowSession) {
          const advance = (message.n - this.hubInputCount) & 65535;
          if (advance > 0 && advance < 32768) {
            this.hubInputCount = message.n;
            emit(this, "inputcredit", { session: message.s, count: message.n });
          }
        }
        continue;
      }
      if (message.v === 1 && message.t === "READY" && message.s === this.helloSession && message.stdinFlow === 1 && this.helloEndCount !== null &&
        [message.inputCount, message.helloInputCount].every((n) => Number.isInteger(n) && n >= 0 && n <= 65535)) {
        this.stdinFlow = true;
        this.compactPing = message.compactPing === 1;
        this.pongCredit = message.pongCredit === 1;
        this.flowSession = message.s;
        this.inputBase = (message.helloInputCount - this.helloEndCount) & 65535;
        this.hubInputCount = this.lastInput?.s === message.s ? this.lastInput.n : message.inputCount;
        emit(this, "inputcredit", { session: message.s, count: this.hubInputCount });
        emit(this, "log", { direction: "STATE", event: "STDIN_FLOW", message: "Hub xác nhận từng gói stdin; web chờ hub đọc xong trước khi gửi tiếp." });
      }
      // A negotiated PONG can acknowledge the consumed stdin bytes too.
      // Duplicated counts still grant no credit and renew no liveness.
      if (this.pongCredit && this.stdinFlow && message.v === 1 && message.t === "PONG" && message.s === this.flowSession &&
          Number.isInteger(message.q) && message.q > 0 && message.q <= 1073741823 &&
          Number.isInteger(message.inputCount) && message.inputCount >= 0 && message.inputCount <= 65535) {
        const advance = (message.inputCount - this.hubInputCount) & 65535;
        const outstanding = (this.inputBase + this.sentBytes - this.hubInputCount) & 65535;
        if (advance > 0 && advance <= outstanding && outstanding < 32768) {
          this.hubInputCount = message.inputCount;
          emit(this, "inputcredit", { session: message.s, count: message.inputCount });
        }
      }
      emit(this, "message", message);
    }
  }

  discardBrokenInput(line) {
    if (this.helloSession == null || !INPUT_PREFIX.test(line)) return false;
    // A truncated credit is discarded, never used to advance the send count.
    emit(this, "log", { direction: "RX", event: "INPUT_DROPPED", message: line.slice(0, 420) });
    return true;
  }

  discardBrokenStatus(line) {
    const match = STATUS_HEADER.exec(line);
    // If another frame header is present the line may contain control data.
    if (!match || this.helloSession == null || line.includes("@HR ", 4)) return false;
    let header;
    try { header = JSON.parse(`{${match[1].slice(0, -1)}}`); } catch { return false; }
    if (header.t !== "STATUS" || !Number.isInteger(header.s) || header.s <= 0 || header.s > 1073741823) return false;
    const stale = header.s !== this.helloSession;
    this.droppedStatus += 1;
    emit(this, "log", { direction: "RX", event: stale ? "STALE_STATUS_DROPPED" : "STATUS_DROPPED",
      message: line.slice(0, 420) });
    return true;
  }

  invalidStdout(code, message, line) {
    const wire = line.startsWith("@HR ") ? line.slice(0, 420) : "";
    emit(this, "log", { direction: "RX", event: code, message: wire || `Dòng stdout dài ${line.length} ký tự.` });
    emit(this, "error", { error: new Error(message), code, wire });
  }

  send(message, { priority = false } = {}) {
    if (!this.connected) return Promise.reject(new Error("SPIKE chưa kết nối"));
    // Enable only after a matching READY advertises support. Session and
    // sequence fit one 19-byte payload including newline. RUN/STOP stay JSON.
    const compact = this.compactPing && this.stdinFlow && message.v === 1 && message.t === "PING" &&
      message.s === this.flowSession && Number.isInteger(message.q) && message.q > 0 && message.q <= 1073741823;
    const line = compact ? `@P${message.s.toString(16).padStart(8, "0")}${message.q.toString(16).padStart(8, "0")}\n`
      : `${JSON.stringify(message)}\n`;
    const bytes = new TextEncoder().encode(line);
    if (bytes.length > 512) return Promise.reject(new Error("Lệnh SPIKE quá dài"));
    return new Promise((resolve, reject) => {
      (priority ? this.priority : this.queue).push({ type: message.t, session: message.s, bytes, resolve, reject });
      this.drain();
    });
  }

  clearNormalQueue(reason = "Hủy bởi STOP_ALL") {
    for (const item of this.queue.splice(0)) item.reject(new Error(reason));
  }

  waitForInput(expected) {
    // The counter wraps at 16 bits; at most one 19-byte fragment is outstanding.
    const consumed = () => ((this.hubInputCount - expected) & 65535) < 32768;
    if (consumed()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        this.removeEventListener("inputcredit", credit);
        this.removeEventListener("disconnect", disconnected);
      };
      const credit = () => { if (consumed()) { cleanup(); resolve(); } };
      const disconnected = () => { cleanup(); reject(new Error("SPIKE đã ngắt khi chờ hub đọc stdin.")); };
      const timer = setTimeout(() => {
        cleanup();
        const error = new Error("Hub chưa xác nhận đọc gói stdin; đã dừng gửi để tránh đầy bộ đệm.");
        error.code = "STDIN_CREDIT_TIMEOUT";
        error.expectedCredit = expected;
        reject(error);
      }, this.inputTimeoutMs);
      this.addEventListener("inputcredit", credit);
      this.addEventListener("disconnect", disconnected);
    });
  }

  async writePacket(packet, type, offset) {
    this.activeWrite = { type, offset, size: packet.length, startedAt: Date.now() };
    const started = performance.now();
    const write = { type, offset, size: packet.length,
      expectedCredit: this.stdinFlow ? (this.inputBase + this.sentBytes) & 65535 : null };
    let outcome = "complete";
    let timer;
    try {
      await Promise.race([
        this.characteristic.writeValueWithResponse(packet),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            const error = new Error("Bluetooth chưa hoàn tất thao tác ghi; đã ngừng phiên gửi.");
            error.code = "GATT_WRITE_TIMEOUT";
            reject(error);
          }, this.writeTimeoutMs);
        }),
      ]);
    } catch (error) {
      outcome = error.code === "GATT_WRITE_TIMEOUT" ? "timeout" : "failed";
      throw error;
    } finally {
      clearTimeout(timer);
      this.lastWrite = { ...write, elapsedMs: Math.max(0, Math.round(performance.now() - started)), outcome,
        read: this.hubInputCount, visibility: globalThis.document?.visibilityState ?? "unknown",
        gattConnected: this.device?.gatt?.connected ?? null };
      this.activeWrite = null;
    }
  }

  async drain() {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.connected && (this.priority.length || this.queue.length)) {
        const item = this.priority.shift() ?? this.queue.shift();
        let offset = 0, packetSize = 0;
        try {
          if (item.type === "HELLO") {
            // Re-preparing on a live BLE link can follow an incomplete line
            // from the previous session. Start assembling stdout again here.
            this.buffer = "";
            this.decoder = new TextDecoder();
            this.droppedStatus = 0;
            this.helloEndCount = (this.sentBytes + item.bytes.length) & 65535;
            this.helloSession = item.session;
            this.stdinFlow = false; this.flowSession = null; this.lastInput = null;
            this.compactPing = false;
            this.pongCredit = false;
          }
          // Finish a complete JSON line before the next priority command.
          const payloadSize = Math.min(STDIN_PACKET_BYTES, this.maxWrite) - 1;
          if (payloadSize < 1) throw new Error("Kích thước gói stdin không hợp lệ");
          for (; offset < item.bytes.length; offset += payloadSize) {
            if (!this.connected || !this.characteristic) throw new Error("SPIKE đã ngắt trước khi ghi xong lệnh");
            const chunk = item.bytes.subarray(offset, offset + payloadSize);
            const packet = new Uint8Array(chunk.length + 1);
            packet[0] = 6; packet.set(chunk, 1);
            packetSize = packet.length;
            if (item.type !== "PING") emit(this, "log", { direction: "TX", event: "GATT_WRITE", message: `${item.type}: gói ${packetSize} byte, vị trí ${offset}/${item.bytes.length}; hub cho phép ${this.hubMaxWrite ?? this.maxWrite} byte GATT.` });
            // Notifications may arrive before the GATT Promise resolves.
            // A rejected write ends the whole connection without retrying it.
            this.sentBytes = (this.sentBytes + chunk.length) & 65535;
            await this.writePacket(packet, item.type, offset);
            if (this.stdinFlow) await this.waitForInput((this.inputBase + this.sentBytes) & 65535);
            // Give the hub's 10ms safety/input loop time to drain stdin. Also
            // pace across JSON-line boundaries, including queued heartbeats.
            await pause(STDIN_GAP_MS);
          }
          item.resolve();
        } catch (error) {
          const failure = new Error(`Lỗi ghi ${item.type} qua Bluetooth (${packetSize} byte, vị trí ${offset}/${item.bytes.length}, chương trình ${this.hubRunning === null ? "chưa rõ" : this.hubRunning ? "đang chạy" : "đã dừng"}): ${error.name}: ${error.message}. Đóng các tab Pybricks Code, tắt/bật hub rồi thử lại.`, { cause: error });
          item.reject(failure);
          if (this.connected) {
            emit(this, "error", { error: failure, code: error.code ?? "GATT_WRITE_FAILED", command: item.type, expectedCredit: error.expectedCredit });
            this.closed("Lỗi ghi Bluetooth. Robot sẽ tự dừng khi hết tín hiệu.");
            this.device?.gatt?.disconnect();
          }
        }
      }
    } finally { this.draining = false; }
  }

  closed(reason) {
    const wasConnected = this.connected;
    this.connected = false;
    for (const item of [...this.queue.splice(0), ...this.priority.splice(0)]) item.reject(new Error(reason));
    if (wasConnected) emit(this, "disconnect", { reason });
  }

  async disconnect() {
    this.closed("Đã ngắt kết nối SPIKE");
    this.characteristic?.removeEventListener("characteristicvaluechanged", this.onNotification);
    this.device?.removeEventListener("gattserverdisconnected", this.onDisconnect);
    this.device?.gatt?.disconnect();
    this.device = null; this.characteristic = null;
    this.hubRunning = null;
    this.hubStatus = null;
    this.gattProperties = null;
    this.stdinFlow = false; this.flowSession = null; this.lastInput = null;
    this.compactPing = false; this.lastWrite = null;
    this.pongCredit = false;
    this.sentBytes = 0; this.helloEndCount = null; this.helloSession = null;
    this.buffer = ""; this.decoder = new TextDecoder(); this.lastStdoutAt = null; this.droppedStatus = 0;
  }

  getDiagnostics() { return { transportVersion: 20, hub: this.device?.name, firmware: this.firmware, profile: this.profile, hubMaxWrite: this.hubMaxWrite, maxWrite: this.maxWrite, stdinGapMs: STDIN_GAP_MS, stdinFlow: this.stdinFlow, compactPing: this.compactPing, pongCredit: this.pongCredit, hubRunning: this.hubRunning, hubStatus: this.hubStatus, gattProperties: this.gattProperties, connected: this.connected, queued: this.queue.length + this.priority.length, activeWrite: this.activeWrite, lastWrite: this.lastWrite, sentBytes: this.sentBytes, hubInputCount: this.hubInputCount, droppedStatus: this.droppedStatus, stdoutAgeMs: this.lastStdoutAt === null ? null : Date.now() - this.lastStdoutAt }; }
}
