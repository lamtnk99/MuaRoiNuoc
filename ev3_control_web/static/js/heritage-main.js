import { SynchronizedAudio } from "./audio.js";
import { Ev3Controller, ControllerState } from "./controller.js";
import { DebugLogger } from "./logger.js";
import { SequenceCounter } from "./protocol.js";
import { waitForPerformanceCompletion } from "./performance.js";
import { SimulatorTransport } from "./simulator.js";
import { SerialSelectionMode, SerialTransport } from "./transport.js";
import { SpikeController } from "./spike-controller.js?v=spike-24";
import { SpikeTransport } from "./spike-transport.js?v=spike-24";
import { bindSpikeFaultReports } from "./spike-faults.js?v=spike-24";
import { SpikeSimulator } from "./spike-simulator.js?v=spike-13";
import { defaultRobots, targetsForGame } from "./robot-config.js?v=robot-1";

const CONFIG_KEY = "hon-roi.runtime-config.v2";
const TRUST_KEY = "hon-roi.operator-trusted.v1";
const SEQUENCE_KEY = "ev3-control.next-sequence.v1";
const state = {
  config: null,
  platform: "spike",
  session: null,
  authenticated: false,
  offlineOperator: false,
  controller: null,
  logger: null,
  simulator: null,
  spikeDevice: null,
  spikeConnecting: false,
  spikeMasterInfo: null,
  currentGameId: null,
  lastResults: new Map(),
  audio: null,
  toolbar: null,
  loginDialog: null,
  debugDialog: null,
  debugTimer: null,
  performanceRunning: false,
  preparingAudio: false,
  robotDone: false,
  audioDone: false,
  stopRequested: false,
};

const q = (selector, root = document) => root.querySelector(selector);
const qa = (selector, root = document) => Array.from(root.querySelectorAll(selector));

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>'"]/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;",
  })[char]);
}

function showToast(message, type = "info", duration = 4200) {
  let region = q(".op-toast-region");
  if (!region) {
    region = document.createElement("div");
    region.className = "op-toast-region";
    region.setAttribute("aria-live", "polite");
    document.body.append(region);
  }
  const toast = document.createElement("div");
  toast.className = `op-toast ${type}`;
  toast.textContent = message;
  region.append(toast);
  setTimeout(() => toast.remove(), duration);
}

async function responseJson(response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.detail || `HTTP ${response.status}`);
  return data;
}

function fallbackConfig() {
  return {
    schemaVersion: 2,
    robots: defaultRobots(),
    mailboxes: { command: "cmd", ready: "ready", ack: "ack", done: "done", error: "error" },
    opcodes: { hello: 90, heartbeat: 91, stopAll: 99 },
    timings: { baudRate: 115200, handshakeTimeoutMs: 3000, ackTimeoutMs: 1500, heartbeatIntervalMs: 500, watchdogMs: 2000 },
    games: ["Tễu giáo đầu", "Cày cấy", "Cáo bắt vịt", "Đánh cá", "Múa rồng", "Tứ linh hội tụ", "Chọi trâu", "Lê Lợi trả gươm"]
      .map((name, index) => ({
        id: index + 1, opcode: index + 1, name, runLabel: "Chạy tích trò",
        enabled: true, timeoutMs: 30000, audio: null,
      })),
  };
}

async function loadConfig() {
  try {
    const config = await responseJson(await fetch("/api/runtime-config", { cache: "no-store" }));
    config.robots ||= defaultRobots();
    validateRuntimeConfig(config);
    localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
    return config;
  } catch (error) {
    const cached = localStorage.getItem(CONFIG_KEY);
    if (cached) {
      const config = JSON.parse(cached);
      config.robots ||= defaultRobots();
      validateRuntimeConfig(config);
      showToast("Đang dùng cấu hình đã lưu vì không có mạng");
      return config;
    }
    const config = fallbackConfig();
    showToast(`Không tải được cấu hình: ${error.message}`, "error");
    return config;
  }
}

function validateRuntimeConfig(config) {
  if (!config || !Array.isArray(config.games) || config.games.length !== 8) throw new Error("Cấu hình phải có đủ 8 tích trò");
  const ids = config.games.map((game) => Number(game.id));
  const opcodes = config.games.map((game) => Number(game.opcode));
  if (new Set(ids).size !== 8 || ids.some((id, index) => id !== index + 1)) {
    throw new Error("ID tích trò phải cố định từ 1 đến 8");
  }
  if (opcodes.some((opcode) => !Number.isInteger(opcode) || opcode < 1 || opcode > 89)) {
    throw new Error("Opcode action phải là số nguyên từ 1 đến 89");
  }
}

