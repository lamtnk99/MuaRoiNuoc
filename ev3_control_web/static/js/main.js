import { Ev3Controller, ControllerState } from "./controller.js";
import { DebugLogger } from "./logger.js";
import { SettingsStore, validateSettings } from "./settings.js";
import { SimulatorTransport } from "./simulator.js";
import { SerialTransport } from "./transport.js";
import { SequenceCounter } from "./protocol.js";

const elements = {};
const byId = (id) => document.getElementById(id);
let defaultConfig;
let settingsStore;
let logger;
let controller;
let activeSimulator = null;
let diagnosticsTimer = null;
const SEQUENCE_KEY = "ev3-control.next-sequence.v1";

function createPersistentSequenceCounter() {
  let initial = 0;
  try {
    initial = Number.parseInt(localStorage.getItem(SEQUENCE_KEY) ?? "", 10);
  } catch {
    // localStorage can be disabled; a randomized in-memory session is still safe.
  }
  if (!Number.isInteger(initial) || initial < 1 || initial > 99_999) {
    const random = new Uint32Array(1);
    globalThis.crypto?.getRandomValues?.(random);
    initial = (random[0] || Date.now()) % 99_999 + 1;
  }
  return new SequenceCounter(initial, (next) => {
    try {
      localStorage.setItem(SEQUENCE_KEY, String(next));
    } catch {
      // Continue the current session when browser storage is unavailable.
    }
  });
}

function cacheElements() {
  [
    "modeBadge", "guideButton", "settingsButton", "connectionTitle", "statusOrb",
    "statusMessage", "connectButton", "simulateButton", "disconnectButton",
    "recoverButton", "connectionSteps", "commandState", "actionGrid",
    "emergencyStop", "lastCommand", "lastSequence", "ackLatency", "doneLatency",
    "linkPulse", "heartbeatStatus", "heartbeatAge", "debugSummary", "diagnosticsGrid",
    "copyDiagnostics", "simulatorControls", "simAckDelay", "simDoneDelay",
    "simDropAck", "simDropDone", "simChunkFrames", "simMalformed", "simDisconnect",
    "logFilter", "clearLogs", "exportLogs", "logRows", "settingsDialog",
    "settingsRows", "resetSettings", "importSettings", "exportSettings",
    "settingsFile", "saveSettings", "guideDialog", "toastRegion",
  ].forEach((id) => { elements[id] = byId(id); });
}

function showToast(message, type = "info", duration = 3600) {
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.textContent = message;
  elements.toastRegion.append(toast);
  setTimeout(() => toast.remove(), duration);
}

function downloadJson(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    showToast("Đã sao chép vào clipboard", "success");
  } catch {
    showToast("Không thể truy cập clipboard", "error");
  }
}

function formatLatency(value) {
  return Number.isFinite(value) ? `${Math.round(value)} ms` : "—";
}

function renderActions() {
  const current = settingsStore.value.buttons;
  const enabled = controller.actionEnabled;
  const pendingOpcode = controller.pending?.opcode;
  elements.actionGrid.replaceChildren();

  current.filter((button) => button.enabled).forEach((button) => {
    const node = document.createElement("button");
    node.type = "button";
    node.className = "action-button";
    node.style.setProperty("--accent", button.color);
    node.disabled = !enabled;
    node.dataset.opcode = button.opcode;
    if (pendingOpcode === button.opcode) node.classList.add("running");
    node.setAttribute("aria-label", `${button.label}, opcode ${button.opcode}`);

    const number = document.createElement("span");
    number.className = "action-number";
    number.textContent = String(button.opcode).padStart(2, "0");
    const label = document.createElement("strong");
    label.textContent = button.label;
    const detail = document.createElement("small");
    detail.textContent = `Opcode ${button.opcode} · timeout ${Math.round(button.timeoutMs / 1000)}s`;
    node.append(number, label, detail);
    node.addEventListener("click", () => runAction(button));
    elements.actionGrid.append(node);
  });

  if (!elements.actionGrid.children.length) {
    const empty = document.createElement("p");
    empty.className = "session-note";
    empty.textContent = "Chưa có nút nào được bật. Mở Cài đặt nút để kích hoạt.";
    elements.actionGrid.append(empty);
  }
}

