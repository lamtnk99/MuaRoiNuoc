import assert from "node:assert/strict";
import test from "node:test";
import { SpikeController, SPIKE_MAX_WIRE_ID } from "../../ev3_control_web/static/js/spike-controller.js";
import { SpikeSimulator } from "../../ev3_control_web/static/js/spike-simulator.js";
import { SpikeTransport, PYBRICKS_COMMAND, PYBRICKS_CAPABILITIES } from "../../ev3_control_web/static/js/spike-transport.js";
import { bindSpikeFaultReports } from "../../ev3_control_web/static/js/spike-faults.js";
import { DebugLogger } from "../../ev3_control_web/static/js/logger.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const logger = { add() {} };
const action = { opcode: 102, targets: [0, 1], timeoutMs: 1000 };

test("SPIKE hands an autonomous scene off after one ACK with no further PING or DONE", async () => {
  const ctl = controller(), hub = simulator(), sent = [], acks = [], faults = [];
  const send = hub.send.bind(hub), reply = hub.reply.bind(hub);
  hub.reply = (message, type, fields) => reply(message, type, type === "READY"
    ? { ...fields, autonomousOps: [1, 2, 4] } : fields);
  hub.send = (message) => {
    sent.push(message);
    if (message.t !== "RUN_LOCAL") return send(message);
    // ACK can arrive before the BLE stack resolves its write.
    hub.later(() => hub.reply(message, "ACK", { autonomous: 1 }), 40);
    return new Promise(() => {});
  };
  ctl.addEventListener("ack", e => acks.push(e.detail));
  ctl.addEventListener("fault", e => faults.push(e.detail));
  try {
    await connectReady(ctl, hub, { expected: [1] });
    sent.length = 0;
    const handoff = await ctl.sendAction({ opcode: 2, targets: [0, 1], timeoutMs: 300000, autonomous: true });
    await sleep(100);
    assert.deepEqual(sent.map(message => message.t), ["RUN_LOCAL"]);
    assert.equal(handoff.handedOff, true);
    assert.equal(ctl.state, "autonomous");
    assert.equal(ctl.stopEnabled, false);
    assert.equal(hub.connected, false);
    assert.equal(acks.length, 1);
    assert.equal(faults.length, 0);
  } finally { await ctl.disconnect(); }
});

test("SPIKE does not launch an autonomous scene on a master without support", async () => {
  const ctl = controller(), hub = simulator();
  try {
    await connectReady(ctl, hub, { expected: [1] });
    assert.throws(() => ctl.sendAction({ opcode: 2, targets: [0, 1], autonomous: true }), /master hỗ trợ/);
    assert.equal(ctl.state, "ready");
  } finally { await ctl.disconnect(); }
});

function passiveAutonomousHub() {
  const hub = simulator(), sent = [];
  const send = hub.send.bind(hub), reply = hub.reply.bind(hub);
  hub.reply = (message, type, fields) => reply(message, type, type === "READY"
    ? { ...fields, autonomousOps: [2], passiveAutonomous: 1 } : fields);
  hub.send = (message) => {
    sent.push(message);
    if (message.t !== "RUN_LOCAL") return send(message);
    hub.later(() => hub.reply(message, "ACK", { autonomous: 1, passive: 1 }), 5);
    return Promise.resolve();
  };
  return { hub, sent };
}

test("SPIKE pauses PING during passive autonomy and can run the next scene without pairing", async () => {
  const ctl = controller(), { hub, sent } = passiveAutonomousHub();
  try {
    await connectReady(ctl, hub, { expected: [1] });
    for (const stopped of [false, true]) {
      sent.length = 0;
      const scene = ctl.sendAction({ opcode: 2, targets: [0, 1], timeoutMs: 1000, autonomous: true });
      await sleep(140); // Longer than the simulated watchdog window.
      assert.equal(ctl.state, "autonomous");
      assert.ok(ctl.stopEnabled);
      assert.deepEqual(sent.map(message => message.t), ["RUN_LOCAL"]);
      assert.equal(sent[0].passive, 1);
      hub.reply(sent[0], "DONE", { stopped });
      const result = await scene;
      assert.equal(Boolean(result.stopped), stopped);
      assert.equal(ctl.state, "ready");
      assert.equal(ctl.transport, hub);
      await sleep(140);
      assert.equal(ctl.state, "ready");
      assert.deepEqual(sent.map(message => message.t), ["RUN_LOCAL"]);
    }
  } finally { await ctl.disconnect(); }
});

test("SPIKE can send STOP while receiving passive autonomy status", async () => {
  const ctl = controller(), { hub, sent } = passiveAutonomousHub();
  try {
    await connectReady(ctl, hub, { expected: [1] });
    sent.length = 0;
    const scene = assert.rejects(ctl.sendAction({ opcode: 2, targets: [0, 1], autonomous: true }), /STOP_ALL/);
    await sleep(20);
    assert.equal(ctl.state, "autonomous");
    await ctl.emergencyStop();
    await scene;
    assert.deepEqual(sent.map(message => message.t), ["RUN_LOCAL", "STOP"]);
    assert.equal(ctl.state, "ready");
  } finally { await ctl.disconnect(); }
});

test("SPIKE recovers a missing autonomous DONE from both hubs on the same launch", async () => {
  const ctl = controller(), { hub, sent } = passiveAutonomousHub();
  try {
    await connectReady(ctl, hub, { expected: [1] });
    const scene = ctl.sendAction({ opcode: 2, targets: [0, 1], autonomous: true });
    await sleep(20);
    const launch = sent.find(message => message.t === "RUN_LOCAL");
    const done = [0, 1].map(id => ({ id, online: true, state: "done", error: 0 }));
    hub.reply({ ...launch, q: launch.q - 1 }, "STATUS", { nodes: done });
    hub.reply({ ...launch, s: launch.s + 1 }, "STATUS", { nodes: done });
    hub.reply(launch, "STATUS", { nodes: done.slice(0, 1) });
    hub.reply(launch, "STATUS", { nodes: [done[0], { ...done[1], online: false }] });
    hub.reply(launch, "STATUS", { nodes: [done[0], { ...done[1], error: 3 }] });
    assert.equal(ctl.state, "autonomous");
    hub.reply(launch, "STATUS", { nodes: done });
    assert.equal((await scene).handedOff, undefined);
    assert.equal(ctl.state, "ready");
    assert.equal(ctl.transport, hub);
  } finally { await ctl.disconnect(); }
});

test("SPIKE rechecks READY after idle link loss before an explicitly chosen autonomous scene", async () => {
  const ctl = controller(), { hub, sent } = passiveAutonomousHub();
  const reconnect = async () => {
    await ctl.disconnect();
    await ctl.connect(hub, { expected: [1] });
  };
  try {
    await connectReady(ctl, hub, { expected: [1] });
    hub.simulateDisconnect();
    sent.length = 0;
    await ctl.prepareAutonomousLaunch(reconnect);
    assert.deepEqual(sent.map(message => message.t), ["HELLO"]);
    assert.equal(ctl.state, "ready");
    const scene = ctl.sendAction({ opcode: 2, targets: [0, 1], autonomous: true });
    await sleep(20);
    const launch = sent.find(message => message.t === "RUN_LOCAL");
    hub.reply(launch, "DONE");
    await scene;
    assert.deepEqual(sent.map(message => message.t), ["HELLO", "RUN_LOCAL"]);
    const supervised = ctl.sendAction(action);
    await supervised;
    await sleep(30);
    assert.ok(sent.some(message => message.t === "PING"), "ordinary RUN restores heartbeat");
  } finally { await ctl.disconnect(); }
});

test("SPIKE readiness check after autonomy sends HELLO without replaying the launch", async () => {
  const ctl = controller(), { hub, sent } = passiveAutonomousHub();
  try {
    await connectReady(ctl, hub, { expected: [1] });
    sent.length = 0;
    const scene = ctl.sendAction({ opcode: 2, targets: [0, 1], autonomous: true });
    await sleep(20);
    await ctl.checkAutonomousReady();
    assert.deepEqual(sent.map(message => message.t), ["RUN_LOCAL", "HELLO"]);
    assert.equal((await scene).handedOff, true);
    assert.equal(ctl.state, "ready");
    assert.equal(ctl.transport, hub);
  } finally { await ctl.disconnect(); }
});