function sequenceCounter() {
  let initial = Number.parseInt(localStorage.getItem(SEQUENCE_KEY) || "", 10);
  if (!Number.isInteger(initial) || initial < 1 || initial > 99999) {
    const random = new Uint32Array(1);
    crypto.getRandomValues(random);
    initial = random[0] % 99999 + 1;
  }
  return new SequenceCounter(initial, (next) => localStorage.setItem(SEQUENCE_KEY, String(next)));
}

async function loadSession() {
  try {
    const session = await responseJson(await fetch("/api/auth/session", { cache: "no-store" }));
    state.session = session;
    state.authenticated = session.authenticated;
    state.offlineOperator = false;
    if (session.authenticated) localStorage.setItem(TRUST_KEY, "1");
  } catch {
    state.session = null;
    state.authenticated = localStorage.getItem(TRUST_KEY) === "1";
    state.offlineOperator = state.authenticated;
  }
}

function createEntryButton() {
  const button = document.createElement("button");
  button.className = "operator-entry";
  button.type = "button";
  button.textContent = "Chế độ trình diễn";
  button.addEventListener("click", openLogin);
  document.body.append(button);
  return button;
}

function createLoginDialog() {
  const dialog = document.createElement("dialog");
  dialog.className = "op-dialog";
  dialog.innerHTML = `
    <form class="op-dialog-card" method="dialog">
      <p class="eyebrow">MÁY VẬN HÀNH</p>
      <h2>Đăng nhập trình diễn</h2>
      <p class="login-copy">Đăng nhập trên máy dùng để kết nối và vận hành robot.</p>
      <label>Mật khẩu<input name="password" type="password" autocomplete="current-password" minlength="8" required></label>
      <div class="op-error" role="alert"></div>
      <div class="op-dialog-actions"><button class="op-btn login-cancel" type="button">Hủy</button><button class="op-btn primary login-submit" type="submit" value="default">Đăng nhập</button></div>
    </form>`;
  document.body.append(dialog);
  q(".login-cancel", dialog).addEventListener("click", () => dialog.close());
  const form = q("form", dialog);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const errorNode = q(".op-error", dialog);
    const submit = q(".login-submit", dialog);
    errorNode.textContent = "";
    submit.disabled = true;
    const password = new FormData(form).get("password");
    const setup = state.session?.needsSetup && state.session?.localSetupAllowed;
    try {
      const data = await responseJson(await fetch(setup ? "/api/auth/setup" : "/api/auth/login", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }),
      }));
      state.session = { authenticated: true, csrfToken: data.csrfToken };
      state.authenticated = true;
      state.offlineOperator = false;
      localStorage.setItem(TRUST_KEY, "1");
      await navigator.storage?.persist?.();
      dialog.close();
      activateOperator();
      const next = new URLSearchParams(location.search).get("next");
      if (["/admin", "/spike", "/admin/robots"].includes(next)) location.assign(next);
    } catch (error) {
      errorNode.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });
  return dialog;
}

function openLogin() {
  state.loginDialog ||= createLoginDialog();
  const setup = state.session?.needsSetup && state.session?.localSetupAllowed;
  q("h2", state.loginDialog).textContent = setup ? "Tạo mật khẩu quản trị" : "Đăng nhập trình diễn";
  q(".login-copy", state.loginDialog).textContent = setup
    ? "Đây là lần chạy đầu trên localhost. Hãy tạo mật khẩu tối thiểu 8 ký tự."
    : "Đăng nhập trên máy dùng để kết nối và vận hành robot.";
  q(".login-submit", state.loginDialog).textContent = setup ? "Tạo mật khẩu" : "Đăng nhập";
  state.loginDialog.showModal();
  setTimeout(() => q("input", state.loginDialog).focus(), 0);
}

