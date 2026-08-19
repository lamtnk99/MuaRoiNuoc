import {
  FrameParser,
  MessageCounter,
  ProtocolError,
  SequenceCounter,
  buildEmergencyStopPacket,
  buildNumericMailboxPacket,
  bytesToHex,
  decodeFrame,
  packWireValue,
} from "./protocol.js";

export const ControllerState = Object.freeze({
  DISCONNECTED: "disconnected",
  CONNECTING: "connecting",
  TRANSPORT: "transport",
  HANDSHAKING: "handshaking",
  READY: "ready",
  SENDING: "sending",
  RUNNING: "running",
  STOPPING: "stopping",
  FAULT: "fault",
});

function controllerEvent(type, detail = {}) {
  return new CustomEvent(type, { detail });
}

export class Ev3Controller extends EventTarget {
  constructor(config, logger, sequenceCounter = null) {
    super();
    this.config = config;
    this.logger = logger;
    this.state = ControllerState.DISCONNECTED;
    this.stateMessage = "Bật EV3, chạy chương trình chờ rồi kết nối từ Chrome.";
    this.transport = null;
    this.mode = null;
    this.parser = new FrameParser();
    this.messageCounter = new MessageCounter(1);
    this.sequenceCounter = sequenceCounter ?? new SequenceCounter(1);
    this.handshake = null;
    this.pending = null;
    this.heartbeatTimer = null;
    this.heartbeatQueued = false;
    this.lastHeartbeatAckAt = null;
    this.metrics = {
      lastCommand: null,
      lastSequence: null,
      ackLatencyMs: null,
      doneLatencyMs: null,
    };
    this.transportHandlers = null;
  }

  get connected() {
    return Boolean(this.transport?.connected);
  }

  get actionEnabled() {
    return this.state === ControllerState.READY;
  }

  get stopEnabled() {
    return this.connected;
  }

