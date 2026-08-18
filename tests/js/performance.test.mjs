import assert from "node:assert/strict";
import test from "node:test";

import { waitForPerformanceCompletion } from "../../ev3_control_web/static/js/performance.js";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test("keeps performance running when robot finishes before audio", async () => {
  const robot = deferred();
  const audio = deferred();
  let settled = false;
  let robotDone = false;
  let audioDone = false;
  const completion = waitForPerformanceCompletion(
    robot.promise,
    audio.promise,
    () => { robotDone = true; },
    () => { audioDone = true; },
  );
  completion.then(() => { settled = true; });

  robot.resolve({ done: true });
  await tick();
  assert.equal(robotDone, true);
  assert.equal(audioDone, false);
  assert.equal(settled, false);

  audio.resolve({ reason: "ended" });
  assert.deepEqual(await completion, { robot: { done: true }, audio: { reason: "ended" } });
  assert.equal(audioDone, true);
});

test("keeps performance running when audio finishes before robot", async () => {
  const robot = deferred();
  const audio = deferred();
  let settled = false;
  const completion = waitForPerformanceCompletion(robot.promise, audio.promise);
  completion.then(() => { settled = true; });

  audio.resolve({ reason: "ended" });
  await tick();
  assert.equal(settled, false);

  robot.resolve({ done: true });
  assert.deepEqual(await completion, { robot: { done: true }, audio: { reason: "ended" } });
});

test("propagates a robot failure without waiting forever", async () => {
  const robot = deferred();
  const audio = deferred();
  const completion = waitForPerformanceCompletion(robot.promise, audio.promise);
  robot.reject(new Error("Mất kết nối"));
  await assert.rejects(completion, /Mất kết nối/);
});
