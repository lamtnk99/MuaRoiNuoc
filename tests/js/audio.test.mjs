import assert from "node:assert/strict";
import test from "node:test";

import { SynchronizedAudio } from "../../ev3_control_web/static/js/audio.js";
import { DebugLogger } from "../../ev3_control_web/static/js/logger.js";

class FakeAudioParam {
  constructor() {
    this.value = 1;
  }

  cancelScheduledValues() {}
  setValueAtTime(value) { this.value = value; }
  exponentialRampToValueAtTime(value) { this.value = value; }
}

class FakeGain {
  constructor() {
    this.gain = new FakeAudioParam();
  }

  connect(destination) { return destination; }
}

class FakeSource {
  constructor() {
    this.buffer = null;
    this.onended = null;
    this.stopped = false;
  }

  connect(node) { return node; }
  start() {}
  stop() { this.stopped = true; }
}

class FakeAudioContext {
  static latest = null;

  constructor() {
    this.state = "running";
    this.currentTime = 0;
    this.destination = {};
    this.sources = [];
    FakeAudioContext.latest = this;
  }

  async resume() {}
  async decodeAudioData() { return { duration: 95.24 }; }
  createGain() { return new FakeGain(); }
  createBufferSource() {
    const source = new FakeSource();
    this.sources.push(source);
    return source;
  }
}

function game() {
  return { id: 7, audio: { url: "/media/audio/test" } };
}

async function withFakeAudio(run) {
  const originalAudioContext = globalThis.AudioContext;
  const originalFetch = globalThis.fetch;
  globalThis.AudioContext = FakeAudioContext;
  globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(32) });
  try {
    await run();
  } finally {
    globalThis.AudioContext = originalAudioContext;
    globalThis.fetch = originalFetch;
  }
}

test("reports decoded duration and completes only when the active source ends", async () => {
  await withFakeAudio(async () => {
    const logger = new DebugLogger();
    const audio = new SynchronizedAudio([game()], logger);
    assert.deepEqual(await audio.prepare(game()), { ready: true, warning: "" });
    const completion = audio.arm(7, true);
    assert.equal(audio.start(7), true);
    FakeAudioContext.latest.sources[0].onended();
    assert.deepEqual(await completion, { reason: "ended" });
    assert.equal(logger.entries.some((entry) => entry.event === "audio-ready" && entry.durationSeconds === 95.24), true);
    assert.equal(logger.entries.some((entry) => entry.event === "audio-ended"), true);
  });
});

test("a delayed onended event from an old source cannot finish a new performance", async () => {
  await withFakeAudio(async () => {
    const audio = new SynchronizedAudio([game()]);
    await audio.prepare(game());

    const firstCompletion = audio.arm(7, true);
    audio.start(7);
    const firstSource = FakeAudioContext.latest.sources[0];
    audio.stop(0, "stopped");
    assert.deepEqual(await firstCompletion, { reason: "stopped" });

    const secondCompletion = audio.arm(7, true);
    audio.start(7);
    const secondSource = FakeAudioContext.latest.sources[1];
    let secondSettled = false;
    secondCompletion.then(() => { secondSettled = true; });

    firstSource.onended();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(secondSettled, false);

    secondSource.onended();
    assert.deepEqual(await secondCompletion, { reason: "ended" });
  });
});