function createToolbar() {
  const toolbar = document.createElement("div");
  toolbar.className = "operator-toolbar";
  toolbar.innerHTML = `
    <div class="operator-brand"><span class="operator-state-dot disconnected"></span><strong class="robot-brand">SPIKE · Máy diễn</strong></div>
    <div class="operator-state-copy"><b>Chưa kết nối</b><span>Bật chương trình chờ trên EV3</span></div>
    <label class="platform-label">Robot<select class="platform" aria-label="Robot trình diễn"><option value="spike">SPIKE Prime</option><option value="ev3">EV3</option></select></label>
    <button class="op-btn primary connect" type="button">Kết nối SPIKE</button>
    <button class="op-btn prepare" type="button" hidden>Chạy master / Nhận READY</button>
    <button class="op-btn connect-com" type="button" title="Windows 10: chọn cổng Outgoing như COM4">COM Win10</button>
    <button class="op-btn disconnect" type="button" hidden>Ngắt</button>
    <button class="op-btn stop" type="button" disabled>Dừng khẩn cấp</button>
    <details class="op-more"><summary class="op-btn">Tùy chọn</summary><div class="op-menu">
      <button class="simulate" type="button">Chạy mô phỏng</button>
      <button class="debug" type="button">Debug & diagnostics</button>
      <a class="robot-admin-link" href="/admin/robots">Cấu hình robot</a>
      <a class="admin-link" href="/admin">Tích trò & âm thanh</a>
      <button class="logout" type="button">Đăng xuất operator</button>
    </div></details>`;
  q(".platform", toolbar).value = state.platform;
  q(".platform", toolbar).addEventListener("change", async (event) => {
    if (state.controller.transport || state.performanceRunning) { event.target.value = state.platform; return; }
    await state.controller.disconnect();
    state.platform = event.target.value; state.controller = null; state.simulator = null; state.lastResults.clear();
    bindController(); renderOperator();
  });
  q(".prepare", toolbar).addEventListener("click", prepareSpike);
  q(".connect", toolbar).addEventListener("click", () => connectSerial(SerialSelectionMode.BLUETOOTH));
  q(".connect-com", toolbar).addEventListener("click", () => connectSerial(SerialSelectionMode.MANUAL));
  q(".disconnect", toolbar).addEventListener("click", async () => {
    if (state.platform === "spike") {
      state.spikeDevice = null;
      state.spikeMasterInfo = null;
    }
    await state.controller?.disconnect();
    state.simulator = null;
    renderOperator();
  });
  q(".stop", toolbar).addEventListener("click", emergencyStop);
  q(".simulate", toolbar).addEventListener("click", connectSimulator);
  q(".debug", toolbar).addEventListener("click", openDebug);
  q(".logout", toolbar).addEventListener("click", logout);
  if (state.offlineOperator) {
    q(".admin-link", toolbar).removeAttribute("href");
    q(".admin-link", toolbar).classList.add("offline-flag");
    q(".admin-link", toolbar).textContent = "Admin cần kết nối mạng";
  }
  const nodes = document.createElement("div"); nodes.className = "robot-nodes"; nodes.setAttribute("aria-live", "polite"); toolbar.append(nodes);
  document.body.append(toolbar);
  return toolbar;
}

function controllerPresentation() {
  if (!state.controller) return ["Chưa kết nối", "Kết nối robot để chuẩn bị buổi diễn", "disconnected"];
  if (state.performanceRunning && state.preparingAudio) return ["Đang chuẩn bị", "Kiểm tra robot và chuẩn bị nhạc", "sending"];
  if (state.controller.state === "autonomous") {
    const title = state.controller.connected ? "Hai hub đang tự chạy" : "Đã giao bài cho hai hub";
    return [title, state.controller.stateMessage, state.performanceRunning ? "running" : "disconnected"];
  }
  if (state.performanceRunning && state.robotDone && !state.audioDone) return ["Đang phát audio", "Robot đã hoàn thành · Chờ audio kết thúc", "running"];
  if (state.performanceRunning && state.audioDone && !state.robotDone) return ["Robot đang chạy", "Audio đã hết · Chờ robot gửi DONE", "running"];
  const map = {
    [ControllerState.DISCONNECTED]: ["Chưa kết nối", state.platform === "spike" ? "Kết nối não chính rồi Chạy master / Nhận READY" : "Bật chương trình chờ trên EV3", "disconnected"],
    connected: ["Đã kết nối Bluetooth", state.controller.stateMessage, "sending"],
    starting: ["Đang khởi động master", state.controller.stateMessage, "sending"],
    [ControllerState.CONNECTING]: ["Đang kết nối", state.controller.stateMessage, "sending"],
    [ControllerState.TRANSPORT]: ["Bluetooth đã mở", state.controller.stateMessage, "sending"],
    [ControllerState.HANDSHAKING]: ["Đang handshake", state.controller.stateMessage, "sending"],
    [ControllerState.READY]: ["Sẵn sàng", state.controller.stateMessage, "ready"],
    [ControllerState.SENDING]: ["Đang gửi lệnh", state.controller.stateMessage, "sending"],
    [ControllerState.RUNNING]: ["Robot đang chạy", state.controller.stateMessage, "running"],
    [ControllerState.STOPPING]: ["Đang dừng", state.controller.stateMessage, "running"],
    [ControllerState.FAULT]: ["Cần kiểm tra", state.controller.stateMessage, "fault"],
  };
  return map[state.controller.state] || map[ControllerState.DISCONNECTED];
}

