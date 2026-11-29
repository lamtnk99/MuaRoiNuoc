export const SETTINGS_KEY = "ev3-control.settings.v1";

function cleanLabel(value, opcode) {
  const label = String(value ?? "").trim().replace(/\s+/g, " ");
  return label.slice(0, 32) || `Thao tác ${opcode}`;
}

function cleanColor(value, fallback) {
  const color = String(value ?? "").trim();
  return /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : fallback;
}

function cleanTimeout(value, fallback = 30000) {
  const timeout = Math.round(Number(value));
  return Number.isFinite(timeout) && timeout >= 1000 && timeout <= 600000 ? timeout : fallback;
}

export function validateSettings(candidate, defaults) {
  if (!candidate || typeof candidate !== "object") {
    throw new Error("File cài đặt phải là một JSON object");
  }
  if (candidate.schemaVersion !== 1 || !Array.isArray(candidate.buttons)) {
    throw new Error("Phiên bản hoặc cấu trúc file cài đặt không hợp lệ");
  }
  if (candidate.buttons.length !== 8 || defaults.buttons.length !== 8) {
    throw new Error("Cấu hình phải chứa đủ 8 opcode");
  }

  const byOpcode = new Map(candidate.buttons.map((button) => [Number(button.opcode), button]));
  const expected = defaults.buttons.map((button) => button.opcode);
  if (byOpcode.size !== 8 || expected.some((opcode) => !byOpcode.has(opcode))) {
    throw new Error("Opcode phải cố định, duy nhất và nằm trong khoảng 1–8");
  }

  return {
    schemaVersion: 1,
    buttons: defaults.buttons.map((fallback) => {
      const source = byOpcode.get(fallback.opcode);
      return {
        opcode: fallback.opcode,
        label: cleanLabel(source.label, fallback.opcode),
        color: cleanColor(source.color, fallback.color),
        enabled: source.enabled !== false,
        timeoutMs: cleanTimeout(source.timeoutMs, fallback.timeoutMs),
      };
    }),
  };
}

export class SettingsStore extends EventTarget {
  constructor(defaultConfig, storage = globalThis.localStorage) {
    super();
    this.defaultConfig = structuredClone(defaultConfig);
    this.storage = storage;
    this.value = this.load();
  }

  load() {
    const defaults = {
      schemaVersion: 1,
      buttons: structuredClone(this.defaultConfig.buttons),
    };
    try {
      const saved = this.storage?.getItem(SETTINGS_KEY);
      return saved ? validateSettings(JSON.parse(saved), this.defaultConfig) : defaults;
    } catch {
      return defaults;
    }
  }

  save(candidate) {
    const value = validateSettings(candidate, this.defaultConfig);
    this.storage?.setItem(SETTINGS_KEY, JSON.stringify(value));
    this.value = value;
    this.dispatchEvent(new CustomEvent("change", { detail: structuredClone(value) }));
    return structuredClone(value);
  }

  reset() {
    const value = {
      schemaVersion: 1,
      buttons: structuredClone(this.defaultConfig.buttons),
    };
    return this.save(value);
  }

  exportData() {
    return {
      ...structuredClone(this.value),
      exportedAt: new Date().toISOString(),
    };
  }
}
