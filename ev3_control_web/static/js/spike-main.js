import { SpikeTransport } from "./spike-transport.js?v=spike-24";
import { SpikeController } from "./spike-controller.js?v=spike-24";
import { bindSpikeFaultReports } from "./spike-faults.js?v=spike-24";
import { SpikeSimulator } from "./spike-simulator.js?v=spike-13";
import { DebugLogger } from "./logger.js";
import { initRobotAdmin } from "./robot-admin.js?v=robot-2";
import { targetsForGame } from "./robot-config.js?v=robot-1";


const q = (selector, root = document) => root.querySelector(selector);
const CONFIG_KEY = "hon-roi.spike.config.v1";
const logger = new DebugLogger();
const controller = new SpikeController(logger);
const selected = new Set([0]);
let games = [], admin, simulator = null, busy = false, stopped = false, interrupted = false, currentGame = null;
const labels = { disconnected: "Chưa kết nối", connecting: "Đang kết nối", connected: "Đã kết nối Bluetooth", starting: "Đang khởi động master", handshaking: "Chờ chương trình sẵn sàng", ready: "Sẵn sàng", sending: "Chuẩn bị cảnh", running: "Đang chạy", stopping: "Đang dừng", fault: "Cần kiểm tra" };
const nodeLabels = { ready: "Sẵn sàng", prepared: "Đã chuẩn bị", running: "Đang chạy", done: "Đã xong", stopped: "Đã dừng", error: "Lỗi", unknown: "Chưa thấy" };

function notice(message, error = false) { q("#notice").textContent = message; q("#notice").className = error ? "error" : ""; }
function settings() {
  if (!q("#network-form").reportValidity()) throw new Error("Kiểm tra lại mã đội và kênh.");
  const text = q("#expected").value.trim();
  if (text && !/^\d+(\s*,\s*\d+)*$/.test(text)) throw new Error("ID não phụ có dạng 1,2,3; để trống khi chỉ có não chính.");
  const expected = text ? text.split(",").map((id) => Number(id.trim())) : [];
  if (new Set(expected).size !== expected.length || expected.some((id) => id < 1 || id > 8 || !Number.isInteger(id))) throw new Error("ID não phụ phải là 1–8 và không trùng.");
  const result = { expected, team: Number(q("#team").value), channel: Number(q("#channel").value) };
  localStorage.setItem(CONFIG_KEY, JSON.stringify(result));
  return result;
}

function render() {
  const hasTransport = Boolean(controller.transport);
  q("#status-title").textContent = `${labels[controller.state] || controller.state}${simulator && hasTransport ? " · MÔ PHỎNG" : ""}`;
  q("#status-copy").textContent = controller.stateMessage;
  q("#master-version").textContent = simulator && hasTransport ? "Master: mô phỏng." : controller.masterInfo
    ? controller.masterInfo.inputLease && controller.masterInfo.stdinFlow
      ? controller.masterInfo.speakerStop ? "Master: đã sửa watchdog và tắt còi." : "Master: đã sửa watchdog; cần nạp bản sửa tắt còi."
      : "Master: phiên bản cũ, cần nạp lại."
    : "Master: chưa kiểm tra.";
  q("#status-dot").className = `dot ${controller.state}`;
  q("#connect").disabled = hasTransport || busy;
  q("#simulate").disabled = hasTransport || busy;
  q("#disconnect").disabled = !hasTransport;
  q("#prepare-master").disabled = !controller.prepareEnabled || busy;
  q("#stop").disabled = !controller.stopEnabled && !busy;
  document.querySelectorAll("#network-form input").forEach((input) => { input.disabled = hasTransport || busy; });
  document.querySelectorAll(".action,.scene-run").forEach((button) => { button.disabled = !controller.actionEnabled || busy || button.dataset.enabled === "false"; });
  q("#select-required").disabled = busy || ["sending", "running", "stopping"].includes(controller.state);
  q("#sim-disconnect").disabled = !simulator || !controller.connected;
  q("#diagnostics").textContent = JSON.stringify(controller.getDiagnostics(), null, 2);
  renderNodes();
  admin?.render();
  q("#test-motor-group").disabled = !controller.actionEnabled || busy || !controller.masterInfo?.perHubMotor || selected.size === 0;
  q("#group-motor-capability").textContent = controller.masterInfo
    ? controller.masterInfo.perHubMotor ? "Master hỗ trợ cổng motor riêng từng não." : "Cần nạp master mới để thử motor khác cổng giữa các não. Các nút thử cũ vẫn dùng được."
    : "Nhận READY để kiểm tra master có hỗ trợ thử motor riêng từng não.";
}