async function runAction(button) {
  try {
    const result = await controller.sendAction(button);
    showToast(`${button.label} hoàn thành · ${formatLatency(result.doneLatencyMs)}`, "success");
  } catch (error) {
    if (error.message.includes("STOP_ALL")) return;
    showToast(error.message, "error", 5200);
  }
}

function statusPresentation(state) {
  const map = {
    [ControllerState.DISCONNECTED]: ["Chưa kết nối", "disconnected", "Đang chờ kết nối"],
    [ControllerState.CONNECTING]: ["Đang kết nối", "connecting", "Đang mở cổng"],
    [ControllerState.TRANSPORT]: ["Bluetooth đã kết nối", "connecting", "Đang kiểm tra EV3-G"],
    [ControllerState.HANDSHAKING]: ["Đang handshake", "handshaking", "Đang chờ READY"],
    [ControllerState.READY]: ["Sẵn sàng", "ready", "Sẵn sàng nhận lệnh"],
    [ControllerState.SENDING]: ["Đang gửi lệnh", "running", "Đang chờ ACK"],
    [ControllerState.RUNNING]: ["Robot đang chạy", "running", "Đang chờ DONE"],
    [ControllerState.STOPPING]: ["Đang dừng", "fault", "STOP_ALL đang xử lý"],
    [ControllerState.FAULT]: ["Cần kiểm tra", "fault", "Đã khóa thao tác"],
  };
  return map[state] ?? map[ControllerState.DISCONNECTED];
}

function renderState() {
  const [title, orbClass, commandText] = statusPresentation(controller.state);
  elements.connectionTitle.textContent = title;
  elements.statusMessage.textContent = controller.stateMessage;
  elements.statusOrb.className = `status-orb ${orbClass}`;
  elements.commandState.textContent = commandText;

  const connected = controller.connected;
  const busy = [ControllerState.SENDING, ControllerState.RUNNING, ControllerState.STOPPING].includes(controller.state);
  elements.connectButton.hidden = connected;
  elements.simulateButton.hidden = connected;
  elements.disconnectButton.hidden = !connected;
  elements.recoverButton.hidden = !(connected && controller.state === ControllerState.FAULT);
  elements.emergencyStop.disabled = !controller.stopEnabled;
  elements.settingsButton.disabled = busy;
  elements.modeBadge.hidden = controller.mode !== "simulator";
  elements.simulatorControls.hidden = controller.mode !== "simulator";
  elements.linkPulse.classList.toggle("connected", connected);
  elements.linkPulse.setAttribute("aria-label", connected ? "Đã kết nối" : "Mất kết nối");
  renderConnectionSteps();
  renderActions();
  updateDiagnostics();
}

function renderConnectionSteps() {
  const order = ["disconnected", "transport", "handshake", "ready"];
  let activeIndex = 0;
  if ([ControllerState.CONNECTING, ControllerState.TRANSPORT].includes(controller.state)) activeIndex = 1;
  if (controller.state === ControllerState.HANDSHAKING) activeIndex = 2;
  if ([ControllerState.READY, ControllerState.SENDING, ControllerState.RUNNING, ControllerState.STOPPING].includes(controller.state)) activeIndex = 3;
  if (controller.state === ControllerState.FAULT && controller.connected) activeIndex = 2;

  elements.connectionSteps.querySelectorAll("li").forEach((item) => {
    const index = order.indexOf(item.dataset.step);
    item.classList.toggle("active", index === activeIndex);
    item.classList.toggle("completed", index < activeIndex);
  });
}