  async connect(transport, mode = "serial") {
    if (this.transport) await this.disconnect();
    this.transport = transport;
    this.mode = mode;
    this.parser.reset();
    this.#bindTransport();
    const connectingMessage = mode === "simulator"
      ? "Đang khởi động mô phỏng…"
      : mode === "serial-com"
        ? "Đang mở cổng COM đã chọn…"
        : "Đang mở Bluetooth serial…";
    this.#setState(ControllerState.CONNECTING, connectingMessage);

    try {
      await transport.connect();
      this.#setState(
        ControllerState.TRANSPORT,
        mode === "serial-com"
          ? "Cổng COM đã mở. Đang kiểm tra chương trình EV3-G…"
          : "Bluetooth đã mở. Đang kiểm tra chương trình EV3-G…",
      );
      return await this.startHandshake();
    } catch (error) {
      if (this.state !== ControllerState.FAULT) {
        this.#enterFault(this.#friendlyError(error), error);
      }
      throw error;
    }
  }

  async startHandshake() {
    if (!this.connected) throw new Error("Chưa có kết nối transport");
    this.#clearHandshake(new Error("Handshake cũ đã được thay thế"), false);
    this.#clearPending(new Error("Handshake lại"), false);
    this.#stopHeartbeat();
    this.lastHeartbeatAckAt = null;
    this.#setState(
      ControllerState.HANDSHAKING,
      this.mode === "serial-com"
        ? "Đã kết nối COM. Đang chờ READY từ EV3-G…"
        : "Đã kết nối Bluetooth. Đang chờ READY từ EV3-G…",
    );

    const sequenceId = this.sequenceCounter.next();
    const opcode = this.config.opcodes.hello;
    const wireValue = packWireValue(sequenceId, opcode);
    const packet = this.#mailboxPacket(this.config.mailboxes.command, wireValue);

    return new Promise(async (resolve, reject) => {
      const startedAt = performance.now();
      const timer = setTimeout(() => {
        const error = new Error("EV3 không trả READY trong 3 giây");
        this.#clearHandshake(error, false);
        this.#enterFault(error.message, error);
        reject(error);
      }, this.config.timings.handshakeTimeoutMs);

      this.handshake = { sequenceId, opcode, wireValue, startedAt, timer, resolve, reject };
      try {
        await this.#sendPacket(packet, {
          label: "HELLO",
          mailbox: this.config.mailboxes.command,
          sequenceId,
          opcode,
          wireValue,
        });
      } catch (error) {
        this.#clearHandshake(error, false);
        this.#enterFault(this.#friendlyError(error), error);
        reject(error);
      }
    });
  }

  async sendAction(button) {
    if (!this.actionEnabled) throw new Error("Robot chưa ở trạng thái sẵn sàng");
    const sequenceId = this.sequenceCounter.next();
    const opcode = button.opcode;
    const wireValue = packWireValue(sequenceId, opcode);
    const packet = this.#mailboxPacket(this.config.mailboxes.command, wireValue);
    const startedAt = performance.now();

    this.metrics = {
      lastCommand: button.label,
      lastSequence: sequenceId,
      ackLatencyMs: null,
      doneLatencyMs: null,
    };
    this.#emitMetrics();
    this.#setState(ControllerState.SENDING, `Đang gửi “${button.label}”…`);

    return new Promise(async (resolve, reject) => {
      this.pending = {
        type: "action",
        sequenceId,
        opcode,
        wireValue,
        label: button.label,
        startedAt,
        timeoutMs: button.timeoutMs,
        ackAt: null,
        ackTimer: null,
        doneTimer: null,
        resolve,
        reject,
      };
      try {
        await this.#sendPacket(packet, {
          label: button.label,
          mailbox: this.config.mailboxes.command,
          sequenceId,
          opcode,
          wireValue,
        });
        if (!this.pending || this.pending.wireValue !== wireValue) return;
        this.pending.ackTimer = setTimeout(() => {
          const error = new Error(`Không nhận ACK cho “${button.label}”`);
          this.#clearPending(error, true);
          this.#enterFault(error.message, error);
        }, this.config.timings.ackTimeoutMs);
      } catch (error) {
        this.#clearPending(error, true);
        this.#enterFault(this.#friendlyError(error), error);
      }
    });
  }

  async emergencyStop() {
    if (!this.connected) throw new Error("Không có kết nối để gửi STOP");
    // Không cho heartbeat chen giữa hai đường dừng dự phòng. Một packet đang
    // ghi dở vẫn được hoàn tất, sau đó STOP_ALL và opOutput_Stop đi liền nhau.
    this.#stopHeartbeat();
    this.transport.clearNormalQueue?.("Hủy action bởi STOP_ALL");
    this.#clearPending(new Error("Action bị hủy bởi STOP_ALL"), true);

    const sequenceId = this.sequenceCounter.next();
    const opcode = this.config.opcodes.stopAll;
    const wireValue = packWireValue(sequenceId, opcode);
    const mailboxPacket = this.#mailboxPacket(this.config.mailboxes.command, wireValue);
    const directStopPacket = buildEmergencyStopPacket(this.messageCounter.next());
    const startedAt = performance.now();

    this.metrics = {
      lastCommand: "DỪNG KHẨN CẤP",
      lastSequence: sequenceId,
      ackLatencyMs: null,
      doneLatencyMs: null,
    };
    this.#emitMetrics();
    this.#setState(ControllerState.STOPPING, "Đang gửi STOP_ALL và dừng cứng motor A–D…");

    return new Promise(async (resolve, reject) => {
      this.pending = {
        type: "stop",
        sequenceId,
        opcode,
        wireValue,
        label: "DỪNG KHẨN CẤP",
        startedAt,
        timeoutMs: 3000,
        ackAt: null,
        ackTimer: null,
        doneTimer: null,
        resolve,
        reject,
      };
      try {
        await this.#sendPacket(mailboxPacket, {
          priority: true,
          label: "STOP_ALL mailbox",
          mailbox: this.config.mailboxes.command,
          sequenceId,
          opcode,
          wireValue,
        });
        await this.#sendPacket(directStopPacket, {
          priority: true,
          label: "opOutput_Stop A-D",
          sequenceId,
          opcode,
          wireValue,
        });
        if (!this.pending || this.pending.wireValue !== wireValue) return;
        this.pending.ackTimer = setTimeout(() => {
          const error = new Error("Đã gửi dừng cứng nhưng EV3-G không trả ACK");
          this.#clearPending(error, true);
          this.#enterFault(error.message, error);
        }, this.config.timings.ackTimeoutMs);
      } catch (error) {
        this.#clearPending(error, true);
        this.#enterFault(this.#friendlyError(error), error);
      }
    });
  }

  #mailboxPacket(mailbox, wireValue) {
    return buildNumericMailboxPacket(mailbox, wireValue, this.messageCounter.next());
  }

  async #sendPacket(packet, meta = {}) {
    this.logger.add({
      direction: "TX",
      event: meta.label ?? "packet",
      mailbox: meta.mailbox,
      sequenceId: meta.sequenceId,
      opcode: meta.opcode,
      wireValue: meta.wireValue,
      rawHex: bytesToHex(packet),
      message: meta.mailbox ? `${meta.mailbox} ← ${meta.wireValue}` : "Direct command",
    });
    await this.transport.send(packet, { priority: meta.priority, label: meta.label });
  }

  #bindTransport() {
    const onData = (event) => this.#receiveBytes(event.detail.bytes);
    const onError = (event) => {
      const error = event.detail.error ?? new Error("Lỗi transport");
      this.logger.add({
        level: "ERROR",
        direction: "ERROR",
        event: `transport:${event.detail.phase ?? "unknown"}`,
        message: this.#friendlyError(error),
      });
    };
    const onDisconnect = (event) => {
      this.#clearHandshake(new Error(event.detail.reason), true);
      this.#clearPending(new Error(event.detail.reason), true);
      this.#stopHeartbeat();
      this.parser.reset();
      this.#setState(ControllerState.DISCONNECTED, event.detail.reason || "Đã ngắt kết nối");
      this.dispatchEvent(controllerEvent("disconnect", event.detail));
    };
    this.transportHandlers = { onData, onError, onDisconnect };
    this.transport.addEventListener("data", onData);
    this.transport.addEventListener("error", onError);
    this.transport.addEventListener("disconnect", onDisconnect);
  }

  #unbindTransport() {
    if (!this.transport || !this.transportHandlers) return;
    this.transport.removeEventListener("data", this.transportHandlers.onData);
    this.transport.removeEventListener("error", this.transportHandlers.onError);
    this.transport.removeEventListener("disconnect", this.transportHandlers.onDisconnect);
    this.transportHandlers = null;
  }

  #receiveBytes(bytes) {
    try {
      const frames = this.parser.push(bytes);
      for (const raw of frames) this.#handleFrame(decodeFrame(raw));
    } catch (error) {
      const raw = error instanceof ProtocolError ? error.raw : bytes;
      this.logger.add({
        level: "ERROR",
        direction: "ERROR",
        event: "malformed-frame",
        message: error.message,
        rawHex: raw ? bytesToHex(raw) : "",
      });
      this.#enterFault(`Packet EV3 không hợp lệ: ${error.message}`, error);
    }
  }

  #handleFrame(frame) {
    const detail = frame.kind === "mailbox"
      ? `${frame.mailbox} → ${frame.value}`
      : `${frame.kind}, counter ${frame.messageCounter}`;
    this.logger.add({
      direction: "RX",
      event: frame.kind,
      mailbox: frame.mailbox,
      sequenceId: frame.sequenceId,
      opcode: frame.opcode,
      wireValue: frame.wireValue,
      message: detail,
      rawHex: bytesToHex(frame.raw),
    });

    if (frame.kind !== "mailbox" || !Number.isInteger(frame.wireValue)) return;
    const mailboxes = this.config.mailboxes;

    if (frame.mailbox === mailboxes.ready) {
      this.#handleReady(frame);
      return;
    }
    if (frame.mailbox === mailboxes.ack) {
      this.#handleAck(frame);
      return;
    }
    if (frame.mailbox === mailboxes.done) {
      this.#handleDone(frame);
      return;
    }
    if (frame.mailbox === mailboxes.error) {
      this.#handleRemoteError(frame);
    }
  }

  #handleReady(frame) {
    if (!this.handshake || frame.wireValue !== this.handshake.wireValue) return;
    const handshake = this.handshake;
    clearTimeout(handshake.timer);
    this.handshake = null;
    this.lastHeartbeatAckAt = Date.now();
    this.#setState(ControllerState.READY, "EV3-G đã phản hồi READY. Có thể gửi lệnh.");
    this.#startHeartbeat();
    handshake.resolve({ latencyMs: performance.now() - handshake.startedAt });
    this.dispatchEvent(controllerEvent("ready", { sequenceId: frame.sequenceId }));
  }

  #handleAck(frame) {
    if (frame.opcode === this.config.opcodes.heartbeat) {
      this.lastHeartbeatAckAt = Date.now();
      this.dispatchEvent(controllerEvent("heartbeat", { at: this.lastHeartbeatAckAt }));
      return;
    }
    if (!this.pending || frame.wireValue !== this.pending.wireValue) return;
    if (this.pending.ackAt) return;

    clearTimeout(this.pending.ackTimer);
    this.pending.ackTimer = null;
    this.pending.ackAt = performance.now();
    this.metrics.ackLatencyMs = this.pending.ackAt - this.pending.startedAt;
    this.#emitMetrics();
    this.#setState(
      this.pending.type === "stop" ? ControllerState.STOPPING : ControllerState.RUNNING,
      this.pending.type === "stop" ? "EV3 đã nhận STOP. Đang chờ xác nhận dừng…" : `EV3 đang thực thi “${this.pending.label}”…`,
    );
    this.dispatchEvent(controllerEvent("ack", {
      type: this.pending.type,
      sequenceId: this.pending.sequenceId,
      opcode: this.pending.opcode,
      wireValue: this.pending.wireValue,
      ackLatencyMs: this.metrics.ackLatencyMs,
    }));
    this.pending.doneTimer = setTimeout(() => {
      const label = this.pending?.label ?? "action";
      const error = new Error(`Không nhận DONE cho “${label}”`);
      this.#clearPending(error, true);
      this.#enterFault(error.message, error);
    }, this.pending.timeoutMs);
  }

  #handleDone(frame) {
    if (!this.pending || frame.wireValue !== this.pending.wireValue) return;
    const pending = this.pending;
    clearTimeout(pending.ackTimer);
    clearTimeout(pending.doneTimer);
    this.pending = null;
    this.metrics.ackLatencyMs ??= performance.now() - pending.startedAt;
    this.metrics.doneLatencyMs = performance.now() - pending.startedAt;
    // A long EV3-G My Block may not ACK heartbeat while it owns the brick's
    // execution path. Give the receiver a fresh watchdog window after DONE.
    this.lastHeartbeatAckAt = Date.now();
    this.#emitMetrics();
    this.#setState(ControllerState.READY, pending.type === "stop" ? "Robot đã dừng và sẵn sàng." : `Hoàn thành “${pending.label}”.`);
    if (pending.type === "stop") {
      this.lastHeartbeatAckAt = Date.now();
      this.#startHeartbeat();
    }
    pending.resolve({
      sequenceId: pending.sequenceId,
      ackLatencyMs: this.metrics.ackLatencyMs,
      doneLatencyMs: this.metrics.doneLatencyMs,
    });
    this.dispatchEvent(controllerEvent("done", { ...pending, metrics: { ...this.metrics } }));
  }

  #handleRemoteError(frame) {
    if (!this.pending || frame.wireValue !== this.pending.wireValue) return;
    const error = new Error(`EV3 từ chối “${this.pending.label}”`);
    this.#clearPending(error, true);
    this.#enterFault(error.message, error);
  }

  #startHeartbeat() {
    this.#stopHeartbeat();
    const tick = async () => {
      if (!this.connected || this.state === ControllerState.HANDSHAKING) return;
      // Keep transmitting heartbeat during an action, but do not treat missing
      // ACK as a browser fault while EV3-G is legitimately busy. The action's
      // own DONE timeout remains authoritative. Once READY again, heartbeat ACK
      // is enforced normally.
      const actionInProgress = this.pending?.type === "action";
      if (!actionInProgress && this.lastHeartbeatAckAt && Date.now() - this.lastHeartbeatAckAt > this.config.timings.watchdogMs) {
        const error = new Error("Mất phản hồi heartbeat từ EV3-G");
        this.#enterFault(error.message, error);
        return;
      }
      if (this.heartbeatQueued) return;
      this.heartbeatQueued = true;
      const sequenceId = this.sequenceCounter.next();
      const opcode = this.config.opcodes.heartbeat;
      const wireValue = packWireValue(sequenceId, opcode);
      const packet = this.#mailboxPacket(this.config.mailboxes.command, wireValue);
      try {
        await this.#sendPacket(packet, {
          label: "HEARTBEAT",
          mailbox: this.config.mailboxes.command,
          sequenceId,
          opcode,
          wireValue,
        });
      } catch (error) {
        if (this.connected) this.#enterFault(this.#friendlyError(error), error);
      } finally {
        this.heartbeatQueued = false;
      }
    };
    this.heartbeatTimer = setInterval(tick, this.config.timings.heartbeatIntervalMs);
    tick();
  }

  #stopHeartbeat() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
    this.heartbeatQueued = false;
  }

  #clearHandshake(error, reject = true) {
    if (!this.handshake) return;
    clearTimeout(this.handshake.timer);
    const handshake = this.handshake;
    this.handshake = null;
    if (reject) handshake.reject(error);
  }

  #clearPending(error, reject = true) {
    if (!this.pending) return;
    clearTimeout(this.pending.ackTimer);
    clearTimeout(this.pending.doneTimer);
    const pending = this.pending;
    this.pending = null;
    if (reject) pending.reject(error);
  }

  #enterFault(message, error = null) {
    if (this.state === ControllerState.DISCONNECTED) return;
    // Ngừng phát lệnh nền khi đã Fault để hàng đợi không tiếp tục tăng và để
    // watchdog phía EV3 có thể đưa robot về trạng thái an toàn.
    this.#stopHeartbeat();
    this.#setState(ControllerState.FAULT, message);
    this.logger.add({
      level: "ERROR",
      direction: "ERROR",
      event: "fault",
      message,
      stack: error?.stack,
    });
    this.dispatchEvent(controllerEvent("fault", { message, error }));
  }

  #setState(state, message) {
    this.state = state;
    this.stateMessage = message;
    this.logger.add({ direction: "STATE", event: state, message });
    this.dispatchEvent(controllerEvent("state", { state, message, mode: this.mode }));
  }

  #emitMetrics() {
    this.dispatchEvent(controllerEvent("metrics", { ...this.metrics }));
  }

  #friendlyError(error) {
    const manualCom = this.mode === "serial-com";
    if (error?.name === "NotFoundError") {
      return manualCom ? "Bạn chưa chọn cổng COM của EV3." : "Bạn chưa chọn thiết bị EV3.";
    }
    if (error?.name === "InvalidStateError") {
      return manualCom
        ? "Cổng COM đang được ứng dụng khác sử dụng. Hãy đóng PowerShell, Chrome khác và LEGO Software."
        : "Cổng Bluetooth đang được ứng dụng khác sử dụng.";
    }
    if (error?.name === "NetworkError") {
      const detail = error.message ? ` Chi tiết Chrome: ${error.message}` : "";
      return manualCom
        ? `Không thể mở cổng COM đã chọn. Hãy chọn cổng Outgoing của EV3 và đóng ứng dụng đang giữ cổng.${detail}`
        : `Không thể mở Bluetooth SPP. Hãy pair lại EV3 và đóng LEGO Software.${detail}`;
    }
    return error?.message || "Lỗi kết nối không xác định";
  }

  getDiagnostics() {
    const transport = this.transport?.getDiagnostics?.() ?? {};
    return {
      state: this.state,
      mode: this.mode ?? "—",
      secureContext: globalThis.isSecureContext === true,
      webSerial: Boolean(globalThis.navigator?.serial),
      permission: "Chưa yêu cầu",
      transportCounter: this.messageCounter.value,
      nextSequence: this.sequenceCounter.value,
      parserBufferedBytes: this.parser.buffer.length,
      heartbeatActive: Boolean(this.heartbeatTimer),
      heartbeatAgeMs: this.lastHeartbeatAckAt ? Date.now() - this.lastHeartbeatAckAt : null,
      ...transport,
    };
  }

  async disconnect() {
    this.#clearHandshake(new Error("Đã ngắt kết nối"), true);
    this.#clearPending(new Error("Đã ngắt kết nối"), true);
    this.#stopHeartbeat();
    this.lastHeartbeatAckAt = null;
    this.parser.reset();
    const transport = this.transport;
    if (transport) {
      try {
        await transport.disconnect();
      } finally {
        this.#unbindTransport();
      }
    }
    this.transport = null;
    this.mode = null;
    this.#setState(ControllerState.DISCONNECTED, "Đã ngắt kết nối.");
  }
}