test("SPIKE treats a dropped link after autonomous ACK as a handoff, without stopping audio via a fault", async () => {
  const ctl = controller(), { hub, sent } = passiveAutonomousHub();
  const faults = [], acks = [];
  ctl.addEventListener("ack", e => acks.push(e.detail));
  ctl.addEventListener("fault", e => faults.push(e.detail));
  try {
    await connectReady(ctl, hub, { expected: [1] });
    sent.length = 0;
    const scene = ctl.sendAction({ opcode: 2, targets: [0, 1], autonomous: true });
    await sleep(20);
    assert.equal(ctl.state, "autonomous");
    hub.simulateDisconnect();
    assert.equal((await scene).handedOff, true);
    assert.equal(ctl.state, "autonomous");
    assert.equal(ctl.stopEnabled, false);
    assert.deepEqual(sent.map(message => message.t), ["RUN_LOCAL"]);
    assert.equal(faults.length, 0);
    assert.equal(acks.length, 1);
  } finally { await ctl.disconnect(); }
});

test("SPIKE never retries an autonomous launch with no valid ACK", async () => {
  const ctl = controller(), hub = simulator(), sent = [];
  const send = hub.send.bind(hub), reply = hub.reply.bind(hub);
  hub.reply = (message, type, fields) => reply(message, type, type === "READY"
    ? { ...fields, autonomousOps: [2] } : fields);
  hub.send = (message) => {
    sent.push(message.t);
    return message.t === "RUN_LOCAL" ? Promise.resolve() : send(message);
  };
  try {
    await connectReady(ctl, hub, { expected: [1] });
    sent.length = 0;
    await assert.rejects(ctl.sendAction({ opcode: 2, targets: [0, 1], autonomous: true }), /Quá hạn ACK/);
    assert.deepEqual(sent, ["RUN_LOCAL"]);
    assert.equal(ctl.state, "fault");
    assert.equal(ctl.connected, true);
  } finally { await ctl.disconnect(); }
});

test("SPIKE sends the 600 second timeout only after the hub advertises support", async () => {
  const ctl = controller(), transport = simulator(), commands = [];
  const send = transport.send.bind(transport), reply = transport.reply.bind(transport);
  transport.send = (message) => { commands.push(message); return send(message); };
  let legacy = true;
  transport.reply = (request, type, fields) => {
    if (legacy && type === "READY") delete fields.maxActionMs;
    reply(request, type, fields);
  };
  try {
    await connectReady(ctl, transport, { expected: [1] });
    assert.throws(() => ctl.sendAction({ ...action, timeoutMs: 180000 }), /120 giây.*Nạp lại/);
    assert.equal(commands.filter((message) => message.t === "RUN").length, 0);
    await ctl.sendAction({ ...action, timeoutMs: 120000 });
    await ctl.disconnect();

    legacy = false;
    await connectReady(ctl, transport, { expected: [1] });
    assert.throws(() => ctl.sendAction({ ...action, timeoutMs: 600001 }), /600 giây/);
    await ctl.sendAction({ ...action, timeoutMs: 600000 });
    assert.deepEqual(commands.filter((message) => message.t === "RUN").map((message) => message.ms),
      [120000, 600000]);
  } finally { await ctl.disconnect(); }
});

test("SPIKE sends one grouped motor RUN with D on master and B on satellite", async () => {
  const ctl = controller(), transport = simulator(), messages = [];
  const send = transport.send.bind(transport);
  transport.send = (message) => { messages.push(message); return send(message); };
  try {
    await connectReady(ctl, transport, { expected: [1] });
    ctl.nodes = [{ id: 0, online: true, motorMask: 8 }, { id: 1, online: true, motorMask: 2 }];
    await ctl.sendAction({ opcode: 103, targets: [0, 1], motors: [[0, 3, 120, 45], [1, 1, 180, -90]], timeoutMs: 1000 });
    const runs = messages.filter((message) => message.t === "RUN");
    assert.equal(runs.length, 1);
    assert.deepEqual(runs[0].motors, [[0, 3, 120, 45], [1, 1, 180, -90]]);
    assert.equal(ctl.state, "ready");
  } finally { await ctl.disconnect(); }
});

test("SPIKE rejects unsupported master or invalid per-hub motor settings before sending", async () => {
  const ctl = controller(), transport = simulator(), messages = [];
  const send = transport.send.bind(transport);
  transport.send = (message) => { messages.push(message); return send(message); };
  try {
    await connectReady(ctl, transport, { expected: [1] });
    ctl.nodes = [{ id: 0, online: true, motorMask: 8 }, { id: 1, online: true, motorMask: 2 }];
    const group = { opcode: 103, targets: [0, 1], motors: [[0, 3, 120, 45], [1, 1, 120, 45]] };
    ctl.masterInfo.perHubMotor = false;
    assert.throws(() => ctl.sendAction(group), /Nạp master mới/);
    ctl.masterInfo.perHubMotor = true;
    for (const motors of [[], [[0, 3, 120, 45]], [[0, 3, 120, 45], [0, 3, 120, 45]], [[0, 3, 120, 45], [1, 2, 120, 45]], [[0, 3, 120, 45], [1, 1, 120, 0]]]) {
      assert.throws(() => ctl.sendAction({ ...group, motors }));
    }
    assert.equal(messages.filter((message) => message.t === "RUN").length, 0);
    assert.equal(ctl.state, "ready");
  } finally { await ctl.disconnect(); }
});
function controller() { return new SpikeController(logger, { heartbeatMs: 20, watchdogMs: 100, handshakeMs: 200, prepareMs: 100 }); }
function simulator(options = {}) { return new SpikeSimulator({ prepareMs: 5, runMs: 20, ...options }); }
async function connectReady(ctl, transport, config) {
  await ctl.connect(transport, config);
  return ctl.prepareMaster();
}

async function withGatt(callback, { maxWrite = 512, running = true, statusDelayMs = 0,
  notifyStatus = true, statusTimeoutMs = 3000, inputTimeoutMs = 1200, properties = { write: true, notify: true, writeWithoutResponse: false },
  write = async () => {} } = {}) {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const originalSecure = globalThis.isSecureContext;
  const device = new EventTarget(), characteristic = new EventTarget(), writes = [];
  device.name = "SPIKE Main";
  let statusTimer;
  characteristic.properties = properties;
  const sendStatus = (nextRunning = running) => {
    const status = new DataView(new ArrayBuffer(7));
    status.setUint32(1, nextRunning ? 1 << 6 : 0, true);
    status.setUint8(5, 3); status.setUint8(6, 3);
    characteristic.value = status;
    characteristic.dispatchEvent(new Event("characteristicvaluechanged"));
  };
  characteristic.startNotifications = async () => {
    if (!notifyStatus) return;
    if (statusDelayMs) statusTimer = setTimeout(sendStatus, statusDelayMs);
    else sendStatus();
  };
  characteristic.writeValueWithResponse = async (packet) => { writes.push(packet.slice()); await write(packet); };
  const caps = new DataView(new ArrayBuffer(11)); caps.setUint16(0, maxWrite, true); caps.setUint8(10, 20);
  const service = { async getCharacteristic(uuid) {
    if (uuid === PYBRICKS_CAPABILITIES) return { async readValue() { return caps; } };
    assert.equal(uuid, PYBRICKS_COMMAND); return characteristic;
  } };
  const info = { async getCharacteristic(uuid) { return { async readValue() {
    return new TextEncoder().encode(uuid === "firmware_revision_string" ? "4.0.1" : "1.5.0");
  } }; } };
  const server = { async getPrimaryService(uuid) { return uuid === "device_information" ? info : service; } };
  device.gatt = { connected: false, async connect() { this.connected = true; return server; }, disconnect() { this.connected = false; } };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { bluetooth: { async requestDevice(options) { assert.ok(options.filters[0].services.length); return device; } } } });
  globalThis.isSecureContext = true;
  const transport = new SpikeTransport({ statusTimeoutMs, inputTimeoutMs });
  try { await callback(transport, { writes, device, characteristic, sendStatus }); }
  finally {
    clearTimeout(statusTimer);
    await transport.disconnect();
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator); else delete globalThis.navigator;
    globalThis.isSecureContext = originalSecure;
  }
}