function renderOperator() {
  if (!state.toolbar || !state.controller) return;
  const [title, message, variant] = controllerPresentation();
  q(".operator-state-copy b", state.toolbar).textContent = state.simulator ? `${title} · MÔ PHỎNG` : title;
  q(".operator-state-copy span", state.toolbar).textContent = state.offlineOperator ? `${message} · Offline` : message;
  q(".operator-state-dot", state.toolbar).className = `operator-state-dot ${variant}`;
  const connected = state.controller.connected;
  const connectionBusy = [ControllerState.CONNECTING, ControllerState.TRANSPORT, ControllerState.HANDSHAKING]
    .includes(state.controller.state);
  const spike = state.platform === "spike";
  const hasTransport = Boolean(state.controller.transport);
  const checkAutonomous = spike && connected && state.controller.autonomousActive && state.audioDone;
  q(".robot-brand", state.toolbar).textContent = spike ? "SPIKE · Máy diễn" : "EV3 · Máy diễn";
  q(".platform", state.toolbar).disabled = hasTransport || state.performanceRunning || state.spikeConnecting;
  q(".connect", state.toolbar).hidden = spike ? connected : connected && state.controller.state !== ControllerState.FAULT;
  q(".connect", state.toolbar).textContent = spike
    ? state.spikeDevice ? "Kết nối lại SPIKE" : "Kết nối SPIKE"
    : connected ? "Handshake lại" : "Kết nối EV3";
  q(".connect", state.toolbar).disabled = connectionBusy || state.performanceRunning || state.spikeConnecting;
  q(".prepare", state.toolbar).hidden = !spike || !connected;
  q(".prepare", state.toolbar).textContent = checkAutonomous ? "Kiểm tra bài đã xong" : "Chạy master / Nhận READY";
  q(".prepare", state.toolbar).disabled = state.spikeConnecting ||
    (!checkAutonomous && (!state.controller.prepareEnabled || state.performanceRunning));
  q(".connect-com", state.toolbar).hidden = spike || connected;
  q(".connect-com", state.toolbar).disabled = connectionBusy || state.performanceRunning;
  q(".disconnect", state.toolbar).hidden = !hasTransport;
  q(".disconnect", state.toolbar).disabled = state.spikeConnecting;
  q(".stop", state.toolbar).disabled = !state.controller.stopEnabled && !state.performanceRunning;
  q(".stop", state.toolbar).textContent = state.controller.state === "autonomous" && !connected ? "Dừng nhạc" : "Dừng khẩn cấp";
  q(".simulate", state.toolbar).disabled = hasTransport || state.performanceRunning || state.spikeConnecting;
  const nodes = q(".robot-nodes", state.toolbar); nodes.hidden = !spike;
  if (spike) {
    const ids = [0, ...state.config.robots.spike.expected];
    const summary = ids.map((id) => {
      const node = state.controller.nodes.find(item => item.id === id);
      return `Não ${id}: ${node?.online ? "trực tuyến" : "chưa thấy"}${Number.isInteger(node?.rssi) ? node.rssi === -128 ? " (chưa nhận sóng hub trong giây gần nhất)" : ` (${node.rssi} dBm giữa hub)` : ""}`;
    }).join(" · ");
    nodes.textContent = `${state.simulator ? "MÔ PHỎNG · " : ""}${summary}${!state.simulator && state.controller.masterInfo?.speakerStop === false ? " · Master cần nạp bản sửa tắt còi" : ""}`;
  }
  renderActOperator();
  renderDebug();
}

function gameStatus(game) {
  const controller = state.controller;
  const isCurrent = state.currentGameId === game.id;
  if (isCurrent && controller) {
    if (state.performanceRunning && state.preparingAudio) return ["Đang chuẩn bị", "sending"];
    if (controller.state === "autonomous" && state.performanceRunning) return [controller.stateMessage, "running"];
    if (state.performanceRunning && state.robotDone && !state.audioDone) return ["Robot đã xong · Audio đang phát", "running"];
    if (state.performanceRunning && state.audioDone && !state.robotDone) return ["Audio đã hết · Robot đang chạy", "running"];
    if (controller.state === ControllerState.SENDING) return ["Đang gửi, chờ ACK", "sending"];
    if (controller.state === ControllerState.RUNNING) return ["Robot và audio đang chạy", "running"];
    if (controller.state === ControllerState.STOPPING) return ["Đang dừng khẩn cấp", "running"];
    if (controller.state === ControllerState.FAULT) return [controller.stateMessage, "fault"];
  }
  const result = state.lastResults.get(game.id);
  if (result?.status === "complete") return ["Đã chạy thành công", "complete"];
  if (result?.status === "handed-off" && !controller?.actionEnabled) return ["Đã giao bài · Kiểm tra kết thúc tại robot", "ready"];
  if (result?.status === "stopped") return ["Đã dừng", "fault"];
  if (result?.status === "fault") return [result.message || "Chạy thất bại", "fault"];
  if (controller?.state === ControllerState.READY) return ["Sẵn sàng chạy", "ready"];
  if (controller?.connected) return [state.platform === "spike" ? "Chờ master / READY" : "Đang chuẩn bị EV3", "sending"];
  return [state.platform === "spike" ? "Chưa kết nối SPIKE" : "Chưa kết nối EV3", "disconnected"];
}

