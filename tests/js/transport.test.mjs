import assert from "node:assert/strict";
import test from "node:test";

import {
  SerialSelectionMode,
  SerialTransport,
  serialRequestOptions,
} from "../../ev3_control_web/static/js/transport.js";

test("Bluetooth mode filters the picker to the standard SPP service", () => {
  assert.deepEqual(serialRequestOptions(SerialSelectionMode.BLUETOOTH), {
    filters: [{ bluetoothServiceClassId: "00001101-0000-1000-8000-00805f9b34fb" }],
  });
});

test("manual mode opens the unfiltered serial picker for mapped Windows COM ports", () => {
  assert.equal(serialRequestOptions(SerialSelectionMode.MANUAL), undefined);
});

test("unknown serial selection mode is rejected", () => {
  assert.throws(() => serialRequestOptions("unknown"), /không hợp lệ/);
});

test("priority packet jumps ahead of normal packets waiting to be written", async () => {
  const transport = new SerialTransport();
  const written = [];
  let releaseFirst;
  const firstWrite = new Promise((resolve) => { releaseFirst = resolve; });
  let calls = 0;
  transport.connected = true;
  transport.writer = {
    async write(bytes) {
      written.push(bytes[0]);
      calls += 1;
      if (calls === 1) await firstWrite;
    },
  };

  const first = transport.send(new Uint8Array([1]));
  const normal = transport.send(new Uint8Array([2]));
  const priority = transport.send(new Uint8Array([99]), { priority: true });
  releaseFirst();
  await Promise.all([first, normal, priority]);
  assert.deepEqual(written, [1, 99, 2]);
});

test("clearing the normal queue rejects commands that were not sent", async () => {
  const transport = new SerialTransport();
  let releaseFirst;
  const firstWrite = new Promise((resolve) => { releaseFirst = resolve; });
  transport.connected = true;
  transport.writer = { write: async () => firstWrite };

  const active = transport.send(new Uint8Array([1]));
  const queued = transport.send(new Uint8Array([2]));
  transport.clearNormalQueue("STOP_ALL");
  await assert.rejects(queued, /STOP_ALL/);
  releaseFirst();
  await active;
});