function renderMetrics(metrics = controller.metrics) {
  elements.lastCommand.textContent = metrics.lastCommand ?? "—";
  elements.lastSequence.textContent = metrics.lastSequence ?? "—";
  elements.ackLatency.textContent = formatLatency(metrics.ackLatencyMs);
  elements.doneLatency.textContent = formatLatency(metrics.doneLatencyMs);
}

function updateDiagnostics() {
  if (!controller) return;
  const diagnostics = controller.getDiagnostics();
  elements.diagnosticsGrid.replaceChildren();
  const labels = {
    state: "Controller state",
    mode: "Chế độ",
    secureContext: "Secure context",
    webSerial: "Web Serial",
    permission: "Quyền thiết bị",
    connected: "Transport",
    logicalConnected: "RFCOMM logical",
    baudRate: "Baud rate",
    serviceId: "Bluetooth service",
    reader: "Reader",
    writer: "Writer",
    queue: "Write queue",
    transportCounter: "Transport counter",
    nextSequence: "Next sequence",
    parserBufferedBytes: "Parser buffer",
    heartbeatActive: "Heartbeat loop",
    heartbeatAgeMs: "Heartbeat age",
  };
  Object.entries(labels).forEach(([key, label]) => {
    const wrapper = document.createElement("div");
    const dt = document.createElement("dt");
    const dd = document.createElement("dd");
    dt.textContent = label;
    let value = diagnostics[key];
    if (key === "heartbeatAgeMs") value = value == null ? "—" : `${value} ms`;
    if (typeof value === "boolean") value = value ? "Có" : "Không";
    dd.textContent = value ?? "—";
    wrapper.append(dt, dd);
    elements.diagnosticsGrid.append(wrapper);
  });

  const age = diagnostics.heartbeatAgeMs;
  elements.heartbeatStatus.textContent = !diagnostics.heartbeatActive
    ? controller.state === ControllerState.FAULT ? "Đã dừng do lỗi" : "Chưa hoạt động"
    : age == null ? "Đang khởi động"
      : age <= defaultConfig.timings.watchdogMs ? "Đang phản hồi" : "Quá hạn";
  elements.heartbeatAge.textContent = age == null ? "—" : `${age} ms`;
}

function renderLogs() {
  const entries = logger.filtered(elements.logFilter.value);
  elements.debugSummary.textContent = `${logger.entries.length} sự kiện`;
  elements.logRows.replaceChildren();
  if (!entries.length) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = 5;
    cell.className = "log-empty";
    cell.textContent = "Chưa có sự kiện phù hợp";
    row.append(cell);
    elements.logRows.append(row);
    return;
  }

  entries.slice(-400).forEach((entry) => {
    const row = document.createElement("tr");
    row.dataset.direction = entry.direction;
    row.dataset.level = entry.level;
    const time = document.createElement("td");
    time.textContent = new Date(entry.timestamp).toLocaleTimeString("vi-VN", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      fractionalSecondDigits: 3,
      hour12: false,
    });
    const direction = document.createElement("td");
    direction.textContent = entry.direction;
    const event = document.createElement("td");
    event.textContent = entry.event;
    const detail = document.createElement("td");
    detail.textContent = entry.message || [entry.mailbox, entry.wireValue].filter(Boolean).join(": ");
    detail.title = detail.textContent;
    const raw = document.createElement("td");
    if (entry.rawHex) {
      const copy = document.createElement("button");
      copy.type = "button";
      copy.className = "text-button";
      copy.textContent = entry.rawHex.length > 38 ? `${entry.rawHex.slice(0, 38)}…` : entry.rawHex;
      copy.title = "Sao chép toàn bộ raw hex";
      copy.addEventListener("click", () => copyText(entry.rawHex));
      raw.append(copy);
    } else {
      raw.textContent = "—";
    }
    row.append(time, direction, event, detail, raw);
    elements.logRows.append(row);
  });
}