function renderNodes() {
  const targets = [...selected].sort((a, b) => a - b);
  q("#target-summary").textContent = targets.length
    ? `Thử đèn / beep / motor sẽ gửi đến não: ${targets.join(", ")}.`
    : "Chưa chọn não nhận lệnh. Đánh dấu ít nhất một não bên dưới.";
  for (let id = 0; id <= 8; id++) {
    const node = controller.nodes.find((item) => item.id === id);
    const card = q(`#node-${id}`);
    card.className = `node${node?.online ? " online" : ""}${node?.error ? " bad" : ""}`;
    q(`#node-${id} input`).checked = selected.has(id);
    q(`#node-${id} input`).disabled = busy || ["sending", "running", "stopping"].includes(controller.state);
    const ports = "ABCDEF".split("").filter((_, index) => node?.motorMask & (1 << index)).join(", ") || "không có";
    q(`#node-${id} p`).textContent = node?.online
      ? `${nodeLabels[node.state] || node.state}${node.error ? ` · mã ${node.error}` : ""} · Motor: ${ports}${Number.isInteger(node.rssi) ? node.rssi === -128 ? " · Chưa nhận sóng hub trong giây gần nhất" : ` · Sóng giữa hub: ${node.rssi} dBm` : ""}`
      : "Chưa trực tuyến";
    const row = q(`#motor-row-${id}`), port = q("select", row);
    row.hidden = !selected.has(id);
    row.querySelectorAll("input,select").forEach((input) => { input.disabled = busy || ["sending", "running", "stopping"].includes(controller.state); });
    if (port.dataset.auto === "true") {
      const configured = admin?.robots.spike.ports[id] || "";
      const available = "ABCDEF".split("").filter((_, index) => node?.motorMask & (1 << index));
      const preferred = configured.split("").find((name) => !node?.online || available.includes(name)) || available[0] || configured[0] || "A";
      port.value = "ABCDEF".indexOf(preferred);
    }
  }
  renderMotorSummary();
  q("#test-motor-group").disabled = !controller.actionEnabled || busy || !controller.masterInfo?.perHubMotor || selected.size === 0;
}