function renderActOperator() {
  const detail = q("#actDetail.open");
  if (!detail || !state.authenticated || !state.controller) return;
  const card = q('#actGrid .actcard[aria-expanded="true"]');
  const game = state.config.games.find((item) => item.id === Number(card?.dataset.gameId));
  let panel = q(".act-operator", detail);
  if (!game) { panel?.remove(); return; }
  if (!panel) {
    panel = document.createElement("div");
    panel.className = "act-operator";
    detail.append(panel);
  }
  if (!game.enabled) {
    panel.innerHTML = `<div class="act-status"><i></i><span>Tích trò đang bị tắt trong admin</span></div>`;
    return;
  }
  let [label, variant] = gameStatus(game);
  let participantsReady = true;
  let autonomousAvailable = false;
  if (state.platform === "spike") {
    try {
      const targets = targetsForGame(state.config.robots, game.id);
      if (state.controller.actionEnabled && !state.performanceRunning) {
        const missing = targets.filter(id => !state.controller.nodes.some(node => node.id === id && node.online));
        if (missing.length) { participantsReady = false; label = `Chờ não: ${missing.join(", ")}`; variant = "fault"; }
      }
      autonomousAvailable = targets.length === 2 && targets.includes(0) && targets.includes(1) &&
        state.spikeMasterInfo?.autonomousOps?.includes(game.opcode);
    } catch (error) { participantsReady = false; label = error.message; variant = "fault"; }
  }
  const disabled = !state.controller.actionEnabled || state.performanceRunning || !participantsReady;
  const autonomousBusy = state.performanceRunning || state.spikeConnecting ||
    ["connecting", "starting", "handshaking", "stopping"].includes(state.controller.state);
  const running = state.currentGameId === game.id && state.performanceRunning;
  const oldWarning = q(".act-audio-warning", panel)?.textContent || "";
  panel.innerHTML = `
    ${state.platform === "spike" ? `<div class="act-targets">Não tham gia: ${escapeHtml((state.config.robots.spike.targets[game.id] || []).join(", "))}</div>` : ""}
    <div class="act-status ${variant}"><i></i><span>${escapeHtml(label)}</span></div>
    <button class="act-run ${running ? "running" : ""}" type="button" ${disabled ? "disabled" : ""}>${escapeHtml(game.runLabel)}</button>
    ${autonomousAvailable ? `<button class="op-btn act-run-autonomous" type="button" aria-describedby="spike-autonomous-hint" ${autonomousBusy ? "disabled" : ""}>Chạy tự chủ</button>` : ""}
    ${autonomousAvailable ? `<div id="spike-autonomous-hint" class="audio-warning">${autonomousHint()}</div>` : ""}
    <div class="audio-warning act-audio-warning">${escapeHtml(oldWarning)}</div>`;
  q(".act-run", panel).addEventListener("click", () => runGame(game, panel));
  q(".act-run-autonomous", panel)?.addEventListener("click", () => runGame(game, panel, true));
}

function autonomousHint() {
  if (!state.controller.actionEnabled && !state.performanceRunning) return "Web sẽ kiểm tra kết nối và nhận READY trước khi chạy.";
  return state.spikeMasterInfo?.passiveAutonomous
    ? "Dừng từ web hoặc nhấn trái + phải trên Hub 1."
    : "Nhấn trái + phải trên Hub 1 để dừng robot.";
}

