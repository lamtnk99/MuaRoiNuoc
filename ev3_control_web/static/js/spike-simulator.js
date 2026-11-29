const emit = (target, type, detail) => target.dispatchEvent(new CustomEvent(type, { detail }));

export class SpikeSimulator extends EventTarget {
  constructor({ prepareMs = 150, runMs = 700, missing = [], dropDone = false, dropPong = false, failPrepare = false } = {}) {
    super(); this.options = { prepareMs, runMs, missing, dropDone, dropPong, failPrepare };
    this.connected = false; this.hubRunning = false; this.timers = new Set(); this.active = null;
    this.requiresInputLease = true;
  }
  async connect() { this.connected = true; }
  async startProgram() { this.hubRunning = true; emit(this, "hubstatus", { running: true }); }
  later(fn, ms) { const timer = setTimeout(() => { this.timers.delete(timer); if (this.connected) fn(); }, ms); this.timers.add(timer); }
  reply(message, type, fields = {}) { emit(this, "message", { v: 1, s: message.s, q: message.q, t: type, ...fields }); }
  status(message, ids, state = "ready") {
    this.reply(message, "STATUS", { nodes: Array.from({ length: 9 }, (_, id) => ({ id, online: id === 0 || (this.expected.includes(id) && !this.options.missing.includes(id)), state: ids.includes(id) ? state : "ready", motorMask: 63 })) });
  }
  async send(message) {
    if (!this.connected) throw new Error("Mô phỏng đã ngắt");
    if (message.t === "HELLO") {
      this.expected = message.expected; this.session = message.s;
      this.later(() => {
        this.status(message, []);
        const missing = this.expected.filter((id) => this.options.missing.includes(id));
        this.reply(message, missing.length ? "ERROR" : "READY", { message: `Não chưa trực tuyến: ${missing.join(", ")}`, stdinFlow: 1, hostInputLease: 1, perHubMotor: 1, maxActionMs: 600000, masterBuild: "simulator-per-hub-motor-1" });
      }, this.options.prepareMs);
    } else if (message.t === "PING") {
      if (!this.options.dropPong) this.reply(message, "PONG");
    } else if (message.t === "RUN") {
      this.active = message.q;
      this.status(message, message.targets, "prepared");
      this.later(() => {
        if (this.active !== message.q) return;
        if (this.options.failPrepare) { this.reply(message, "ERROR", { message: "Não phụ từ chối chuẩn bị cảnh" }); return; }
        this.reply(message, "ACK"); this.status(message, message.targets, "running");
        this.later(() => {
          if (this.active !== message.q || this.options.dropDone) return;
          this.status(message, message.targets, "done"); this.reply(message, "DONE"); this.active = null;
        }, this.options.runMs);
      }, this.options.prepareMs);
    } else if (message.t === "STOP") {
      this.active = null;
      this.later(() => { this.status(message, [0, ...this.expected], "stopped"); this.reply(message, "DONE"); }, this.options.prepareMs);
    }
  }
  clearNormalQueue() {}
  setOptions(options) { Object.assign(this.options, options); }
  simulateDisconnect() { this.close(); emit(this, "disconnect", { reason: "Mô phỏng mất Bluetooth" }); }
  close() { this.connected = false; this.active = null; for (const timer of this.timers) clearTimeout(timer); this.timers.clear(); }
  async disconnect() { this.close(); }
  getDiagnostics() { return { mode: "MÔ PHỎNG · không kết nối robot", connected: this.connected, ...this.options }; }
}