function hubReply(transport, message) {
  const text = new TextEncoder().encode(`@HR ${JSON.stringify(message)}\n`);
  const packet = new Uint8Array(text.length + 1); packet[0] = 1; packet.set(text, 1);
  transport.receive(new DataView(packet.buffer));
}

test("SPIKE reopens the previously granted hub without invoking the Bluetooth chooser", async t => {
  await withGatt(async (initial, { device }) => {
    await initial.connect();
    assert.equal(initial.selectedDevice, device);
    await initial.disconnect();
    const chooser = t.mock.method(navigator.bluetooth, "requestDevice", () => { throw new Error("Unexpected chooser"); });
    const reconnect = new SpikeTransport({ selectedDevice: initial.selectedDevice });
    try {
      await reconnect.connect();
      assert.equal(reconnect.connected, true);
      assert.equal(chooser.mock.callCount(), 0);
    } finally { await reconnect.disconnect(); }
  });
});

test("SPIKE masks random uint32 sessions to the hub small-int range", async () => {
  const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: { getRandomValues(array) { array[0] = 0xffffffff; return array; } } });
  const ctl = controller();
  try {
    await connectReady(ctl, simulator());
    assert.equal(ctl.session, SPIKE_MAX_WIRE_ID);
    assert.ok(ctl.q > 0 && ctl.q <= SPIKE_MAX_WIRE_ID);
  } finally {
    await ctl.disconnect();
    if (originalCrypto) Object.defineProperty(globalThis, "crypto", originalCrypto); else delete globalThis.crypto;
  }
});

test("SPIKE refuses sequence overflow in commands and heartbeat", async () => {
  for (const heartbeat of [false, true]) {
    const ctl = controller(), hub = simulator();
    try {
      await connectReady(ctl, hub);
      clearInterval(ctl.timer); ctl.timer = null;
      let sends = 0;
      const send = hub.send.bind(hub);
      hub.send = async (message) => { sends++; return send(message); };
      ctl.q = SPIKE_MAX_WIRE_ID - 1;
      await ctl.request("HELLO", { expected: [], team: 2026, channel: 40 }, 200, "READY");
      assert.equal(ctl.q, SPIKE_MAX_WIRE_ID);
      sends = 0;
      if (heartbeat) assert.doesNotThrow(() => ctl.heartbeat());
      else assert.throws(() => ctl.request("HELLO", {}, 200, "READY"), /hết mã lệnh/);
      assert.equal(sends, 0); assert.equal(ctl.q, SPIKE_MAX_WIRE_ID);
      assert.equal(ctl.state, "fault");
    } finally { await ctl.disconnect(); }
  }
});

test("SPIKE requires READY, all selected nodes complete, and ACK precedes DONE", async () => {
  const hub = simulator(), ctl = controller();
  const states = []; ctl.addEventListener("state", (e) => states.push(e.detail.state));
  try {
    const connecting = connectReady(ctl, hub, { expected: [1] });
    assert.equal(ctl.actionEnabled, false);
    await connecting;
    const result = await ctl.sendAction(action);
    assert.ok(result.sequenceId > 1);
    assert.equal(ctl.state, "ready");
    assert.ok(states.includes("running"));
    assert.equal(ctl.nodes.find((n) => n.id === 1).state, "done");
  } finally { await ctl.disconnect(); }
});

test("SPIKE refuses a missing required satellite at handshake", async () => {
  const ctl = controller();
  try {
    await assert.rejects(connectReady(ctl, simulator({ missing: [2] }), { expected: [1, 2] }), /trực tuyến/);
    assert.equal(ctl.actionEnabled, false); assert.equal(ctl.connected, true);
    assert.equal(ctl.prepareEnabled, true);
  } finally { await ctl.disconnect(); }
});

test("SPIKE validates targets and motor limits before sending", async () => {
  const ctl = controller();
  try {
    await connectReady(ctl, simulator(), { expected: [1] });
    assert.throws(() => ctl.sendAction({ ...action, targets: [1, 1] }), /ID/);
    assert.throws(() => ctl.sendAction({ ...action, targets: [2] }), /trực tuyến/);
    assert.throws(() => ctl.sendAction({ ...action, speed: 1000 }), /motor/);
    assert.equal(ctl.state, "ready");
  } finally { await ctl.disconnect(); }
});

test("SPIKE stop cancels active scene and waits for stop confirmation", async () => {
  const ctl = controller(), hub = simulator({ runMs: 500 });
  try {
    await connectReady(ctl, hub, { expected: [1] });
    const running = ctl.sendAction(action);
    const rejection = assert.rejects(running, /STOP_ALL/);
    await sleep(15);
    await ctl.emergencyStop(); await rejection;
    assert.equal(ctl.state, "ready");
    assert.equal(ctl.nodes.find((n) => n.id === 1).state, "stopped");
  } finally { await ctl.disconnect(); }
});

test("SPIKE enforces heartbeat even while a scene is running", async () => {
  const ctl = controller(), hub = simulator({ runMs: 500 });
  try {
    await connectReady(ctl, hub, { expected: [1] });
    hub.setOptions({ dropPong: true });
    await assert.rejects(ctl.sendAction(action), /phản hồi não chính/);
    assert.equal(ctl.state, "fault"); assert.equal(ctl.timer, null);
  } finally { await ctl.disconnect(); }
});

test("SPIKE ignores stale sessions and late DONE after STOP", async () => {
  const ctl = controller(), hub = simulator({ runMs: 500 });
  try {
    await connectReady(ctl, hub, { expected: [1] });
    ctl.receive({ v: 1, s: ctl.session + 1, q: 1, t: "ERROR", message: "old" });
    assert.equal(ctl.state, "ready");
    const promise = ctl.sendAction(action), oldQ = ctl.pending.q;
    const rejected = assert.rejects(promise, /STOP_ALL/);
    await ctl.emergencyStop(); await rejected;
    ctl.receive({ v: 1, s: ctl.session, q: oldQ, t: "DONE" });
    ctl.receive({ v: 1, s: ctl.session, q: oldQ, t: "ERROR", message: "late error" });
    assert.equal(ctl.state, "ready");
  } finally { await ctl.disconnect(); }
});

test("SPIKE times out preparation without repeating a RUN", async () => {
  const ctl = controller(), hub = simulator();
  const originalSend = hub.send.bind(hub); let runs = 0;
  hub.send = async (message) => { if (message.t === "RUN") { runs++; return; } return originalSend(message); };
  try {
    await connectReady(ctl, hub, { expected: [1] });
    await assert.rejects(ctl.sendAction(action), /ACK chuẩn bị/);
    assert.equal(runs, 1); assert.equal(ctl.state, "fault");
  } finally { await ctl.disconnect(); }
});

test("SPIKE firmware program stop or unexpected disconnect locks controls", async () => {
  const ctl = controller(), hub = simulator();
  try {
    await connectReady(ctl, hub);
    hub.dispatchEvent(new CustomEvent("hubstatus", { detail: { running: false } }));
    assert.equal(ctl.state, "fault");
    hub.simulateDisconnect(); assert.equal(ctl.state, "disconnected");
    assert.ok(ctl.nodes.every((node) => !node.online));
  } finally { await ctl.disconnect(); }
});