async function runGame(game, panel, autonomous = false) {
  if (state.performanceRunning || state.spikeConnecting || (!autonomous && !state.controller?.actionEnabled)) return;
  state.currentGameId = game.id;
  state.lastResults.delete(game.id);
  state.performanceRunning = true;
  state.preparingAudio = true;
  state.robotDone = false;
  state.audioDone = false;
  state.stopRequested = false;
  const setWarning = (message) => {
    const warning = q(".act-audio-warning", panel);
    if (warning) warning.textContent = message;
  };
  setWarning(game.audio ? "Đang chuẩn bị audio…" : "Tích trò này chưa được gắn audio.");
  renderOperator();
  let launchAttempted = false;
  try {
    // Prepare audio and open the Bluetooth picker within the operator's click.
    const sound = state.audio.prepare(game);
    const ready = autonomous ? state.controller.prepareAutonomousLaunch(connectSpikeLink) : null;
    const [prepared] = await Promise.all([sound, ready]);
    if (autonomous && !state.stopRequested && !state.controller.actionEnabled) {
      await state.controller.prepareAutonomousLaunch(connectSpikeLink);
    }
    setWarning(prepared.warning);
    state.preparingAudio = false;
    if (state.stopRequested) {
      state.lastResults.set(game.id, { status: "stopped" });
      return;
    }
    const targets = state.platform === "spike" ? targetsForGame(state.config.robots, game.id) : null;
    const audioCompletion = state.audio.arm(game.id, prepared.ready);
    renderOperator();
    const robot = state.controller.sendAction({
      opcode: game.opcode, label: game.name, timeoutMs: game.timeoutMs,
      ...(targets ? { targets, autonomous } : {}),
    });
    launchAttempted = true;
    const performance = await waitForPerformanceCompletion(
      robot,
      audioCompletion,
      (result) => {
        state.robotDone = !result?.handedOff;
        if (autonomous && state.robotDone) {
          state.audio.stop(0.15, result.stopped ? "stopped" : "robot-done");
        }
        renderOperator();
      },
      () => {
        state.audioDone = true;
        renderOperator();
      },
    );
    if (performance.robot?.handedOff) {
      state.lastResults.set(game.id, { status: "handed-off" });
    } else if (state.stopRequested || performance.robot?.stopped || performance.audio.reason === "stopped") {
      state.lastResults.set(game.id, { status: "stopped" });
    } else if (!["ended", "unavailable", "robot-done"].includes(performance.audio.reason)) {
      throw new Error("Tích trò bị gián đoạn trước khi audio kết thúc");
    } else {
      state.lastResults.set(game.id, { status: "complete", result: performance.robot });
      showToast(autonomous ? `${game.name} đã hoàn thành` : `${game.name} đã hoàn thành sau khi audio kết thúc`, "info");
    }
  } catch (error) {
    state.audio.stop(0.05, state.stopRequested ? "stopped" : "fault");
    if (state.stopRequested || error.message.includes("STOP_ALL")) {
      state.lastResults.set(game.id, { status: "stopped" });
    } else {
      const message = autonomous && launchAttempted ? `${error.message} Kiểm tra robot tại chỗ trước khi bấm chạy lại.` : error.message;
      state.lastResults.set(game.id, { status: "fault", message });
      showToast(message, "error", 6000);
    }
  } finally {
    state.performanceRunning = false;
    state.preparingAudio = false;
    state.robotDone = false;
    state.audioDone = false;
    state.stopRequested = false;
    renderOperator();
  }
}

async function connectSpikeLink() {
  const device = state.spikeDevice;
  const transport = new SpikeTransport({ selectedDevice: device });
  try {
    state.simulator = null;
    if (state.controller.transport) await state.controller.disconnect();
    await state.controller.connect(transport, state.config.robots.spike);
    state.spikeDevice = transport.selectedDevice;
  } catch (error) {
    state.spikeDevice = null;
    throw error;
  }
}

async function connectSerial(selectionMode = SerialSelectionMode.BLUETOOTH) {
  if (state.performanceRunning) return showToast("Hãy đợi tích trò hiện tại kết thúc", "error");
  if (state.platform === "ev3" && state.controller.connected && state.controller.state === ControllerState.FAULT) {
    state.controller.startHandshake().catch((error) => showToast(error.message, "error"));
    return;
  }
  if (state.platform === "spike") {
    if (state.spikeConnecting || state.controller.connected) return;
    state.spikeConnecting = true;
    const device = state.spikeDevice;
    renderOperator();
    try {
      await connectSpikeLink();
      if (device) await prepareSpike();
      else showToast("Đã kết nối Bluetooth. Bấm Chạy master / Nhận READY.");
    } catch (error) {
      showToast(error.message, "error", 6000);
    } finally {
      state.spikeConnecting = false;
      renderOperator();
    }
    return;
  }
  state.simulator = null;
  const capabilities = SerialTransport.diagnostics();
  if (!capabilities.webSerial) {
    showToast("Chrome hiện tại không hỗ trợ Web Serial", "error", 6000);
    return;
  }
  try {
    const manualCom = selectionMode === SerialSelectionMode.MANUAL;
    await state.controller.connect(new SerialTransport({
      baudRate: state.config.timings.baudRate,
      selectionMode,
    }), manualCom ? "serial-com" : "serial");
    showToast("EV3-G đã phản hồi READY");
  } catch (error) {
    showToast(error.message, "error", 6000);
  }
}

