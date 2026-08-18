import assert from "node:assert/strict";
import test from "node:test";

import { SETTINGS_KEY, SettingsStore, validateSettings } from "../../ev3_control_web/static/js/settings.js";

const defaults = {
  buttons: Array.from({ length: 8 }, (_, index) => ({
    opcode: index + 1,
    label: `Thao tác ${index + 1}`,
    color: "#39d98a",
    enabled: true,
    timeoutMs: 30000,
  })),
};

test("accepts editable fields while preserving fixed opcodes", () => {
  const candidate = {
    schemaVersion: 1,
    buttons: defaults.buttons.map((button) => ({ ...button })),
  };
  candidate.buttons[0].label = "  Nâng   tay  ";
  candidate.buttons[0].color = "#FF0000";
  candidate.buttons[0].timeoutMs = 45000;
  const result = validateSettings(candidate, defaults);
  assert.equal(result.buttons[0].opcode, 1);
  assert.equal(result.buttons[0].label, "Nâng tay");
  assert.equal(result.buttons[0].color, "#ff0000");
  assert.equal(result.buttons[0].timeoutMs, 45000);
});

test("rejects missing, duplicate, or changed opcodes", () => {
  const duplicate = {
    schemaVersion: 1,
    buttons: defaults.buttons.map((button) => ({ ...button })),
  };
  duplicate.buttons[7].opcode = 1;
  assert.throws(() => validateSettings(duplicate, defaults), /Opcode/);
});

test("sanitizes unsafe editable values", () => {
  const candidate = {
    schemaVersion: 1,
    buttons: defaults.buttons.map((button) => ({ ...button })),
  };
  candidate.buttons[2] = {
    ...candidate.buttons[2],
    label: "",
    color: "red",
    timeoutMs: 999999,
  };
  const result = validateSettings(candidate, defaults);
  assert.equal(result.buttons[2].label, "Thao tác 3");
  assert.equal(result.buttons[2].color, "#39d98a");
  assert.equal(result.buttons[2].timeoutMs, 30000);
});

test("saves, restores, exports, and resets browser-local settings", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const store = new SettingsStore(defaults, storage);
  const changed = structuredClone(store.value);
  changed.buttons[0].label = "Mở màn";
  store.save(changed);
  assert.match(values.get(SETTINGS_KEY), /Mở màn/);

  const restored = new SettingsStore(defaults, storage);
  assert.equal(restored.value.buttons[0].label, "Mở màn");
  assert.ok(restored.exportData().exportedAt);
  restored.reset();
  assert.equal(restored.value.buttons[0].label, "Thao tác 1");
});