test("SPIKE stdout parser handles split UTF-8, combined lines, and debug output", () => {
  const transport = new SpikeTransport(), messages = [], logs = [];
  transport.addEventListener("message", (e) => messages.push(e.detail)); transport.addEventListener("log", (e) => logs.push(e.detail));
  const bytes = new TextEncoder().encode('debug\n@HR {"v":1,"s":7,"q":2,"t":"ERROR","message":"Não phụ"}\n@HR {"v":1,"s":7,"q":3,"t":"DONE"}\n');
  for (let i = 0; i < bytes.length; i += 7) {
    const chunk = new Uint8Array(1 + Math.min(7, bytes.length - i)); chunk[0] = 1; chunk.set(bytes.subarray(i, i + 7), 1);
    transport.receive(new DataView(chunk.buffer));
  }
  assert.equal(messages.length, 2); assert.equal(messages[0].message, "Não phụ"); assert.equal(logs[0].message, "debug");
});

test("SPIKE recovers a complete INPUT after truncated STATUS without acknowledging an action", async () => {
  const transport = new SpikeTransport(), received = [], errors = [];
  transport.helloSession = transport.flowSession = 8164049;
  transport.stdinFlow = true;
  transport.hubInputCount = 1878;
  transport.addEventListener("message", (event) => received.push(event.detail));
  transport.addEventListener("error", (event) => errors.push(event.detail));
  const pending = transport.waitForInput(1897);
  const wire = '@HR {"q":18,"s":8164049,"t":"STATUS","nodes":[{"moto@HR {"n":1897,"t":"INPUT","s":8164049,"v":1}\n';
  const bytes = new TextEncoder().encode(wire);
  for (let i = 0; i < bytes.length; i += 9) {
    transport.receive(new DataView(Uint8Array.of(1, ...bytes.subarray(i, i + 9)).buffer));
  }
  await pending;
  assert.equal(transport.hubInputCount, 1897);
  assert.deepEqual(errors, []);
  assert.deepEqual(received, []);
});

test("SPIKE receives READY after the exact truncated INPUT prefix from the supplied log", () => {
  const transport = new SpikeTransport(), messages = [], errors = [];
  transport.helloSession = 126527663;
  transport.helloEndCount = 80;
  transport.addEventListener("message", (event) => messages.push(event.detail));
  transport.addEventListener("error", (event) => errors.push(event.detail));
  const ready = { v: 1, q: 1, s: 126527663, t: "READY", inputCount: 99, helloInputCount: 80, stdinFlow: 1 };
  const bytes = new TextEncoder().encode('@HR {"n": 119, "t": "INPUT", "s"@HR ' + JSON.stringify(ready) + '\n');
  for (let i = 0; i < bytes.length; i += 11) {
    transport.receive(new DataView(Uint8Array.of(1, ...bytes.subarray(i, i + 11)).buffer));
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(messages, [ready]);
  assert.equal(transport.hubInputCount, 99);
  assert.equal(transport.lastInput, null);
  const corrupt = '@HR {"q":1,"t":"DONE"@HR ' + JSON.stringify(ready) + '\n';
  transport.receive(new DataView(Uint8Array.of(1, ...new TextEncoder().encode(corrupt)).buffer));
  assert.equal(errors[0].code, "BAD_JSON");
});

test("SPIKE times out a stuck GATT write without sending a retry or another command", async () => {
  const transport = new SpikeTransport({ writeTimeoutMs: 30 }), writes = [], errors = [];
  transport.connected = true;
  transport.characteristic = { writeValueWithResponse(packet) { writes.push(packet); return new Promise(() => {}); } };
  transport.addEventListener("error", (event) => errors.push(event.detail));
  const first = assert.rejects(transport.send({ v: 1, s: 4, q: 1, t: "PING" }), /Bluetooth chưa hoàn tất/);
  const second = assert.rejects(transport.send({ v: 1, s: 4, q: 2, t: "PING" }), /Lỗi ghi Bluetooth/);
  await Promise.all([first, second]);
  assert.equal(writes.length, 1);
  assert.equal(errors[0].code, "GATT_WRITE_TIMEOUT");
  assert.equal(transport.getDiagnostics().lastWrite.outcome, "timeout");
  assert.ok(transport.getDiagnostics().lastWrite.elapsedMs >= 20);
  assert.equal(transport.activeWrite, null);
  assert.equal(transport.connected, false);
});

test("SPIKE negotiates a complete one-packet PING and keeps RUN/STOP as JSON", async () => {
  const transport = new SpikeTransport(), writes = [];
  transport.connected = true;
  transport.characteristic = Object.assign(new EventTarget(), { async writeValueWithResponse(packet) {
    writes.push(packet.slice());
    if (transport.stdinFlow) hubReply(transport, { v: 1, s: 7, t: "INPUT", n: transport.sentBytes });
  } });
  await transport.send({ v: 1, s: 7, q: 1, t: "HELLO" });
  const helloCount = transport.sentBytes;
  hubReply(transport, { v: 1, s: 7, q: 1, t: "READY", stdinFlow: 1, compactPing: 1,
    helloInputCount: helloCount, inputCount: helloCount });
  assert.equal(transport.compactPing, true);
  writes.length = 0;
  await transport.send({ v: 1, s: 7, q: 1073741823, t: "PING" });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].length, 20);
  assert.equal(new TextDecoder().decode(writes[0].subarray(1)), "@P000000073fffffff\n");
  assert.equal(transport.lastWrite.outcome, "complete");
  const stop = { v: 1, s: 7, q: 3, t: "STOP" };
  writes.length = 0;
  await transport.send(stop);
  assert.equal(new TextDecoder().decode(Uint8Array.from(writes.flatMap(p => [...p.subarray(1)]))), JSON.stringify(stop) + "\n");
  await transport.disconnect();
  assert.equal(transport.compactPing, false);
});

test("SPIKE keeps JSON PING on a master without compact capability", async () => {
  const transport = new SpikeTransport(), writes = [];
  transport.connected = true;
  transport.characteristic = { async writeValueWithResponse(packet) {
    writes.push(...packet.subarray(1));
    if (transport.stdinFlow) hubReply(transport, { v: 1, s: 7, t: "INPUT", n: transport.sentBytes });
  } };
  await transport.send({ v: 1, s: 7, q: 1, t: "HELLO" });
  const count = transport.sentBytes;
  hubReply(transport, { v: 1, s: 7, q: 1, t: "READY", stdinFlow: 1, helloInputCount: count, inputCount: count });
  writes.length = 0;
  const ping = { v: 1, s: 7, q: 2, t: "PING" };
  await transport.send(ping);
  assert.equal(new TextDecoder().decode(Uint8Array.from(writes)), JSON.stringify(ping) + "\n");
});

test("SPIKE uses negotiated PONG credit to finish a PING without a separate INPUT", async () => {
  const transport = new SpikeTransport({ inputTimeoutMs: 50 });
  transport.connected = true;
  transport.helloSession = 7; transport.helloEndCount = 0;
  hubReply(transport, { v: 1, s: 7, q: 1, t: "READY", stdinFlow: 1, compactPing: 1, pongCredit: 1,
    helloInputCount: 0, inputCount: 0 });
  transport.characteristic = { async writeValueWithResponse() {
    hubReply(transport, { v: 1, s: 7, q: 2, t: "PONG", inputCount: transport.sentBytes });
  } };
  await transport.send({ v: 1, s: 7, q: 2, t: "PING" });
  assert.equal(transport.hubInputCount, 19);
  const credits = [];
  transport.addEventListener("inputcredit", e => credits.push(e.detail));
  for (const message of [{ s: 7, inputCount: 19 }, { s: 8, inputCount: 38 }, { s: 7, inputCount: 0 }]) {
    hubReply(transport, { v: 1, q: 2, t: "PONG", ...message });
  }
  assert.equal(credits.length, 0);
  assert.equal(transport.hubInputCount, 19);
});

test("SPIKE ignores PONG credit when READY did not negotiate it", () => {
  const transport = new SpikeTransport();
  transport.helloSession = 7; transport.helloEndCount = 0;
  hubReply(transport, { v: 1, s: 7, q: 1, t: "READY", stdinFlow: 1, helloInputCount: 0, inputCount: 0 });
  hubReply(transport, { v: 1, s: 7, q: 2, t: "PONG", inputCount: 19 });
  assert.equal(transport.hubInputCount, 0);
});