async function connectSimulator() {
  if (state.controller.transport) return showToast("Ngắt kết nối robot hiện tại trước khi mô phỏng", "error");
  if (state.performanceRunning) return showToast("Hãy đợi tích trò hiện tại kết thúc", "error");
  if (state.platform === "spike") {
    state.simulator = new SpikeSimulator();
    try { await state.controller.connect(state.simulator, state.config.robots.spike); showToast("Mô phỏng đã kết nối. Bấm Chạy master / Nhận READY."); }
    catch (error) { showToast(error.message, "error"); }
    return;
  }
  state.simulator = new SimulatorTransport(state.config, { ackDelayMs: 100, doneDelayMs: 1000, chunkFrames: true });
  try {
    await state.controller.connect(state.simulator, "simulator");
    showToast("Simulator đã sẵn sàng");
  } catch (error) {
    showToast(error.message, "error");
  }
}

async function emergencyStop() {
  state.stopRequested = true;
  state.audio.stop(0.05, "stopped");
  if (!state.controller?.stopEnabled) {
    renderOperator();
    return;
  }
  try {
    await state.controller.emergencyStop();
    showToast("Robot xác nhận đã dừng");
  } catch (error) {
    showToast(error.message, "error", 6000);
  }
}

async function logout() {
  state.stopRequested = true;
  state.audio?.stop(0, "stopped");
  await state.controller?.disconnect();
  try {
    if (state.session?.csrfToken) await fetch("/api/auth/logout", { method: "POST", headers: { "X-CSRF-Token": state.session.csrfToken } });
  } catch { /* offline logout remains local */ }
  localStorage.removeItem(TRUST_KEY);
  location.reload();
}

async function prepareSpike() {
  try {
    if (state.controller.autonomousActive && state.audioDone) await state.controller.checkAutonomousReady();
    else await state.controller.prepareMaster();
    showToast("Đã nhận READY. Có thể chạy tích trò.");
  }
  catch (error) { showToast(error.message, "error", 6000); }
}

function bindController() {
  if (state.controller) return;
  state.controller = state.platform === "spike" ? new SpikeController(state.logger) : new Ev3Controller(state.config, state.logger, sequenceCounter());
  if (state.platform === "spike") bindSpikeFaultReports(state.controller, "performance", () => state.session?.csrfToken);
  state.controller.addEventListener("state", () => {
    if (state.platform === "spike" && state.controller.actionEnabled) state.spikeMasterInfo = state.controller.masterInfo;
    if ([ControllerState.FAULT, ControllerState.DISCONNECTED].includes(state.controller.state)) state.audio.stop(0.05, "fault");
    renderOperator();
  });
  state.controller.addEventListener("nodes", renderOperator);
  state.controller.addEventListener("ack", (event) => { if (event.detail.type === "action" && state.currentGameId) state.audio.start(state.currentGameId); });
  state.controller.addEventListener("disconnect", () => state.audio.stop(0.05, "fault"));
}

function activateOperator() {
  q(".operator-entry")?.remove();
  if (!state.logger) {
    state.logger = new DebugLogger();
    state.logger.addEventListener("entry", renderDebug); state.logger.addEventListener("clear", renderDebug);
  }
  state.audio ||= new SynchronizedAudio(state.config.games, state.logger);
  bindController();
  state.toolbar ||= createToolbar();
  if (!state.operatorObserver) {
    state.operatorObserver = new MutationObserver(() => renderActOperator());
    state.operatorObserver.observe(q("#actDetail"), { childList: true, attributes: true, attributeFilter: ["class"] });
  }
  renderOperator();
  document.dispatchEvent(new Event("heritage:operator"));
}

