export class DebugLogger extends EventTarget {
  constructor(limit = 1000) {
    super();
    this.limit = limit;
    this.entries = [];
  }

  add(entry) {
    const normalized = {
      id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`,
      timestamp: new Date().toISOString(),
      level: "INFO",
      direction: "STATE",
      event: "event",
      message: "",
      ...entry,
    };
    this.entries.push(normalized);
    if (this.entries.length > this.limit) {
      this.entries.splice(0, this.entries.length - this.limit);
    }
    this.dispatchEvent(new CustomEvent("entry", { detail: normalized }));
    return normalized;
  }

  clear() {
    this.entries = [];
    this.dispatchEvent(new Event("clear"));
  }

  filtered(filter = "all") {
    if (filter === "all") return [...this.entries];
    if (filter === "ERROR") return this.entries.filter((item) => item.level === "ERROR");
    return this.entries.filter((item) => item.direction === filter);
  }

  exportData() {
    return {
      exportedAt: new Date().toISOString(),
      userAgent: globalThis.navigator?.userAgent ?? "unknown",
      entries: [...this.entries],
    };
  }
}