function openSettings() {
  if ([ControllerState.SENDING, ControllerState.RUNNING, ControllerState.STOPPING].includes(controller.state)) {
    showToast("Không thể sửa cấu hình khi robot đang chạy", "error");
    return;
  }
  elements.settingsRows.replaceChildren();
  settingsStore.value.buttons.forEach((button) => {
    const row = document.createElement("div");
    row.className = "settings-row";
    row.dataset.opcode = button.opcode;

    const opcode = document.createElement("span");
    opcode.className = "opcode-pill";
    opcode.textContent = `#${button.opcode}`;

    const labelInput = document.createElement("input");
    labelInput.type = "text";
    labelInput.maxLength = 32;
    labelInput.value = button.label;
    labelInput.setAttribute("aria-label", `Tên nút opcode ${button.opcode}`);

    const colorInput = document.createElement("input");
    colorInput.type = "color";
    colorInput.value = button.color;
    colorInput.setAttribute("aria-label", `Màu nút opcode ${button.opcode}`);

    const timeoutLabel = document.createElement("label");
    timeoutLabel.textContent = "Timeout ";
    const timeoutInput = document.createElement("input");
    timeoutInput.type = "number";
    timeoutInput.min = "1";
    timeoutInput.max = "600";
    timeoutInput.value = String(Math.round(button.timeoutMs / 1000));
    timeoutInput.setAttribute("aria-label", `Timeout nút opcode ${button.opcode}`);
    timeoutLabel.append(timeoutInput, " s");

    const enabledLabel = document.createElement("label");
    const enabledInput = document.createElement("input");
    enabledInput.type = "checkbox";
    enabledInput.checked = button.enabled;
    enabledLabel.append(enabledInput, " Hiển thị");

    row.append(opcode, labelInput, colorInput, timeoutLabel, enabledLabel);
    elements.settingsRows.append(row);
  });
  elements.settingsDialog.showModal();
}

function collectSettingsForm() {
  return {
    schemaVersion: 1,
    buttons: Array.from(elements.settingsRows.querySelectorAll(".settings-row"), (row) => {
      const [label, color, timeout, enabled] = row.querySelectorAll("input");
      return {
        opcode: Number(row.dataset.opcode),
        label: label.value,
        color: color.value,
        timeoutMs: Number(timeout.value) * 1000,
        enabled: enabled.checked,
      };
    }),
  };
}

function updateSimulatorOptions() {
  if (!activeSimulator) return;
  activeSimulator.setOptions({
    ackDelayMs: Number(elements.simAckDelay.value),
    doneDelayMs: Number(elements.simDoneDelay.value),
    dropAck: elements.simDropAck.checked,
    dropDone: elements.simDropDone.checked,
    chunkFrames: elements.simChunkFrames.checked,
  });
}

async function startSerial() {
  const capabilities = SerialTransport.diagnostics();
  if (!capabilities.webSerial) {
    showToast("Chrome hiện tại không hỗ trợ Web Serial", "error", 6000);
    elements.guideDialog.showModal();
    return;
  }
  const transport = new SerialTransport({ baudRate: defaultConfig.timings.baudRate });
  try {
    await controller.connect(transport, "serial");
    showToast("EV3-G đã sẵn sàng", "success");
  } catch (error) {
    showToast(error.message, "error", 6000);
  }
}

async function startSimulator() {
  activeSimulator = new SimulatorTransport(defaultConfig, {
    ackDelayMs: Number(elements.simAckDelay.value),
    doneDelayMs: Number(elements.simDoneDelay.value),
    chunkFrames: elements.simChunkFrames.checked,
  });
  activeSimulator.addEventListener("option", (event) => {
    if (event.detail.name === "dropAck") elements.simDropAck.checked = event.detail.value;
    if (event.detail.name === "dropDone") elements.simDropDone.checked = event.detail.value;
  });
  try {
    await controller.connect(activeSimulator, "simulator");
    showToast("Simulator đã phản hồi READY", "success");
  } catch (error) {
    showToast(error.message, "error", 6000);
  }
}