function createDebugDialog() {
  const dialog = document.createElement("dialog");
  dialog.className = "op-dialog op-debug";
  dialog.innerHTML = `
    <div class="op-dialog-card" style="height:100%">
      <div style="display:flex;justify-content:space-between;align-items:start"><div><p class="eyebrow">ROBOT TRANSPORT</p><h2>Debug & diagnostics</h2></div><button class="op-btn close-debug">Đóng</button></div>
      <div class="debug-layout"><dl class="diag-list"></dl><div class="debug-main">
        <div class="debug-tools">
          <button class="op-btn clear-log">Xóa log</button><button class="op-btn export-log">Export JSON</button>
          <label class="op-btn">ACK <input class="sim-ack" type="number" min="0" max="5000" value="100" style="width:56px">ms</label>
          <label class="op-btn">DONE <input class="sim-done" type="number" min="0" max="30000" value="1000" style="width:62px">ms</label>
          <label class="op-btn"><input class="drop-ack" type="checkbox"> Mất ACK</label><label class="op-btn"><input class="drop-done" type="checkbox"> Mất DONE</label>
          <label class="op-btn"><input class="drop-pong" type="checkbox"> Mất heartbeat</label>
          <button class="op-btn malformed">Packet lỗi</button><button class="op-btn sim-disconnect">Mất kết nối</button>
        </div>
        <div class="log-wrap"><table class="log-table"><thead><tr><th>Thời gian</th><th>Loại</th><th>Sự kiện</th><th>Chi tiết</th><th>Raw</th></tr></thead><tbody></tbody></table></div>
      </div></div>
    </div>`;
  q(".close-debug", dialog).addEventListener("click", () => dialog.close());
  q(".clear-log", dialog).addEventListener("click", () => state.logger.clear());
  q(".export-log", dialog).addEventListener("click", exportLogs);
  const updateSim = () => state.simulator?.setOptions({
    ackDelayMs: Number(q(".sim-ack", dialog).value), doneDelayMs: Number(q(".sim-done", dialog).value),
    dropAck: q(".drop-ack", dialog).checked, dropPong: q(".drop-pong", dialog).checked, dropDone: q(".drop-done", dialog).checked,
  });
  qa("input", dialog).forEach((input) => input.addEventListener("change", updateSim));
  q(".malformed", dialog).addEventListener("click", () => state.simulator?.emitMalformedPacket?.());
  q(".sim-disconnect", dialog).addEventListener("click", () => state.simulator?.simulateDisconnect());
  document.body.append(dialog);
  return dialog;
}

function openDebug() {
  state.debugDialog ||= createDebugDialog();
  renderDebug();
  state.debugDialog.showModal();
  clearInterval(state.debugTimer);
  state.debugTimer = setInterval(renderDebug, 500);
  state.debugDialog.addEventListener("close", () => clearInterval(state.debugTimer), { once: true });
}

function renderDebug() {
  const dialog = state.debugDialog;
  if (!dialog || !state.controller) return;
  const diagnostics = { platform: state.platform, ...state.controller.getDiagnostics() };
  for (const selector of [".sim-ack", ".sim-done", ".drop-ack"]) q(selector, dialog).closest("label").hidden = state.platform === "spike";
  q(".malformed", dialog).hidden = state.platform === "spike";
  q(".drop-pong", dialog).closest("label").hidden = state.platform !== "spike";
  q(".diag-list", dialog).innerHTML = Object.entries(diagnostics).map(([key, value]) => `<div><dt>${escapeHtml(key)}</dt><dd>${escapeHtml(value ?? "—")}</dd></div>`).join("");
  const rows = state.logger.entries.slice(-400).map((entry) => {
    const time = new Date(entry.timestamp).toLocaleTimeString("vi-VN", { hour12: false, fractionalSecondDigits: 3 });
    const detail = entry.message || [entry.mailbox, entry.wireValue].filter(Boolean).join(" → ");
    return `<tr><td>${escapeHtml(time)}</td><td>${escapeHtml(entry.direction)}</td><td>${escapeHtml(entry.event)}</td><td>${escapeHtml(detail)}</td><td title="Bấm để sao chép">${escapeHtml(entry.rawHex || "—")}</td></tr>`;
  }).join("");
  q("tbody", dialog).innerHTML = rows || '<tr><td colspan="5">Chưa có sự kiện</td></tr>';
  qa("tbody td:last-child", dialog).forEach((cell) => cell.addEventListener("click", () => {
    if (cell.textContent !== "—") navigator.clipboard.writeText(cell.textContent).then(() => showToast("Đã sao chép raw packet"));
  }));
}

function exportLogs() {
  const data = {
    diagnostics: { platform: state.platform, ...state.controller.getDiagnostics(), ...state.audio?.getDiagnostics?.() },
    ...state.logger.exportData(),
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `ev3-debug-${Date.now()}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function bootstrap() {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  state.config = await loadConfig();
  state.platform = state.config.robots.defaultPlatform;
  await loadSession();
  if (state.authenticated) activateOperator();
  else createEntryButton();
  q("#btnBot")?.addEventListener("click", () => {
    location.hash = "tichtro";
    if (!state.authenticated) openLogin();
  });
  document.addEventListener("heritage:login", openLogin);
  const params = new URLSearchParams(location.search);
  if (!state.authenticated && params.get("login") === "1") openLogin();
  globalThis.ev3Control = Object.freeze({
    get state() { return state.controller?.state || "anonymous"; },
    get platform() { return state.platform; },
    get diagnostics() { return state.controller?.getDiagnostics?.() || {}; },
  });
}

window.addEventListener("pagehide", () => { state.audio?.stop(0, "stopped"); state.controller?.disconnect().catch(() => {}); });
bootstrap().catch((error) => showToast(`Không khởi động được điều khiển robot: ${error.message}`, "error", 10000));