function renderMotorSummary() {
  q("#group-motor-summary").textContent = selected.size
    ? [...selected].sort((a, b) => a - b).map((id) => `Não ${id} → ${"ABCDEF"[Number(q(`#motor-row-${id} select`).value)]}`).join(" · ")
    : "Chọn ít nhất một não để thử motor.";
}

function createNodes() {
  for (let id = 0; id <= 8; id++) {
    const card = document.createElement("div"); card.id = `node-${id}`; card.className = "node";
    const label = document.createElement("label"), input = document.createElement("input");
    input.type = "checkbox"; input.checked = selected.has(id);
    input.addEventListener("change", () => { if (input.checked) selected.add(id); else selected.delete(id); renderNodes(); });
    label.append(input, document.createTextNode(id === 0 ? "0 · Não chính" : `${id} · Não phụ`));
    card.append(label, document.createElement("p")); q("#nodes").append(card);
    const row = document.createElement("tr"); row.id = `motor-row-${id}`;
    const title = document.createElement("td"); title.textContent = `Não ${id}`; row.append(title);
    const port = document.createElement("select"); port.dataset.auto = "true"; port.setAttribute("aria-label", `Cổng motor não ${id}`);
    for (const [value, name] of [..."ABCDEF"].entries()) { const option = document.createElement("option"); option.value = value; option.textContent = name; port.append(option); }
    port.addEventListener("change", () => { port.dataset.auto = "false"; renderMotorSummary(); });
    const cell = document.createElement("td"); cell.append(port); row.append(cell);
    for (const [name, value, min, max] of [["speed", 120, 30, 600], ["angle", 45, -720, 720]]) {
      const input = document.createElement("input"); input.type = "number"; input.className = name; input.value = value; input.min = min; input.max = max; input.step = "1"; input.required = true;
      input.setAttribute("aria-label", `${name === "speed" ? "Tốc độ" : "Góc"} motor não ${id}`);
      const cell = document.createElement("td"); cell.append(input); row.append(cell);
    }
    q("#group-motor-rows").append(row);
  }
}

function selectRequired() {
  const config = settings(); selected.clear(); selected.add(0); config.expected.forEach((id) => selected.add(id)); renderNodes();
}

async function connect(simulated) {
  try {
    const config = settings();
    selected.clear(); selected.add(0); config.expected.forEach((id) => selected.add(id));
    simulator = simulated ? new SpikeSimulator() : null;
    if (simulator) updateSimulator();
    notice(simulated ? "Mô phỏng không điều khiển robot thật." : "Chọn não chính đã nạp chương trình Pybricks; chương trình có thể đang dừng.");
    // No awaited network request before the Bluetooth device chooser.
    await controller.connect(simulator || new SpikeTransport(), config);
    notice("Đã kết nối Bluetooth. Bấm Chạy master / Nhận READY trước khi thử lệnh.");
  } catch (error) { notice(error.message, true); }
  render();
}

async function prepareMaster() {
  try {
    await controller.prepareMaster();
    notice("Đã nhận READY. Bây giờ có thể thử đèn/còi/motor.");
  } catch (error) { notice(error.message, true); }
  render();
}

async function test(opcode, label) {
  try {
    await controller.sendAction({ opcode, label, targets: [...selected], timeoutMs: 10000,
      port: Number(q("#motor-port").value), speed: Number(q("#speed").value), angle: Number(q("#angle").value) });
    notice(`${label}: các não đã hoàn thành.`);
  } catch (error) { notice(error.message, true); }
}

async function testMotorGroup() {
  try {
    const targets = [...selected].sort((a, b) => a - b);
    const motors = targets.map((id) => {
      const row = q(`#motor-row-${id}`);
      for (const input of row.querySelectorAll("input")) if (!input.reportValidity()) throw new Error(`Kiểm tra thông số motor não ${id}.`);
      return [id, Number(q("select", row).value), Number(q(".speed", row).value), Number(q(".angle", row).value)];
    });
    await controller.sendAction({ opcode: 103, label: "Thử motor riêng từng não", targets, motors, timeoutMs: 30000 });
    notice("Các motor đã chọn đều hoàn thành.");
  } catch (error) { notice(error.message, true); }
}

async function runGame(game) {
  if (!controller.actionEnabled || busy) return;
  busy = true; stopped = false; interrupted = false; currentGame = game.id; render();
  try {
    const targets = targetsForGame(admin.robots, game.id);
    q("#performance").textContent = `Thử “${game.name}” trên não ${targets.join(", ")}…`;
    await controller.sendAction({ opcode: game.opcode, label: game.name, timeoutMs: game.timeoutMs, targets });
    q("#performance").textContent = `Robot đã hoàn thành “${game.name}”.`;
  } catch (error) {
    q("#performance").textContent = stopped ? "Cảnh đã dừng." : `Cảnh bị gián đoạn: ${error.message}`;
    notice(error.message, !stopped);
  } finally {
    busy = false; currentGame = null; render();
  }
}

async function stop() {
  stopped = true;
  if (!controller.stopEnabled) { notice("Không có Bluetooth để gửi lệnh dừng robot.", true); return; }
  try { await controller.emergencyStop(); notice("Tất cả não đã biết đã xác nhận dừng."); }
  catch (error) { notice(error.message, true); }
}

function renderGames() {
  q("#games").replaceChildren();
  games.forEach((game) => {
    const card = document.createElement("div"); card.className = "game";
    const title = document.createElement("h3"); title.textContent = game.name;
    const description = document.createElement("p"); description.textContent = `Mã cảnh ${game.opcode} · Não ${(admin?.robots.spike.targets[game.id] || [0]).join(", ")}${game.enabled ? "" : " · Đã tắt"}`;
    const button = document.createElement("button"); button.className = "scene-run"; button.textContent = game.runLabel;
    button.dataset.enabled = String(game.enabled); button.disabled = true; button.addEventListener("click", () => runGame(game));
    card.append(title, description, button); q("#games").append(card);
  });
}

async function downloadProgram() {
  try {
    const config = settings();
    const hubId = Number(q("#download-id").value);
    const ports = [...document.querySelectorAll("#motor-ports input:checked")].map((input) => input.value).join("");
    const query = new URLSearchParams({ hub_id: hubId, team: config.team, channel: config.channel, ports });
    const response = await fetch(`/api/spike/program?${query}`, { cache: "no-store" });
    if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.detail || "Không tải được chương trình; kiểm tra đăng nhập và máy chủ."); }
    saveBlob(await response.blob(), `spike_${hubId === 0 ? "master" : "satellite"}_${hubId}.py`);
    notice(`Đã tải chương trình não ${hubId}, mã đội ${config.team}, kênh ${config.channel}, motor ${ports || "không có"}. Import file này vào Pybricks Code.`);
  } catch (error) { notice(error.message, true); }
}

