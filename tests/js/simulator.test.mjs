import assert from "node:assert/strict";
import test from "node:test";

import {
  FrameParser,
  buildNumericMailboxPacket,
  decodeFrame,
  packWireValue,
} from "../../ev3_control_web/static/js/protocol.js";
import { SimulatorTransport } from "../../ev3_control_web/static/js/simulator.js";

const config = {
  mailboxes: { command: "cmd", ready: "ready", ack: "ack", done: "done", error: "error" },
  opcodes: { hello: 90, heartbeat: 91, stopAll: 99 },
};

function capture(transport) {
  const parser = new FrameParser();
  const frames = [];
  transport.addEventListener("data", (event) => {
    for (const packet of parser.push(event.detail.bytes)) frames.push(decodeFrame(packet));
  });
  return frames;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("duplicate action sequence returns DONE without executing again", async () => {
  const simulator = new SimulatorTransport(config, { ackDelayMs: 1, doneDelayMs: 2, chunkFrames: true });
  const frames = capture(simulator);
  await simulator.connect();
  const packet = buildNumericMailboxPacket("cmd", packWireValue(10, 4), 1);

  await simulator.send(packet);
  await wait(10);
  assert.deepEqual(frames.map((frame) => frame.mailbox), ["ack", "done"]);

  frames.length = 0;
  await simulator.send(packet);
  await wait(10);
  assert.deepEqual(frames.map((frame) => frame.mailbox), ["done"]);
  await simulator.disconnect();
});

test("accepts configurable action opcodes through 89", async () => {
  const simulator = new SimulatorTransport(config, { ackDelayMs: 1, doneDelayMs: 2, chunkFrames: false });
  const frames = capture(simulator);
  await simulator.connect();
  await simulator.send(buildNumericMailboxPacket("cmd", packWireValue(15, 89), 1));
  await wait(10);
  assert.deepEqual(frames.map((frame) => frame.mailbox), ["ack", "done"]);
  await simulator.disconnect();
});

test("new action while busy receives ERROR but current action still completes", async () => {
  const simulator = new SimulatorTransport(config, { ackDelayMs: 1, doneDelayMs: 35, chunkFrames: false });
  const frames = capture(simulator);
  await simulator.connect();

  await simulator.send(buildNumericMailboxPacket("cmd", packWireValue(20, 1), 1));
  await simulator.send(buildNumericMailboxPacket("cmd", packWireValue(21, 2), 2));
  await wait(10);
  assert.ok(frames.some((frame) => frame.mailbox === "ack" && frame.sequenceId === 20));
  assert.ok(frames.some((frame) => frame.mailbox === "error" && frame.sequenceId === 21));

  await wait(40);
  assert.ok(frames.some((frame) => frame.mailbox === "done" && frame.sequenceId === 20));
  await simulator.disconnect();
});

test("drop ACK and DONE switches are consumed exactly once", async () => {
  const simulator = new SimulatorTransport(config, {
    ackDelayMs: 1,
    doneDelayMs: 2,
    dropAck: true,
    dropDone: true,
    chunkFrames: false,
  });
  const consumed = [];
  simulator.addEventListener("option", (event) => consumed.push(event.detail.name));
  await simulator.connect();

  await simulator.send(buildNumericMailboxPacket("cmd", packWireValue(30, 5), 1));
  await wait(10);
  assert.deepEqual(consumed, ["dropAck", "dropDone"]);

  const frames = capture(simulator);
  await simulator.send(buildNumericMailboxPacket("cmd", packWireValue(31, 5), 2));
  await wait(10);
  assert.deepEqual(frames.map((frame) => frame.mailbox), ["ack", "done"]);
  await simulator.disconnect();
});
