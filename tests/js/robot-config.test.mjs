import test from "node:test";
import assert from "node:assert/strict";
import { defaultRobots, parseSatelliteIds, targetsForGame } from "../../ev3_control_web/static/js/robot-config.js";

test("robot participants follow each saved game without modifying its configuration", () => {
  const robots = defaultRobots(); robots.spike.expected = [1, 2];
  robots.spike.targets["1"] = [1]; robots.spike.targets["5"] = [0, 2];
  assert.deepEqual(targetsForGame(robots, 1), [1]);
  const targets = targetsForGame(robots, 5); targets.push(1);
  assert.deepEqual(robots.spike.targets["5"], [0, 2]);
  assert.deepEqual(targetsForGame(robots, 5), [0, 2]);
});

test("invalid participants cannot fall back to a different robot", () => {
  const robots = defaultRobots();
  for (const value of [[], [1], [0, 0], [true], undefined]) {
    robots.spike.targets["1"] = value;
    assert.throws(() => targetsForGame(robots, 1));
  }
});

test("satellite IDs reject malformed, duplicate and out-of-range settings", () => {
  assert.deepEqual(parseSatelliteIds(" 2, 1 "), [1, 2]);
  assert.deepEqual(parseSatelliteIds(""), []);
  for (const value of ["0", "9", "1,1", "1,", "1.5", "a"]) assert.throws(() => parseSatelliteIds(value));
});