test("SPIKE negotiates 800ms heartbeat while keeping the original loss watchdog", async t => {
  const ctl = controller(), hub = simulator(), intervals = [];
  const originalInterval = globalThis.setInterval;
  t.mock.method(globalThis, "setInterval", (callback, ms) => { intervals.push(ms); return originalInterval(callback, ms); });
  const reply = hub.reply.bind(hub);
  hub.reply = (message, type, fields) => reply(message, type, type === "READY"
    ? { ...fields, pongCredit: 1, heartbeatMs: 800, hostLeaseMs: 3000 } : fields);
  try {
    await connectReady(ctl, hub, { expected: [] });
    assert.equal(ctl.heartbeatMs, 800);
    assert.equal(intervals.at(-1), 800);
    assert.equal(ctl.watchdogMs, 3020); // original configured watchdog calculation
    assert.equal(ctl.timings.watchdogMs, 100);
    ctl.heartbeats.set(29, performance.now() - 100);
    ctl.receive({ v: 1, s: ctl.session, q: 29, t: "PONG" });
    assert.ok(ctl.getDiagnostics().pongRttMs >= 90);
    assert.equal(ctl.heartbeats.has(29), false);
  } finally { await ctl.disconnect(); }
});

test("SPIKE retains consumption evidence when Windows never finishes a GATT write", async () => {
  const transport = new SpikeTransport({ writeTimeoutMs: 30 });
  transport.connected = true; transport.stdinFlow = true; transport.flowSession = 7; transport.compactPing = true;
  transport.characteristic = { writeValueWithResponse() {
    hubReply(transport, { v: 1, s: 7, t: "INPUT", n: transport.sentBytes });
    return new Promise(() => {});
  } };
  await assert.rejects(transport.send({ v: 1, s: 7, q: 2, t: "PING" }), /Bluetooth chưa hoàn tất/);
  assert.equal(transport.lastWrite.expectedCredit, 19);
  assert.equal(transport.lastWrite.read, 19);
  assert.equal(transport.lastWrite.outcome, "timeout");
  assert.equal(transport.connected, false);
});

test("SPIKE schedules a PING on hub status and honors the advertised bounded heartbeat window", async (t) => {
  const ctl = new SpikeController(logger);
  const hub = new SpikeSimulator({ prepareMs: 10 });
  const reply = hub.reply.bind(hub), send = hub.send.bind(hub);
  const pings = [];
  hub.reply = (message, type, fields) => reply(message, type, type === "READY" ? { ...fields, hostLeaseMs: 3000 } : fields);
  hub.send = (message) => { if (message.t === "PING") pings.push(message); return send(message); };
  try {
    await connectReady(ctl, hub);
    clearInterval(ctl.timer); ctl.timer = null;
    let now = ctl.lastReply + 2400;
    t.mock.method(Date, "now", () => now);
    hub.dispatchEvent(new CustomEvent("hubstatus", { detail: { running: true } }));
    assert.equal(ctl.state, "ready");
    assert.equal(pings.length, 1);
    assert.equal(ctl.lastReply, now);
    hub.dispatchEvent(new CustomEvent("hubstatus", { detail: { running: true } }));
    assert.equal(pings.length, 1);
    await Promise.resolve();
    now += 3401;
    hub.dispatchEvent(new CustomEvent("hubstatus", { detail: { running: true } }));
    assert.equal(ctl.state, "fault");
    assert.equal(pings.length, 1);
  } finally { await ctl.disconnect(); }
});

test("SPIKE reports the malformed wire frame and active command once before a disconnect", async (t) => {
  const logger = new DebugLogger(), ctl = new SpikeController(logger), transport = new SpikeTransport();
  transport.connect = async () => { transport.connected = true; transport.hubRunning = true; transport.firmware = "4.0.1"; };
  transport.send = async () => {};
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url, options, body: JSON.parse(options.body) });
    return Response.json({ id: "trace1234" }, { status: 201 });
  });
  bindSpikeFaultReports(ctl, "performance", () => "test-csrf");
  await ctl.connect(transport, { expected: [1] });
  const attempt = assert.rejects(ctl.prepareMaster(), /JSON/);
  logger.add({ direction: "TX", event: "PING", message: "PING trace" });
  transport.lastWrite = { type: "PING", offset: 0, size: 20, expectedCredit: 19,
    elapsedMs: 1800, outcome: "timeout", read: 19, visibility: "visible", gattConnected: true };
  for (let i = 0; i < 15; i++) logger.add({ event: "HUB_STATUS", message: `status ${i}` });
  const raw = '@HR {"t":"STATUS"';
  transport.receive(new DataView(Uint8Array.of(1, ...new TextEncoder().encode(raw + "\n")).buffer));
  await attempt;
  transport.closed("BLE lost");
  await sleep(0);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/api/admin/robot-faults");
  assert.equal(requests[0].options.headers["X-CSRF-Token"], "test-csrf");
  assert.deepEqual(requests[0].body.last_write, transport.lastWrite);
  assert.equal(requests[0].body.recent.filter((entry) => entry.event === "HUB_STATUS").length, 1);
  assert.ok(requests[0].body.recent.some((entry) => entry.event === "PING"));
  const { phase, code, command, wire, firmware, expected } = requests[0].body;
  assert.deepEqual({ phase, code, command, wire, firmware, expected }, {
    phase: "handshaking", code: "BAD_JSON", command: "HELLO", wire: raw, firmware: "4.0.1", expected: [1],
  });
  assert.match(logger.entries.find((entry) => entry.event === "VPS_LOG").message, /trace1234/);
  await ctl.disconnect();
});

test("SPIKE re-preparing on the same link discards the previous incomplete stdout frame", async () => {
  const transport = new SpikeTransport(), messages = [], errors = [];
  transport.connected = true;
  transport.characteristic = { async writeValueWithResponse() {} };
  transport.addEventListener("message", (event) => messages.push(event.detail));
  transport.addEventListener("error", (event) => errors.push(event.detail));
  const receive = (line) => transport.receive(new DataView(Uint8Array.of(1, ...new TextEncoder().encode(line)).buffer));
  receive('@HR {"s":1,"t":"STATUS"');
  await transport.send({ v: 1, s: 2, q: 1, t: "HELLO" });
  receive('@HR {"v":1,"s":2,"q":1,"t":"READY"}\n');
  assert.deepEqual(errors, []);
  assert.deepEqual(messages, [{ v: 1, s: 2, q: 1, t: "READY" }]);
});

test("SPIKE discards the truncated STATUS from the reported previous session and waits for current READY", async () => {
  const ctl = new SpikeController(new DebugLogger()), transport = new SpikeTransport();
  transport.connect = async () => { transport.connected = true; transport.hubRunning = true; };
  transport.characteristic = new EventTarget();
  transport.characteristic.writeValueWithResponse = async () => {};
  const receive = (line) => transport.receive(new DataView(Uint8Array.of(1, ...new TextEncoder().encode(line + "\n")).buffer));
  try {
    await ctl.connect(transport, { expected: [1] });
    const preparing = ctl.prepareMaster();
    const stale = '@HR {"q": 1, "s": 922348878, "t": "STATUS", "nodes": [{"state": "stopped", "id": 0, "error": 0, "online": true, "motorMask": 63}, {"state": "stopped", "id": 1, orMask": 59}], "v": 1}';
    receive(stale);
    receive(stale.replace("922348878", String(ctl.session)));
    receive('@HR {"v":1,"s":922348878,"t":"INPUT","n":400}');
    assert.equal(transport.lastInput, null);
    assert.equal(ctl.state, "handshaking");
    assert.equal(ctl.actionEnabled, false);
    assert.equal(transport.droppedStatus, 2);
    receive(`@HR {"v":1,"s":${ctl.session},"q":1,"t":"READY","stdinFlow":1,"hostInputLease":1,"hostLeaseMs":3000,"inputCount":0,"helloInputCount":0}`);
    await preparing;
    assert.equal(ctl.getDiagnostics().watchdogMs, 3400);
    receive(`@HR {"v":1,"s":${ctl.session},"q":9,"t":"DONE"`);
    assert.equal(ctl.state, "fault");
  } finally { await ctl.disconnect(); }
});

