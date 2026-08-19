import assert from "node:assert/strict";
import test from "node:test";

import { ControllerState, Ev3Controller } from "../../ev3_control_web/static/js/controller.js";
import { DebugLogger } from "../../ev3_control_web/static/js/logger.js";
import { SimulatorTransport } from "../../ev3_control_web/static/js/simulator.js";

function config() {
  return {
    mailboxes: { command: "cmd", ready: "ready", ack: "ack", done: "done", error: "error" },
    opcodes: { hello: 90, heartbeat: 91, stopAll: 99 },
    timings: {
      baudRate: 115200,
      handshakeTimeoutMs: 150,
      ackTimeoutMs: 70,
      heartbeatIntervalMs: 100,
      watchdogMs: 500,
    },
  };
}

const button = { opcode: 2, label: "Nâng tay", timeoutMs: 250 };

test("completes handshake and a one-shot action", async () => {
  const cfg = config();
  const simulator = new SimulatorTransport(cfg, { ackDelayMs: 5, doneDelayMs: 10, chunkFrames: true });
  const controller = new Ev3Controller(cfg, new DebugLogger());
  await controller.connect(simulator, "simulator");
  assert.equal(controller.state, ControllerState.READY);
  const result = await controller.sendAction(button);
  assert.equal(controller.state, ControllerState.READY);
  // Heartbeat bắt đầu ngay sau READY và có thể đã dùng sequence tiếp theo.
  assert.ok(result.sequenceId >= 2);
  assert.ok(result.doneLatencyMs >= 0);
  await controller.disconnect();
});

test("enters fault when action ACK is lost", async () => {
  const cfg = config();
  const simulator = new SimulatorTransport(cfg, { ackDelayMs: 5, doneDelayMs: 200, chunkFrames: false });
  const controller = new Ev3Controller(cfg, new DebugLogger());
  await controller.connect(simulator, "simulator");
  simulator.setOptions({ dropAck: true, dropDone: true });
  await assert.rejects(controller.sendAction(button), /ACK/);
  assert.equal(controller.state, ControllerState.FAULT);
  await controller.disconnect();
});

test("enters fault when HELLO does not receive READY in time", async () => {
  const cfg = config();
  const simulator = new SimulatorTransport(cfg, { ackDelayMs: 300, chunkFrames: false });
  const controller = new Ev3Controller(cfg, new DebugLogger());
  await assert.rejects(controller.connect(simulator, "simulator"), /READY/);
  assert.equal(controller.state, ControllerState.FAULT);
  assert.equal(controller.actionEnabled, false);
  await controller.disconnect();
});

test("does not retry an action when DONE times out", async () => {
  const cfg = config();
  const logger = new DebugLogger();
  const simulator = new SimulatorTransport(cfg, { ackDelayMs: 5, doneDelayMs: 200, chunkFrames: false });
  const controller = new Ev3Controller(cfg, logger);
  await controller.connect(simulator, "simulator");
  await assert.rejects(controller.sendAction({ ...button, timeoutMs: 30 }), /DONE/);
  const actionPackets = logger.entries.filter((entry) => entry.direction === "TX" && entry.opcode === button.opcode);
  assert.equal(actionPackets.length, 1);
  assert.equal(controller.state, ControllerState.FAULT);
  await controller.disconnect();
});

test("emergency stop returns the controller to ready", async () => {
  const cfg = config();
  const simulator = new SimulatorTransport(cfg, { ackDelayMs: 5, doneDelayMs: 10, chunkFrames: false });
  const controller = new Ev3Controller(cfg, new DebugLogger());
  await controller.connect(simulator, "simulator");
  await controller.emergencyStop();
  assert.equal(controller.state, ControllerState.READY);
  assert.equal(controller.metrics.lastCommand, "DỪNG KHẨN CẤP");
  await controller.disconnect();
});

test("malformed data locks actions in fault state", async () => {
  const cfg = config();
  const simulator = new SimulatorTransport(cfg, { ackDelayMs: 5, chunkFrames: false });
  const controller = new Ev3Controller(cfg, new DebugLogger());
  await controller.connect(simulator, "simulator");
  simulator.emitMalformedPacket();
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(controller.state, ControllerState.FAULT);
  assert.equal(controller.actionEnabled, false);
  assert.equal(controller.stopEnabled, true);
  await controller.disconnect();
});

test("unexpected disconnect rejects the running action and locks STOP", async () => {
  const cfg = config();
  const simulator = new SimulatorTransport(cfg, { ackDelayMs: 5, doneDelayMs: 200, chunkFrames: false });
  const controller = new Ev3Controller(cfg, new DebugLogger());
  await controller.connect(simulator, "simulator");
  const action = controller.sendAction(button);
  await new Promise((resolve) => setTimeout(resolve, 15));
  simulator.simulateDisconnect();
  await assert.rejects(action, /mất kết nối/);
  assert.equal(controller.state, ControllerState.DISCONNECTED);
  assert.equal(controller.actionEnabled, false);
  assert.equal(controller.stopEnabled, false);
});

test("a long action is not faulted when EV3 cannot ACK heartbeat while busy", async () => {
  const cfg = config();
  cfg.timings.heartbeatIntervalMs = 10;
  cfg.timings.watchdogMs = 25;
  const simulator = new SimulatorTransport(cfg, {
    ackDelayMs: 5,
    doneDelayMs: 70,
    dropHeartbeatAck: true,
    chunkFrames: false,
  });
  const controller = new Ev3Controller(cfg, new DebugLogger());
  await controller.connect(simulator, "simulator");
  const result = await controller.sendAction({ ...button, timeoutMs: 150 });
  assert.ok(result.doneLatencyMs >= 60);
  assert.equal(controller.state, ControllerState.READY);
  await controller.disconnect();
});
