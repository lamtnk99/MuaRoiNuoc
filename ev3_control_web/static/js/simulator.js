import {
  MessageCounter,
  buildNumericMailboxPacket,
  decodeFrame,
  unpackWireValue,
} from "./protocol.js";

function simulatorEvent(type, detail = {}) {
  return new CustomEvent(type, { detail });
}

export class SimulatorTransport extends EventTarget {
  constructor(config, options = {}) {
    super();
    this.config = config;
    this.options = {
      ackDelayMs: 80,
      doneDelayMs: 700,
      dropAck: false,
      dropDone: false,
      dropHeartbeatAck: false,
      chunkFrames: true,
      ...options,
    };
    this.connected = false;
    this.counter = new MessageCounter(3000);
    this.timers = new Set();
    this.busy = null;
    this.completed = new Set();
    this.normalQueue = [];
  }

  async connect() {
    if (this.connected) return;
    this.connected = true;
    await new Promise((resolve) => setTimeout(resolve, 100));
    this.dispatchEvent(simulatorEvent("connect", { info: { simulator: true } }));
  }

  setOptions(next) {
    Object.assign(this.options, next);
  }

  clearNormalQueue() {
    this.normalQueue = [];
  }

  async send(packet) {
    if (!this.connected) throw new Error("Simulator chưa kết nối");
    const decoded = decodeFrame(packet);
    if (decoded.kind !== "mailbox" || decoded.mailbox !== this.config.mailboxes.command) {
      return;
    }
    const command = unpackWireValue(decoded.value);
    await this.#receiveCommand(command);
  }

  async #receiveCommand(command) {
    const { opcode, wireValue, sequenceId } = command;
    const { hello, heartbeat, stopAll } = this.config.opcodes;

    if (opcode === hello) {
      this.#scheduleMailbox(this.config.mailboxes.ready, wireValue, this.options.ackDelayMs);
      return;
    }

    if (opcode === heartbeat) {
      if (!this.options.dropHeartbeatAck) {
        this.#scheduleMailbox(this.config.mailboxes.ack, wireValue, Math.min(this.options.ackDelayMs, 200));
      }
      return;
    }

    if (opcode === stopAll) {
      this.busy = null;
      this.#sendAckAndDone(wireValue);
      return;
    }

    if (opcode < 1 || opcode > 89) {
      this.#scheduleMailbox(this.config.mailboxes.error, wireValue, this.options.ackDelayMs);
      return;
    }

    if (this.completed.has(sequenceId)) {
      this.#scheduleMailbox(this.config.mailboxes.done, wireValue, this.options.ackDelayMs);
      return;
    }
    if (this.busy && this.busy.sequenceId !== sequenceId) {
      this.#scheduleMailbox(this.config.mailboxes.error, wireValue, this.options.ackDelayMs);
      return;
    }

    this.busy = command;
    this.#sendAckAndDone(wireValue, () => {
      this.completed.add(sequenceId);
      this.busy = null;
    });
  }

  #sendAckAndDone(wireValue, onDone = null) {
    if (this.options.dropAck) {
      this.options.dropAck = false;
      this.dispatchEvent(simulatorEvent("option", { name: "dropAck", value: false }));
    } else {
      this.#scheduleMailbox(this.config.mailboxes.ack, wireValue, this.options.ackDelayMs);
    }
    if (this.options.dropDone) {
      this.options.dropDone = false;
      this.dispatchEvent(simulatorEvent("option", { name: "dropDone", value: false }));
      // Mô phỏng mất packet phản hồi, không phải action bị treo: robot vẫn hoàn
      // thành và thoát Busy ở đúng thời điểm dự kiến.
      this.#scheduleCallback(this.options.ackDelayMs + this.options.doneDelayMs, onDone);
    } else {
      this.#scheduleMailbox(
        this.config.mailboxes.done,
        wireValue,
        this.options.ackDelayMs + this.options.doneDelayMs,
        onDone,
      );
    }
  }

  #scheduleMailbox(mailbox, value, delay, callback = null) {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (!this.connected) return;
      const packet = buildNumericMailboxPacket(mailbox, value, this.counter.next());
      this.#emitPacket(packet);
      callback?.();
    }, Math.max(0, delay));
    this.timers.add(timer);
  }

  #scheduleCallback(delay, callback) {
    if (!callback) return;
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (this.connected) callback();
    }, Math.max(0, delay));
    this.timers.add(timer);
  }

  #emitPacket(packet) {
    if (!this.options.chunkFrames || packet.length < 7) {
      this.dispatchEvent(simulatorEvent("data", { bytes: packet }));
      return;
    }
    // Một cổng serial có thể chia frame thành nhiều lần đọc, nhưng byte của
    // frame sau không thể chen vào giữa frame trước. Phát các chunk thành các
    // data event liên tiếp để mô phỏng đúng tính chất đó.
    const cuts = [3, 7, packet.length];
    let start = 0;
    cuts.forEach((end) => {
      const chunk = packet.slice(start, end);
      start = end;
      if (!chunk.length) return;
      if (this.connected) this.dispatchEvent(simulatorEvent("data", { bytes: chunk }));
    });
  }

  emitMalformedPacket() {
    if (!this.connected) return;
    this.dispatchEvent(simulatorEvent("data", { bytes: new Uint8Array([0xff, 0x7f, 0x00, 0x00]) }));
  }

  simulateDisconnect() {
    if (!this.connected) return;
    this.connected = false;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.dispatchEvent(simulatorEvent("disconnect", { reason: "Simulator: mất kết nối", unexpected: true }));
  }

  async disconnect() {
    const wasConnected = this.connected;
    this.connected = false;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.busy = null;
    if (wasConnected) {
      this.dispatchEvent(simulatorEvent("disconnect", { reason: "Đã dừng mô phỏng", unexpected: false }));
    }
  }

  getDiagnostics() {
    return {
      mode: "Mô phỏng",
      permission: "Không áp dụng",
      connected: this.connected,
      baudRate: "n/a",
      serviceId: "simulator",
      reader: this.connected ? "mock" : "idle",
      writer: this.connected ? "mock" : "idle",
      queue: 0,
    };
  }
}