test("SPIKE serializes fragmented GATT writes and gives STOP priority between lines", async () => {
  const transport = new SpikeTransport(), writes = [];
  transport.connected = true; transport.maxWrite = 12;
  transport.characteristic = { async writeValueWithResponse(packet) { writes.push(packet.slice()); await sleep(1); } };
  const first = transport.send({ t: "RUN", q: 1, angle: 45 });
  const skipped = transport.send({ t: "RUN", q: 2 }); const rejected = assert.rejects(skipped, /STOP/);
  transport.clearNormalQueue();
  const stop = transport.send({ t: "STOP", q: 3 }, { priority: true });
  await Promise.all([first, stop, rejected]);
  assert.ok(writes.every((packet) => packet[0] === 6 && packet.length <= 12));
  const stdout = new TextDecoder().decode(Uint8Array.from(writes.flatMap((packet) => [...packet.subarray(1)])));
  assert.deepEqual(stdout.trim().split("\n").map(JSON.parse).map((m) => m.q), [1, 3]);
});

test("SPIKE preserves STOP priority while waiting for input consumption", async () => {
  const transport = new SpikeTransport(), writes = [];
  transport.connected = true;
  transport.helloEndCount = 0; transport.helloSession = 7;
  hubReply(transport, { v: 1, s: 7, q: 1, t: "READY", stdinFlow: 1, helloInputCount: 0, inputCount: 0 });
  transport.characteristic = Object.assign(new EventTarget(), { async writeValueWithResponse(packet) {
    writes.push(packet.slice());
    await sleep(10);
    hubReply(transport, { v: 1, s: 7, t: "INPUT", n: transport.sentBytes });
  } });
  const first = transport.send({ v: 1, s: 7, q: 2, t: "RUN", angle: 45 });
  const skipped = transport.send({ v: 1, s: 7, q: 3, t: "RUN" });
  const rejected = assert.rejects(skipped, /STOP/);
  transport.clearNormalQueue();
  const stop = transport.send({ v: 1, s: 7, q: 4, t: "STOP" }, { priority: true });
  await Promise.all([first, stop, rejected]);
  const text = new TextDecoder().decode(Uint8Array.from(writes.flatMap((packet) => [...packet.subarray(1)])));
  assert.deepEqual(text.trim().split("\n").map(JSON.parse).map((message) => message.q), [2, 4]);
  await transport.disconnect();
});

test("SPIKE reads profile/capabilities and subscribes using a mock GATT server", async () => {
  await withGatt(async (transport) => {
    await transport.connect();
    assert.equal(transport.connected, true); assert.equal(transport.maxWrite, 20);
    assert.equal(transport.hubMaxWrite, 512); assert.equal(transport.firmware, "4.0.1");
    assert.equal(transport.hubRunning, true);
    assert.equal(transport.hubStatus.selectedSlot, 3); assert.equal(transport.hubStatus.programId, 3);
  });
});

test("SPIKE sends HELLO and RUN through a 63-byte stdin despite a 512-byte GATT capability", async () => {
  const pending = [], received = [], writesAt = [];
  const hello = { v: 1, s: 1057380840, q: 1, t: "HELLO", expected: [], team: 2026, channel: 40 };
  const run = { v: 1, s: 1057380840, q: 2, t: "RUN", targets: [0, 1, 2, 3, 4, 5, 6, 7, 8], op: 103, port: 0, speed: 120, angle: 45, ms: 30000 };
  const write = async (packet) => {
    if (pending.length + packet.length - 1 > 63) throw new DOMException("GATT Error Unknown.", "NetworkError");
    pending.push(...packet.subarray(1)); writesAt.push(performance.now());
  };
  const oldHelloPacket = new Uint8Array([6, ...new TextEncoder().encode(JSON.stringify(hello) + "\n")]);
  await assert.rejects(write(oldHelloPacket), /GATT Error Unknown/);
  const drain = setInterval(() => { received.push(...pending.splice(0)); }, 10);
  try {
    await withGatt(async (transport, { writes }) => {
      await transport.connect();
      await Promise.all([transport.send(hello), transport.send(run)]);
      assert.ok(writes.length > 2 && writes.every((packet) => packet[0] === 6 && packet.length <= 20));
      assert.ok(writesAt.slice(1).every((at, i) => at - writesAt[i] >= 15), "stdin writes must be paced");
      received.push(...pending.splice(0));
      const lines = new TextDecoder().decode(new Uint8Array(received)).trim().split("\n").map(JSON.parse);
      assert.deepEqual(lines, [hello, run]);
    }, { write });
  } finally { clearInterval(drain); }
});

test("SPIKE keeps Bluetooth connected with no HELLO or PING while the master is stopped", async () => {
  await withGatt(async (transport, { writes }) => {
    const ctl = controller();
    try {
      await ctl.connect(transport);
      await sleep(60);
      assert.equal(writes.length, 0); assert.equal(ctl.state, "connected");
      assert.equal(ctl.connected, true); assert.equal(ctl.prepareEnabled, true);
      assert.equal(ctl.actionEnabled, false); assert.equal(ctl.stopEnabled, false);
      assert.throws(() => ctl.sendAction(action), /chưa sẵn sàng/);
    } finally { await ctl.disconnect(); }
  }, { running: false });
});

test("SPIKE starts the selected slot only on prepare, then HELLO/READY unlock tests", async () => {
  let reportRunning, reference;
  const received = [];
  await withGatt(async (transport, { writes, sendStatus }) => {
    reference = transport; reportRunning = () => sendStatus(true);
    const ctl = new SpikeController(logger, { heartbeatMs: 1000, handshakeMs: 2000 });
    try {
      await ctl.connect(transport);
      assert.equal(writes.length, 0);
      const preparing = ctl.prepareMaster();
      assert.equal(ctl.state, "starting"); assert.equal(ctl.actionEnabled, false);
      await assert.rejects(ctl.prepareMaster(), /chờ thao tác/i);
      await preparing;
      assert.deepEqual([...writes[0]], [1, 3]); // Current slot from profile 1.5 status.
      assert.equal(ctl.state, "ready"); assert.equal(ctl.actionEnabled, true);
      assert.ok(writes.slice(1).every((packet) => packet[0] === 6));
    } finally { await ctl.disconnect(); }
  }, { running: false, write: async (packet) => {
    if (packet[0] === 1) { setTimeout(reportRunning, 5); return; }
    received.push(...packet.subarray(1));
    if (received.at(-1) === 10) {
      const hello = JSON.parse(new TextDecoder().decode(Uint8Array.from(received)));
      assert.equal(hello.t, "HELLO");
      hubReply(reference, { v: 1, s: hello.s, q: hello.q, t: "STATUS", nodes: [{ id: 0, online: true }] });
      hubReply(reference, { v: 1, s: hello.s, q: hello.q, t: "READY", stdinFlow: 1, hostInputLease: 1 });
    }
  } });
});

test("SPIKE running master still waits for a separate prepare click", async () => {
  const ctl = controller(), hub = simulator(), messages = [];
  hub.hubRunning = true;
  const send = hub.send.bind(hub); hub.send = (message) => { messages.push(message); return send(message); };
  hub.startProgram = () => { throw new Error("Must not restart a running master"); };
  try {
    await ctl.connect(hub); await sleep(40);
    assert.equal(messages.length, 0); assert.equal(ctl.state, "connected");
    await ctl.prepareMaster();
    assert.equal(messages[0].t, "HELLO"); assert.equal(ctl.actionEnabled, true);
  } finally { await ctl.disconnect(); }
});

