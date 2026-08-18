import assert from "node:assert/strict";
import test from "node:test";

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
  unpackWireValue,
} from "../../ev3_control_web/static/js/protocol.js";

test("builds the EV3-G numeric mailbox golden vector", () => {
  const packet = buildNumericMailboxPacket("cmd", 7, 1);
  assert.equal(
    bytesToHex(packet),
    "0F 00 01 00 81 9E 04 63 6D 64 00 04 00 00 00 E0 40",
  );
  const decoded = decodeFrame(packet);
  assert.equal(decoded.mailbox, "cmd");
  assert.equal(decoded.value, 7);
});

test("packs sequence and opcode into an exact float32-safe integer", () => {
  assert.equal(packWireValue(37, 4), 3704);
  assert.deepEqual(unpackWireValue(3704), {
    wireValue: 3704,
    sequenceId: 37,
    opcode: 4,
  });
  assert.throws(() => packWireValue(0, 1), ProtocolError);
  assert.throws(() => packWireValue(1, 100), ProtocolError);
});

test("reassembles chunked and concatenated frames", () => {
  const first = buildNumericMailboxPacket("ready", 190, 4);
  const second = buildNumericMailboxPacket("ack", 291, 5);
  const parser = new FrameParser();
  assert.deepEqual(parser.push(first.slice(0, 3)), []);
  assert.deepEqual(parser.push(first.slice(3, 9)), []);
  const joined = new Uint8Array(first.length - 9 + second.length);
  joined.set(first.slice(9));
  joined.set(second, first.length - 9);
  const frames = parser.push(joined);
  assert.equal(frames.length, 2);
  assert.equal(decodeFrame(frames[0]).mailbox, "ready");
  assert.equal(decodeFrame(frames[1]).mailbox, "ack");
});

test("rejects malformed frame lengths and resets", () => {
  const parser = new FrameParser({ maxFrameSize: 64 });
  assert.throws(() => parser.push(new Uint8Array([0xff, 0x7f, 0x00])), ProtocolError);
  assert.equal(parser.buffer.length, 0);
});

test("wraps the 16-bit transport counter", () => {
  const counter = new MessageCounter(0xffff);
  assert.equal(counter.next(), 0xffff);
  assert.equal(counter.next(), 0);
});

test("persists the next action sequence and wraps independently", () => {
  const advanced = [];
  const counter = new SequenceCounter(99_999, (next) => advanced.push(next));
  assert.equal(counter.next(), 99_999);
  assert.equal(counter.next(), 1);
  assert.deepEqual(advanced, [1, 2]);
});

test("builds a direct emergency stop for all output ports", () => {
  assert.equal(
    bytesToHex(buildEmergencyStopPacket(9)),
    "09 00 09 00 80 00 00 A3 00 0F 01",
  );
});
