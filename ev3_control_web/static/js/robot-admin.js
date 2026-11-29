import { Ev3Controller } from "./controller.js";
import { DebugLogger } from "./logger.js";
import { SimulatorTransport } from "./simulator.js";
import { SerialTransport, SerialSelectionMode } from "./transport.js";
import { parseSatelliteIds, savedEv3Sequence } from "./robot-config.js?v=robot-1";

const q = (selector) => document.querySelector(selector);
const qa = (selector) => [...document.querySelectorAll(selector)];
const states = { disconnected: "Chưa kết nối", connecting: "Đang kết nối", transport: "Đã mở cổng", handshaking: "Chờ READY", ready: "Sẵn sàng", sending: "Đang gửi lệnh", running: "Đang chạy", stopping: "Đang dừng", fault: "Cần kiểm tra" };
const mailboxLabels = { command: "Lệnh", ready: "Sẵn sàng", ack: "Xác nhận", done: "Hoàn thành", error: "Lỗi" };
const timingLabels = { baudRate: ["Baud rate", 9600, 921600], handshakeTimeoutMs: ["Chờ READY (ms)", 1000, 30000], ackTimeoutMs: ["Chờ ACK (ms)", 500, 30000], heartbeatIntervalMs: ["Nhịp heartbeat (ms)", 100, 5000], watchdogMs: ["Mất tín hiệu (ms)", 500, 30000] };