test("SPIKE start failure retains Bluetooth for manual start and a fresh READY", async () => {
  const ctl = controller(), hub = simulator(), messages = [];
  const send = hub.send.bind(hub);
  hub.send = (message) => { messages.push(message); return send(message); };
  let attempts = 0;
  hub.startProgram = async () => { attempts++; throw new Error("Slot chưa chạy được"); };
  try {
    await ctl.connect(hub);
    await assert.rejects(ctl.prepareMaster(), /Slot/);
    await sleep(40);
    assert.equal(attempts, 1); assert.equal(messages.length, 0);
    assert.equal(ctl.connected, true); assert.equal(ctl.prepareEnabled, true);
    assert.equal(ctl.actionEnabled, false); assert.equal(ctl.stopEnabled, false);
    const failedSession = ctl.session;
    hub.hubRunning = true; // Operator starts the saved master with its hub button.
    await ctl.prepareMaster();
    assert.notEqual(ctl.session, failedSession);
    assert.equal(attempts, 1); assert.equal(messages[0].t, "HELLO");
    assert.equal(ctl.state, "ready");
  } finally { await ctl.disconnect(); }
});

test("SPIKE can restart a stopped master without reconnecting Bluetooth", async () => {
  const ctl = controller(), hub = simulator();
  try {
    await connectReady(ctl, hub);
    hub.hubRunning = false;
    hub.dispatchEvent(new CustomEvent("hubstatus", { detail: { running: false } }));
    assert.equal(ctl.state, "fault"); assert.equal(ctl.connected, true);
    assert.equal(ctl.actionEnabled, false); assert.equal(ctl.prepareEnabled, true);
    await ctl.prepareMaster();
    assert.equal(ctl.state, "ready"); assert.equal(hub.hubRunning, true);
  } finally { await ctl.disconnect(); }
});

test("SPIKE disconnect during start cannot send HELLO or resurrect READY", async () => {
  const ctl = controller(), hub = simulator();
  let completeStart;
  hub.startProgram = () => new Promise((resolve) => { completeStart = resolve; });
  let sends = 0;
  hub.send = async () => { sends++; };
  await ctl.connect(hub);
  const preparing = ctl.prepareMaster();
  const rejected = assert.rejects(preparing, /Bluetooth đã ngắt/);
  await ctl.disconnect();
  completeStart();
  await rejected;
  assert.equal(sends, 0); assert.equal(ctl.state, "disconnected");
  assert.equal(ctl.transport, null); assert.equal(ctl.timer, null);
});

test("SPIKE waits for delayed firmware status before allowing the first write", async () => {
  await withGatt(async (transport, { writes }) => {
    const connecting = transport.connect();
    await sleep(10);
    assert.equal(transport.connected, false); assert.equal(transport.hubRunning, null);
    assert.equal(writes.length, 0);
    await connecting;
    assert.equal(transport.hubRunning, true);
    await transport.send({ t: "HELLO", q: 1 });
    assert.ok(writes.length > 0);
  }, { statusDelayMs: 35 });
});

test("SPIKE cancels connection without HELLO when notifications never deliver status", async () => {
  await withGatt(async (transport, { writes, device }) => {
    const ctl = controller();
    await assert.rejects(connectReady(ctl, transport), /Không nhận được trạng thái hub/);
    assert.equal(writes.length, 0); assert.equal(device.gatt.connected, false);
    assert.equal(ctl.transport, null); assert.equal(ctl.state, "fault");
  }, { notifyStatus: false, statusTimeoutMs: 25 });
});

test("SPIKE rejects cached characteristics lacking write or notify before HELLO", async () => {
  for (const properties of [{ write: false, notify: true }, { write: true, notify: false }]) {
    await withGatt(async (transport, { writes }) => {
      await assert.rejects(transport.connect(), /không hỗ trợ write\/notify/);
      assert.equal(writes.length, 0);
    }, { properties });
  }
});

test("SPIKE aborts status wait immediately when Bluetooth disconnects", async () => {
  await withGatt(async (transport, { device, writes }) => {
    const connecting = transport.connect();
    const rejected = assert.rejects(connecting, /ngắt trước khi gửi trạng thái/);
    await sleep(5);
    device.gatt.connected = false;
    device.dispatchEvent(new Event("gattserverdisconnected"));
    await rejected; assert.equal(writes.length, 0);
  }, { notifyStatus: false });
});

test("SPIKE reports the failing GATT fragment and never retries an uncertain write", async () => {
  await withGatt(async (transport, { writes, device }) => {
    await transport.connect();
    const errors = []; transport.addEventListener("error", (event) => errors.push(event.detail.error));
    const sending = transport.send({ v: 1, s: 7, q: 1, t: "HELLO", expected: [], team: 2026, channel: 40 });
    const queued = transport.send({ v: 1, s: 7, q: 2, t: "RUN" });
    await Promise.all([
      assert.rejects(sending, /HELLO.*20 byte.*GATT Error Unknown/),
      assert.rejects(queued, /Lỗi ghi Bluetooth/),
    ]);
    assert.equal(writes.length, 1); assert.equal(transport.connected, false);
    assert.equal(device.gatt.connected, false);
    assert.equal(errors.length, 1);
  }, { write: async () => { throw new DOMException("GATT Error Unknown.", "NotSupportedError"); } });
});

test("SPIKE waits for consumed-input credits despite a slow hub and counter wrap", async () => {
  let transportRef, count = 65520, buffered = 0, maxBuffered = 0;
  const received = [], timers = [];
  await withGatt(async (transport) => {
    transportRef = transport;
    try {
      await transport.connect();
      const hello = { v: 1, s: 7, q: 1, t: "HELLO", expected: [], team: 2026, channel: 40 };
      await transport.send(hello);
      hubReply(transport, { v: 1, s: 7, q: 1, t: "READY", stdinFlow: 1, inputCount: count, helloInputCount: count });
      assert.equal(transport.stdinFlow, true);
      const messages = [2, 3, 4].map((q) => ({ v: 1, s: 7, q, t: "PING" }));
      messages.push({ v: 1, s: 7, q: 5, t: "STOP" });
      await Promise.all(messages.map((message) => transport.send(message)));
      assert.ok(maxBuffered <= 19, "GATT acceptance must not allow more input before consumption");
      assert.deepEqual(new TextDecoder().decode(Uint8Array.from(received)).trim().split("\n").map(JSON.parse), [hello, ...messages]);
    } finally { timers.forEach(clearTimeout); }
  }, { write: async (packet) => {
    if (!transportRef.stdinFlow) { count = (count + packet.length - 1) & 65535; received.push(...packet.subarray(1)); return; }
    buffered += packet.length - 1; maxBuffered = Math.max(maxBuffered, buffered);
    if (buffered > 63) throw new DOMException("GATT Error Unknown.", "NotSupportedError");
    timers.push(setTimeout(() => {
      count = (count + packet.length - 1) & 65535;
      buffered -= packet.length - 1; received.push(...packet.subarray(1));
      hubReply(transportRef, { v: 1, s: 7, t: "INPUT", n: count });
    }, 65));
  } });
});

test("SPIKE aligns credits to HELLO even when a PING was sent before delayed READY", async () => {
  let reference, count = 120;
  await withGatt(async (transport) => {
    reference = transport;
    await transport.connect();
    await transport.send({ v: 1, s: 7, q: 1, t: "HELLO" });
    const helloCount = count;
    await transport.send({ v: 1, s: 7, q: 2, t: "PING" });
    hubReply(transport, { v: 1, s: 7, t: "INPUT", n: count });
    hubReply(transport, { v: 1, s: 7, q: 1, t: "READY", stdinFlow: 1, helloInputCount: helloCount, inputCount: count });
    assert.equal(transport.inputBase, 120);
    await transport.send({ v: 1, s: 7, q: 3, t: "STOP" });
  }, { write: async (packet) => {
    count = (count + packet.length - 1) & 65535;
    if (reference.stdinFlow) hubReply(reference, { v: 1, s: 7, t: "INPUT", n: count });
  } });
});