function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob), link = document.createElement("a"); link.href = url; link.download = filename;
  document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function updateSimulator() { simulator?.setOptions({ dropDone: q("#sim-drop-done").checked, dropPong: q("#sim-drop-pong").checked, failPrepare: q("#sim-prepare-error").checked }); }
function renderLog() {
  const fragment = document.createDocumentFragment();
  logger.entries.slice(-150).forEach((entry) => {
    const row = document.createElement("tr");
    [new Date(entry.timestamp).toLocaleTimeString("vi-VN"), entry.direction, entry.event, entry.message].forEach((text) => { const cell = document.createElement("td"); cell.textContent = text || ""; row.append(cell); });
    fragment.append(row);
  });
  q("#logs").replaceChildren(fragment);
}

async function bootstrap() {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  let session;
  try {
    const response = await fetch("/api/auth/session", { cache: "no-store" });
    if (!response.ok) throw new Error("Không kiểm tra được phiên đăng nhập");
    session = await response.json();
    if (!session.authenticated) { location.assign("/?login=1&next=/admin/robots"); return; }
    localStorage.setItem("hon-roi.operator-trusted.v1", "1");
  } catch { notice("Cần kết nối máy chủ và đăng nhập để quản trị robot.", true); return; }
  createNodes();
  const response = await fetch("/api/runtime-config", { cache: "no-store" });
  if (!response.ok) throw new Error("Không tải được cấu hình robot và tích trò.");
  const config = await response.json(); games = config.games;
  admin = initRobotAdmin({ config, csrf: session.csrfToken, spikeController: controller, onSaved: () => { renderGames(); render(); } });
  bindSpikeFaultReports(controller, "robot-admin", () => session.csrfToken);
  renderGames();
  controller.addEventListener("state", () => { if (["fault", "disconnected"].includes(controller.state)) { interrupted = true; } render(); });
  controller.addEventListener("nodes", renderNodes);
  controller.addEventListener("fault", (event) => notice(event.detail.message, true));
  controller.addEventListener("ack", () => { if (currentGame) q("#performance").textContent = "Các não đã chuẩn bị; đang thử cảnh robot…"; });
  logger.addEventListener("entry", renderLog); logger.addEventListener("clear", renderLog);
  q("#connect").addEventListener("click", () => connect(false)); q("#simulate").addEventListener("click", () => connect(true));
  q("#prepare-master").addEventListener("click", prepareMaster);
  q("#disconnect").addEventListener("click", async () => { stopped = true; await controller.disconnect(); render(); });
  q("#stop").addEventListener("click", stop);
  q("#download").addEventListener("click", downloadProgram);
  q("#select-required").addEventListener("click", () => { try { selectRequired(); } catch (error) { notice(error.message, true); } });
  q("#test-light").addEventListener("click", () => test(101, "Thử đèn"));
  q("#test-beep").addEventListener("click", () => test(102, "Thử beep"));
  q("#test-motor").addEventListener("click", () => test(103, "Thử motor"));
  q("#test-motor-group").addEventListener("click", testMotorGroup);
  document.querySelectorAll(".sim-options input").forEach((input) => input.addEventListener("change", updateSimulator));
  q("#sim-disconnect").addEventListener("click", () => simulator?.simulateDisconnect());
  q("#network-form").addEventListener("submit", (event) => event.preventDefault());
  q("#network-form").addEventListener("change", () => { try { settings(); } catch (error) { notice(error.message, true); } });
  q("#clear-log").addEventListener("click", () => logger.clear());
  q("#export-log").addEventListener("click", () => saveBlob(new Blob([JSON.stringify({ ...logger.exportData(), diagnostics: controller.getDiagnostics(), nodes: controller.nodes }, null, 2)], { type: "application/json" }), `spike-debug-${Date.now()}.json`));
  window.addEventListener("pagehide", () => { controller.disconnect().catch(() => {}); });
  render();
}

bootstrap().catch((error) => notice(`Không khởi động được trang: ${error.message}`, true));