export function initRobotAdmin({ config, csrf, spikeController, onSaved }) {
  let robots = structuredClone(config.robots), dirty = false, saving = false;
  const draftKey = "hon-roi.robot-admin-draft.v1";
  const controls = () => qa("#network-form input,#robot-settings select,#hub-config input,#game-targets input,#ev3-settings input");
  const fieldKey = (input) => input.id || (input.dataset.game ? `game:${input.dataset.game}:${input.value}` : `hub:${input.dataset.hub}:${input.value}`);
  const readFields = () => Object.fromEntries(controls().map((input) => [fieldKey(input), input.type === "checkbox" ? input.checked : input.value]));
  let baseline = {}, draftSafe = false;
  const logger = new DebugLogger();
  let ev3 = null;
  const status = (text, error = false) => { qa("[data-robot-save-status]").forEach((element) => { element.textContent = text; element.style.color = error ? "var(--red)" : ""; }); };
  const evNotice = (text, error = false) => { q("#ev3-notice").textContent = text; q("#ev3-notice").className = error ? "error" : ""; };
  const linked = () => Boolean(spikeController.transport || ev3?.transport);

  function clearDraft() { draftSafe = false; try { localStorage.removeItem(draftKey); } catch {} }
  function markDirty() {
    const changes = Object.fromEntries(Object.entries(readFields()).filter(([key, value]) => value !== baseline[key]));
    dirty = Object.keys(changes).length > 0;
    if (!dirty) { clearDraft(); status("Cấu hình đã lưu trên máy chủ."); return; }
    try {
      localStorage.setItem(draftKey, JSON.stringify({ version: 1, changes }));
      draftSafe = true;
      status("Bản nháp đã giữ trên trình duyệt. Bấm Lưu cấu hình chạy chính để áp dụng lên web trình diễn.");
    } catch { draftSafe = false; status("Có thay đổi chưa lưu. Trình duyệt không giữ được bản nháp; bấm Lưu cấu hình chạy chính trước khi tải lại.", true); }
  }
  function restoreDraft() {
    let draft;
    try { draft = JSON.parse(localStorage.getItem(draftKey)); } catch { clearDraft(); return; }
    if (draft?.version !== 1 || !draft.changes || typeof draft.changes !== "object") return;
    // Restore only edited controls; keep unrelated settings freshly read from the server.
    for (const input of controls()) {
      const value = draft.changes[fieldKey(input)];
      if (input.type === "checkbox" && typeof value === "boolean") input.checked = value;
      else if (input.type !== "checkbox" && typeof value === "string") input.value = value;
    }
    loadDownloadPorts(); markDirty();
    if (dirty) status("Đã khôi phục bản nháp chưa lưu. Kiểm tra rồi bấm Lưu cấu hình chạy chính để áp dụng lên web trình diễn.");
  }
  function field(parent, key, title, type, min, max) {
    const label = document.createElement("label"), input = document.createElement("input");
    label.textContent = title; input.id = `ev3-${key}`; input.type = type; input.required = true;
    if (type === "number") { input.min = min; input.max = max; input.step = "1"; }
    else { input.pattern = "[A-Za-z][A-Za-z0-9_]{0,19}"; input.maxLength = 20; }
    label.append(input); q(parent).append(label);
  }
  Object.entries(mailboxLabels).forEach(([key, title]) => field("#ev3-mailboxes", key, title, "text"));
  Object.entries(timingLabels).forEach(([key, [title, min, max]]) => field("#ev3-timings", key, title, "number", min, max));
  for (let id = 0; id <= 8; id++) {
    const card = document.createElement("div"); card.className = "node";
    const title = document.createElement("strong"); title.textContent = id === 0 ? "0 · Não chính" : `${id} · Não phụ`; card.append(title);
    const ports = document.createElement("fieldset");
    for (const port of "ABCDEF") {
      const label = document.createElement("label"), input = document.createElement("input");
      input.type = "checkbox"; input.dataset.hub = id; input.value = port; label.append(input, port); ports.append(label);
    }
    card.append(ports); q("#hub-config").append(card);
  }
  for (const game of config.games) {
    const row = document.createElement("tr"), title = document.createElement("td"), cell = document.createElement("td");
    title.textContent = `${game.name} · ${game.opcode}`; cell.className = "target-options";
    for (let id = 0; id <= 8; id++) {
      const label = document.createElement("label"), input = document.createElement("input");
      input.type = "checkbox"; input.dataset.game = game.id; input.value = id; label.append(input, String(id)); cell.append(label);
    }
    row.append(title, cell); q("#game-targets").append(row);
    const option = document.createElement("option"); option.value = game.id; option.textContent = `${game.name} · mã ${game.opcode}`; option.disabled = !game.enabled; q("#ev3-game").append(option);
  }

  function loadDownloadPorts() {
    const id = q("#download-id").value;
    qa("#motor-ports input").forEach((input) => { input.checked = q(`#hub-config input[data-hub="${id}"][value="${input.value}"]`).checked; });
  }
  function fill() {
    q("#default-platform").value = robots.defaultPlatform;
    q("#team").value = robots.spike.team; q("#channel").value = robots.spike.channel; q("#expected").value = robots.spike.expected.join(",");
    qa("#hub-config input").forEach((input) => { input.checked = robots.spike.ports[input.dataset.hub].includes(input.value); });
    qa("#game-targets input").forEach((input) => { input.checked = robots.spike.targets[input.dataset.game].includes(Number(input.value)); });
    for (const [key, value] of Object.entries(robots.ev3.mailboxes)) q(`#ev3-${key}`).value = value;
    for (const [key, value] of Object.entries(robots.ev3.timings)) q(`#ev3-${key}`).value = value;
    loadDownloadPorts(); baseline = readFields(); dirty = false; status("Cấu hình đã lưu trên máy chủ.");
  }
  function snapshot() {
    for (const input of qa("#network-form input,#ev3-settings input")) if (!input.reportValidity()) throw new Error("Kiểm tra lại các trường cấu hình robot.");
    const value = structuredClone(robots);
    value.defaultPlatform = q("#default-platform").value;
    value.spike.team = Number(q("#team").value); value.spike.channel = Number(q("#channel").value); value.spike.expected = parseSatelliteIds(q("#expected").value);
    for (let id = 0; id <= 8; id++) value.spike.ports[id] = qa(`#hub-config input[data-hub="${id}"]:checked`).map((input) => input.value).join("");
    for (const game of config.games) value.spike.targets[game.id] = qa(`#game-targets input[data-game="${game.id}"]:checked`).map((input) => Number(input.value));
    for (const key of Object.keys(value.ev3.mailboxes)) value.ev3.mailboxes[key] = q(`#ev3-${key}`).value.trim();
    for (const key of Object.keys(value.ev3.timings)) value.ev3.timings[key] = Number(q(`#ev3-${key}`).value);
    return value;
  }
  async function request(url, options = {}) {
    const response = await fetch(url, { cache: "no-store", ...options });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = Array.isArray(data.detail) ? data.detail.map((item) => `${item.loc.slice(1).join(".")}: ${item.msg}`).join("; ") : data.detail;
      throw new Error(message || `HTTP ${response.status}`);
    }
    return data;
  }
  async function save() {
    if (linked() || saving) return;
    try {
      const draft = snapshot(); saving = true; status("Đang lưu cấu hình chạy chính lên máy chủ…"); render();
      const data = await request("/api/admin/robots", { method: "PUT", headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf }, body: JSON.stringify(draft) });
      robots = data.robots; fill(); clearDraft(); onSaved(robots);
      status("Đã lưu cấu hình robot. Tải lại web trình diễn để áp dụng.");
    } catch (error) { status(error.message, true); }
    finally { saving = false; render(); }
  }
  async function reload() {
    if (linked() || saving) return;
    if (dirty && !confirm("Bỏ các thay đổi chưa lưu và tải lại cấu hình trên máy chủ?")) return;
    try { robots = (await request("/api/admin/robots")).robots; fill(); clearDraft(); onSaved(robots); }
    catch (error) { status(error.message, true); }
  }
  function tab(name) {
    if (linked()) { status("Ngắt kết nối robot trước khi chuyển tab.", true); return; }
    for (const platform of ["spike", "ev3"]) {
      q(`#panel-${platform}`).hidden = platform !== name;
      q(`#tab-${platform}`).setAttribute("aria-selected", String(platform === name));
      q(`#tab-${platform}`).tabIndex = platform === name ? 0 : -1;
    }
    history.replaceState(null, "", `/admin/robots?tab=${name}`);
  }
  function render() {
    const locked = linked() || saving;
    qa("[data-robot-save]").forEach((button) => { button.disabled = locked; }); q("#reload-robots").disabled = locked;
    controls().forEach((input) => { input.disabled = locked; });
    q("#download-id").disabled = locked; qa("#motor-ports input").forEach((input) => { input.disabled = locked; });
    q("#download").disabled = locked;
    for (const name of ["spike", "ev3"]) q(`#tab-${name}`).disabled = saving || (locked && q(`#tab-${name}`).getAttribute("aria-selected") !== "true");
    const busy = ev3 && ["connecting", "transport", "handshaking", "sending", "running", "stopping"].includes(ev3.state);
    for (const name of ["connect", "com", "simulate"]) q(`#ev3-${name}`).disabled = Boolean(ev3?.transport) || Boolean(spikeController.transport) || saving;
    q("#ev3-disconnect").disabled = !ev3?.transport; q("#ev3-stop").disabled = !ev3?.stopEnabled;
    q("#ev3-test").disabled = !ev3?.actionEnabled; q("#ev3-game").disabled = Boolean(busy);
    q("#ev3-state").textContent = `${states[ev3?.state || "disconnected"]}${ev3?.mode === "simulator" ? " · MÔ PHỎNG" : ""}`;
    q("#ev3-copy").textContent = ev3?.stateMessage || "Chạy chương trình chờ trên EV3.";
    q("#ev3-dot").className = `dot ${ev3?.state || "disconnected"}`;
    q("#ev3-diagnostics").textContent = JSON.stringify(ev3?.getDiagnostics() || {}, null, 2);
  }
  async function connectEv3(mode) {
    if (linked()) return;
    try {
      const draft = snapshot();
      const evConfig = { ...config, ...draft.ev3 };
      ev3 = new Ev3Controller(evConfig, logger, savedEv3Sequence());
      ev3.addEventListener("state", render); ev3.addEventListener("fault", (event) => evNotice(event.detail.message, true));
      const transport = mode === "simulator" ? new SimulatorTransport(evConfig, { ackDelayMs: 100, doneDelayMs: 700 })
        : new SerialTransport({ baudRate: draft.ev3.timings.baudRate, selectionMode: mode === "serial-com" ? SerialSelectionMode.MANUAL : SerialSelectionMode.BLUETOOTH });
      await ev3.connect(transport, mode); evNotice("Đã nhận READY. Có thể thử lệnh EV3.");
    } catch (error) { evNotice(error.message, true); }
    render();
  }
  qa("[data-robot-save]").forEach((button) => button.addEventListener("click", save)); q("#reload-robots").addEventListener("click", reload);
  for (const name of ["spike", "ev3"]) {
    q(`#tab-${name}`).addEventListener("click", () => tab(name));
    q(`#tab-${name}`).addEventListener("keydown", (event) => { if (["ArrowLeft", "ArrowRight"].includes(event.key) && !linked()) { event.preventDefault(); const other = name === "spike" ? "ev3" : "spike"; tab(other); q(`#tab-${other}`).focus(); } });
  }
  qa("#network-form input,#robot-settings select,#hub-config input,#game-targets input,#ev3-settings input").forEach((input) => input.addEventListener("change", () => { markDirty(); loadDownloadPorts(); }));
  qa("#network-form input,#ev3-settings input").forEach((input) => input.addEventListener("input", markDirty));
  q("#download-id").addEventListener("change", loadDownloadPorts);
  qa("#motor-ports input").forEach((input) => input.addEventListener("change", () => {
    q(`#hub-config input[data-hub="${q("#download-id").value}"][value="${input.value}"]`).checked = input.checked; markDirty();
  }));
  q("#ev3-connect").addEventListener("click", () => connectEv3("serial"));
  q("#ev3-com").addEventListener("click", () => connectEv3("serial-com"));
  q("#ev3-simulate").addEventListener("click", () => connectEv3("simulator"));
  q("#ev3-disconnect").addEventListener("click", async () => { await ev3?.disconnect(); ev3 = null; render(); });
  q("#ev3-stop").addEventListener("click", async () => { try { await ev3.emergencyStop(); evNotice("EV3 xác nhận đã dừng."); } catch (error) { evNotice(error.message, true); } });
  q("#ev3-test").addEventListener("click", async () => {
    const game = config.games.find((item) => item.id === Number(q("#ev3-game").value));
    try { await ev3.sendAction({ opcode: game.opcode, label: game.name, timeoutMs: game.timeoutMs }); evNotice("EV3 đã hoàn thành lệnh thử."); }
    catch (error) { evNotice(error.message, true); }
  });
  logger.addEventListener("entry", () => { q("#ev3-logs").textContent = logger.entries.slice(-150).map((entry) => `${entry.direction} ${entry.event} ${entry.message || ""}`).join("\n"); });
  q("#ev3-clear").addEventListener("click", () => { logger.clear(); q("#ev3-logs").textContent = ""; });
  q("#ev3-export").addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify({ ...logger.exportData(), diagnostics: ev3?.getDiagnostics() }, null, 2)], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = `ev3-debug-${Date.now()}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  window.addEventListener("beforeunload", (event) => { if (dirty && !draftSafe) { event.preventDefault(); event.returnValue = ""; } });
  window.addEventListener("pagehide", () => ev3?.disconnect().catch(() => {}));
  fill(); restoreDraft(); tab(new URLSearchParams(location.search).get("tab") === "ev3" ? "ev3" : "spike"); render();
  return { snapshot, render, get robots() { return robots; } };
}
