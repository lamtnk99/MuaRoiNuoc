import { SequenceCounter } from "./protocol.js";

export function defaultRobots() {
  return {
    defaultPlatform: "spike",
    spike: { team: 2026, channel: 40, expected: [], ports: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [i, ""])),
      targets: Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i + 1, [0]])) },
    ev3: { mailboxes: { command: "cmd", ready: "ready", ack: "ack", done: "done", error: "error" },
      timings: { baudRate: 115200, handshakeTimeoutMs: 3000, ackTimeoutMs: 1500, heartbeatIntervalMs: 500, watchdogMs: 2000 } },
  };
}

export function parseSatelliteIds(text) {
  text = text.trim();
  if (text && !/^\d+(\s*,\s*\d+)*$/.test(text)) throw new Error("ID não phụ có dạng 1,2,3.");
  const ids = text ? text.split(",").map((id) => Number(id.trim())) : [];
  if (ids.length > 8 || new Set(ids).size !== ids.length || ids.some((id) => id < 1 || id > 8)) throw new Error("ID não phụ phải là 1–8 và không trùng.");
  return ids.sort((a, b) => a - b);
}

export function targetsForGame(robots, gameId) {
  const targets = robots.spike.targets[String(gameId)];
  const allowed = new Set([0, ...robots.spike.expected]);
  if (!Array.isArray(targets) || !targets.length || targets.some((id) => !Number.isInteger(id) || !allowed.has(id)) || new Set(targets).size !== targets.length) {
    throw new Error("Cấu hình não của tích trò chưa hợp lệ. Kiểm tra trong admin robot.");
  }
  return [...targets];
}

export function savedEv3Sequence() {
  const key = "ev3-control.next-sequence.v1";
  let initial = Number.parseInt(localStorage.getItem(key) || "", 10);
  if (!Number.isInteger(initial) || initial < 1 || initial > 99999) {
    const random = new Uint32Array(1); crypto.getRandomValues(random); initial = random[0] % 99999 + 1;
  }
  return new SequenceCounter(initial, (next) => localStorage.setItem(key, String(next)));
}