test("SPIKE times out missing input credit without repeating a fragment or queued RUN", async () => {
  await withGatt(async (transport, { writes }) => {
    await transport.connect();
    transport.helloEndCount = 0;
    transport.helloSession = 7;
    hubReply(transport, { v: 1, s: 7, q: 1, t: "READY", stdinFlow: 1, helloInputCount: 0, inputCount: 0 });
    const ping = transport.send({ v: 1, s: 7, q: 2, t: "PING" });
    const run = transport.send({ v: 1, s: 7, q: 3, t: "RUN" });
    hubReply(transport, { v: 1, s: 8, t: "INPUT", n: 19 }); // A different session cannot release the sender.
    await Promise.all([assert.rejects(ping, /chưa xác nhận đọc/), assert.rejects(run, /Lỗi ghi Bluetooth/)]);
    assert.equal(writes.length, 1); assert.equal(transport.connected, false);
  }, { inputTimeoutMs: 25 });
});

test("SPIKE slow RUN input credits keep watchdog alive until ACK without extending DONE timeout", async () => {
  let reference, slow = false, session = 0, count = 0, line = "";
  const timers = [], faults = [];
  await withGatt(async (transport) => {
    reference = transport;
    const ctl = new SpikeController(logger);
    ctl.addEventListener("fault", (event) => faults.push(event.detail.message));
    try {
      await connectReady(ctl, transport);
      clearInterval(ctl.timer); ctl.timer = null; // Deliberately no complete PING while RUN is in flight.
      slow = true;
      const before = performance.now();
      await ctl.sendAction({ opcode: 101, targets: [0], timeoutMs: 10000 });
      assert.ok(performance.now() - before > 2200, "Replay the real log's multi-second RUN transmission");
      assert.deepEqual(faults, []); assert.equal(ctl.state, "ready");
    } finally { timers.forEach(clearTimeout); await ctl.disconnect(); }
  }, { write: async (packet) => {
    count = (count + packet.length - 1) & 65535;
    line += new TextDecoder().decode(packet.subarray(1));
    const credit = count;
    let end;
    while ((end = line.indexOf("\n")) >= 0) {
      const message = JSON.parse(line.slice(0, end)); line = line.slice(end + 1); session = message.s;
      const common = { v: 1, s: session, q: message.q };
      if (message.t === "HELLO") {
        hubReply(reference, { ...common, t: "STATUS", nodes: [{ id: 0, online: true }] });
        hubReply(reference, { ...common, t: "READY", stdinFlow: 1, hostInputLease: 1, inputCount: count, helloInputCount: count });
      } else if (message.t === "RUN") {
        timers.push(setTimeout(() => {
          hubReply(reference, { ...common, t: "ACK" });
          timers.push(setTimeout(() => hubReply(reference, { ...common, t: "DONE" }), 50));
        }, 600));
      } else if (message.t === "PING") hubReply(reference, { ...common, t: "PONG" });
    }
    const inputSession = session;
    timers.push(setTimeout(() => hubReply(reference, { v: 1, s: inputSession, t: "INPUT", n: credit }), slow ? 400 : 0));
  } });
});

test("SPIKE waits for transmission to finish before starting the ACK preparation deadline", async () => {
  const ctl = controller(), hub = simulator(), send = hub.send.bind(hub);
  let creditTimer;
  hub.send = async (message) => {
    if (message.t !== "RUN") return send(message);
    creditTimer = setInterval(() => hub.dispatchEvent(new CustomEvent("inputcredit", { detail: { session: message.s } })), 30);
    await sleep(200);
    clearInterval(creditTimer);
    setTimeout(() => {
      hub.reply(message, "ACK"); hub.reply(message, "DONE");
    }, 60);
  };
  try {
    await connectReady(ctl, hub);
    await ctl.sendAction({ opcode: 101, targets: [0], timeoutMs: 1000 });
    assert.equal(ctl.state, "ready");
  } finally { clearInterval(creditTimer); await ctl.disconnect(); }
});

test("SPIKE old-sequence fatal hub faults interrupt a newer in-flight RUN only once", async () => {
  const faults = [], ctl = controller(), hub = simulator({ runMs: 500 });
  ctl.addEventListener("fault", (event) => faults.push(event.detail.message));
  try {
    await connectReady(ctl, hub);
    const running = ctl.sendAction({ ...action, targets: [0] });
    const rejected = assert.rejects(running, /Mất tín hiệu web/);
    ctl.receive({ v: 1, s: ctl.session, q: 1, t: "ERROR", fatal: true, message: "Mất tín hiệu web" });
    await rejected;
    ctl.fail(new Error("Hủy do lỗi kết nối"));
    assert.deepEqual(faults, ["Mất tín hiệu web"]);
    assert.equal(ctl.stateMessage, "Mất tín hiệu web");
  } finally { await ctl.disconnect(); }
});

test("SPIKE duplicate, backward and other-session INPUT credits cannot renew liveness", () => {
  const transport = new SpikeTransport(), credits = [];
  transport.helloSession = 7; transport.helloEndCount = 0;
  hubReply(transport, { v: 1, s: 7, q: 1, t: "READY", stdinFlow: 1, helloInputCount: 100, inputCount: 100 });
  transport.addEventListener("inputcredit", (event) => credits.push(event.detail));
  for (const message of [{ s: 7, n: 119 }, { s: 7, n: 119 }, { s: 7, n: 100 }, { s: 8, n: 138 }]) {
    hubReply(transport, { v: 1, t: "INPUT", ...message });
  }
  assert.deepEqual(credits, [{ session: 7, count: 119 }]);
  assert.equal(transport.hubInputCount, 119);
});

test("SPIKE rejects the old master READY from the supplied log before unlocking RUN", async () => {
  let reference, line = "";
  await withGatt(async (transport, { writes }) => {
    reference = transport;
    const ctl = new SpikeController(logger, { heartbeatMs: 1000, handshakeMs: 2000 });
    try {
      await ctl.connect(transport);
      await assert.rejects(ctl.prepareMaster(), /master cũ.*slot 3/);
      assert.equal(ctl.connected, true); assert.equal(ctl.actionEnabled, false);
      assert.equal(ctl.timer, null); assert.equal(ctl.masterInfo.inputLease, false);
      assert.throws(() => ctl.sendAction({ opcode: 101 }), /chưa sẵn sàng/);
      const messages = new TextDecoder().decode(Uint8Array.from(writes.flatMap(packet => [...packet.subarray(1)]))).trim().split("\n").map(JSON.parse);
      assert.ok(messages.every(message => message.t !== "RUN"));
      await ctl.disconnect();
      assert.equal(ctl.getDiagnostics().master.inputLease, false, "Keep the version evidence in exported logs after disconnect");
    } finally { await ctl.disconnect(); }
  }, { write: async (packet) => {
    line += new TextDecoder().decode(packet.subarray(1));
    if (!line.endsWith("\n")) return;
    const hello = JSON.parse(line); line = "";
    const count = reference.sentBytes;
    hubReply(reference, { v: 1, s: hello.s, q: hello.q, t: "READY", stdinFlow: 1, inputCount: count, helloInputCount: count });
  } });
});

test("SPIKE requires both master capabilities and accepts the corrected READY", async () => {
  for (const flags of [{ stdinFlow: 1 }, { hostInputLease: 1 }, { stdinFlow: 1, hostInputLease: 1 }]) {
    const ctl = controller(), hub = simulator(), send = hub.send.bind(hub);
    hub.send = async message => {
      if (message.t !== "HELLO") return send(message);
      setTimeout(() => hub.reply(message, "READY", { ...flags, masterBuild: "spike-master-input-lease-1" }), 5);
    };
    try {
      await ctl.connect(hub);
      if (flags.stdinFlow && flags.hostInputLease) {
        await ctl.prepareMaster();
        assert.equal(ctl.actionEnabled, true);
        assert.equal(ctl.getDiagnostics().master.build, "spike-master-input-lease-1");
      } else {
        await assert.rejects(ctl.prepareMaster(), /master cũ/);
        assert.equal(ctl.actionEnabled, false);
      }
    } finally { await ctl.disconnect(); }
  }
});