function bindUi() {
  elements.connectButton.addEventListener("click", startSerial);
  elements.simulateButton.addEventListener("click", startSimulator);
  elements.disconnectButton.addEventListener("click", () => controller.disconnect());
  elements.recoverButton.addEventListener("click", () => controller.startHandshake().catch((error) => showToast(error.message, "error")));
  elements.emergencyStop.addEventListener("click", () => controller.emergencyStop()
    .then(() => showToast("Robot xác nhận đã dừng", "success"))
    .catch((error) => showToast(error.message, "error", 6000)));

  elements.settingsButton.addEventListener("click", openSettings);
  elements.guideButton.addEventListener("click", () => elements.guideDialog.showModal());
  elements.saveSettings.addEventListener("click", () => {
    try {
      settingsStore.save(collectSettingsForm());
      elements.settingsDialog.close();
      showToast("Đã lưu cấu hình nút", "success");
    } catch (error) {
      showToast(error.message, "error");
    }
  });
  elements.resetSettings.addEventListener("click", () => {
    settingsStore.reset();
    elements.settingsDialog.close();
    showToast("Đã khôi phục cấu hình mặc định", "success");
  });
  elements.exportSettings.addEventListener("click", () => downloadJson("ev3-button-settings.json", settingsStore.exportData()));
  elements.importSettings.addEventListener("click", () => elements.settingsFile.click());
  elements.settingsFile.addEventListener("change", async () => {
    const file = elements.settingsFile.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      settingsStore.save(validateSettings(parsed, defaultConfig));
      elements.settingsDialog.close();
      showToast("Import cấu hình thành công", "success");
    } catch (error) {
      showToast(`Import thất bại: ${error.message}`, "error", 6000);
    } finally {
      elements.settingsFile.value = "";
    }
  });

  elements.logFilter.addEventListener("change", renderLogs);
  elements.clearLogs.addEventListener("click", () => logger.clear());
  elements.exportLogs.addEventListener("click", () => downloadJson(`ev3-debug-${Date.now()}.json`, {
    diagnostics: controller.getDiagnostics(),
    ...logger.exportData(),
  }));
  elements.copyDiagnostics.addEventListener("click", () => copyText(JSON.stringify(controller.getDiagnostics(), null, 2)));

  [elements.simAckDelay, elements.simDoneDelay, elements.simDropAck, elements.simDropDone, elements.simChunkFrames]
    .forEach((element) => element.addEventListener("change", updateSimulatorOptions));
  elements.simMalformed.addEventListener("click", () => activeSimulator?.emitMalformedPacket());
  elements.simDisconnect.addEventListener("click", () => activeSimulator?.simulateDisconnect());

  controller.addEventListener("state", renderState);
  controller.addEventListener("metrics", (event) => renderMetrics(event.detail));
  controller.addEventListener("heartbeat", updateDiagnostics);
  controller.addEventListener("disconnect", () => { activeSimulator = null; });
  settingsStore.addEventListener("change", renderActions);
  logger.addEventListener("entry", renderLogs);
  logger.addEventListener("clear", renderLogs);
}

async function bootstrap() {
  cacheElements();
  try {
    const response = await fetch("/api/default-config", { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    defaultConfig = await response.json();
  } catch (error) {
    elements.connectionTitle.textContent = "Không tải được cấu hình";
    elements.statusMessage.textContent = error.message;
    elements.connectButton.disabled = true;
    elements.simulateButton.disabled = true;
    return;
  }

  settingsStore = new SettingsStore(defaultConfig);
  logger = new DebugLogger();
  controller = new Ev3Controller(defaultConfig, logger, createPersistentSequenceCounter());
  bindUi();
  renderMetrics();
  renderState();
  renderLogs();
  diagnosticsTimer = setInterval(updateDiagnostics, 500);
  window.addEventListener("beforeunload", () => clearInterval(diagnosticsTimer));

  // A read-only handle is useful during local browser QA without exposing raw writes.
  globalThis.ev3Control = Object.freeze({
    get state() { return controller.state; },
    get diagnostics() { return controller.getDiagnostics(); },
  });
}

bootstrap();
