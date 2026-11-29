const state = { session: null, games: [], maxAudioBytes: 50 * 1024 * 1024, maxActionSeconds: 120 };
const byId = (id) => document.getElementById(id);

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>'"]/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;",
  })[char]);
}

async function json(response) {
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) {
    location.assign("/?login=1&next=/admin");
    throw new Error("Phiên đăng nhập đã hết hạn");
  }
  if (!response.ok) throw new Error(data.detail || `HTTP ${response.status}`);
  return data;
}

function toast(message, type = "info") {
  const node = document.createElement("div");
  node.className = `toast ${type}`;
  node.textContent = message;
  byId("toastRegion").append(node);
  setTimeout(() => node.remove(), 4200);
}

function size(value) {
  if (!Number.isFinite(value)) return "—";
  return value >= 1024 * 1024 ? `${(value / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(value / 1024)} KB`;
}

function render() {
  const grid = byId("gameGrid");
  grid.innerHTML = state.games.map((game) => `
    <article class="game-card" data-id="${game.id}">
      <div class="game-head"><div class="game-title"><span class="opcode">${game.opcode}</span><div><h2>${escapeHtml(game.name)}</h2><small>ID tích trò cố định ${game.id}</small></div></div>
        <label class="switch"><input class="enabled" type="checkbox" ${game.enabled ? "checked" : ""}> Hiển thị nút</label></div>
      <div class="fields">
        <label class="field"><span>Tên nút chạy</span><input class="run-label" type="text" maxlength="40" value="${escapeHtml(game.runLabel)}"></label>
        <label class="field"><span>Opcode EV3</span><input class="opcode-input" type="number" min="1" max="89" step="1" value="${game.opcode}"></label>
        <label class="field"><span>Timeout DONE (giây)</span><input class="timeout" type="number" min="1" max="${state.maxActionSeconds}" step="1" required value="${Math.round(game.timeoutMs / 1000)}"></label>
      </div>
      <div class="audio-panel">
        <span class="audio-label">Audio đồng bộ sau ACK</span>
        <div class="audio-current">
          <div class="audio-meta">${game.audio
            ? `<strong>${escapeHtml(game.audio.name)}</strong><span>${escapeHtml(game.audio.mimeType)} · ${size(game.audio.sizeBytes)}</span>`
            : "<strong>Chưa có audio</strong><span>Robot vẫn chạy bình thường</span>"}</div>
          ${game.audio ? `<audio preload="none" src="${escapeHtml(game.audio.url)}"></audio><button class="button ghost preview" type="button">Nghe thử</button>` : ""}
        </div>
        <div class="audio-actions">
          <label class="button ghost file-button">${game.audio ? "Thay audio" : "Tải audio"}<input class="audio-file" type="file" accept=".mp3,.wav,.ogg,audio/mpeg,audio/wav,audio/ogg"></label>
          ${game.audio ? '<button class="button danger delete-audio" type="button">Xóa audio</button>' : ""}
        </div>
      </div>
      <div class="actions"><button class="button save-game" type="button">Lưu tích trò ${game.id}</button></div>
    </article>`).join("");

  grid.querySelectorAll(".game-card").forEach((card) => {
    const gameId = Number(card.dataset.id);
    card.querySelector(".save-game").addEventListener("click", () => saveGame(gameId, card));
    card.querySelector(".audio-file").addEventListener("change", (event) => uploadAudio(gameId, event.target.files?.[0], card));
    card.querySelector(".delete-audio")?.addEventListener("click", () => deleteAudio(gameId, card));
    card.querySelector(".preview")?.addEventListener("click", (event) => previewAudio(card, event.currentTarget));
  });
}

function setBusy(card, busy) {
  card.querySelectorAll("button,input").forEach((element) => { element.disabled = busy; });
  let progress = card.querySelector(".progress");
  if (busy && !progress) {
    progress = document.createElement("div");
    progress.className = "progress";
    progress.innerHTML = "<span></span>";
    card.prepend(progress);
  } else if (!busy) progress?.remove();
}

function replaceGame(game) {
  state.games = state.games.map((current) => current.id === game.id ? game : current);
  render();
}

async function saveGame(gameId, card) {
  const timeout = card.querySelector(".timeout");
  if (!timeout.reportValidity()) {
    toast(`Timeout DONE phải từ 1 đến ${state.maxActionSeconds} giây.`, "error");
    return;
  }
  setBusy(card, true);
  try {
    const data = await json(await fetch(`/api/admin/games/${gameId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": state.session.csrfToken },
      body: JSON.stringify({
        opcode: Number(card.querySelector(".opcode-input").value),
        runLabel: card.querySelector(".run-label").value,
        enabled: card.querySelector(".enabled").checked,
        timeoutMs: Number(timeout.value) * 1000,
      }),
    }));
    replaceGame(data.game);
    toast(`Đã lưu ${data.game.name}. Tải lại trang trình diễn để áp dụng.`);
  } catch (error) {
    toast(error.message, "error");
    setBusy(card, false);
  }
}

async function uploadAudio(gameId, file, card) {
  if (!file) return;
  if (file.size > state.maxAudioBytes) {
    toast("Audio vượt quá giới hạn 50 MB", "error");
    return;
  }
  setBusy(card, true);
  const body = new FormData();
  body.append("audio", file);
  try {
    const data = await json(await fetch(`/api/admin/games/${gameId}/audio`, {
      method: "POST", headers: { "X-CSRF-Token": state.session.csrfToken }, body,
    }));
    replaceGame(data.game);
    toast(`Đã tải audio cho ${data.game.name}`);
  } catch (error) {
    toast(error.message, "error");
    setBusy(card, false);
  }
}

async function deleteAudio(gameId, card) {
  if (!confirm("Xóa audio của tích trò này?")) return;
  setBusy(card, true);
  try {
    const data = await json(await fetch(`/api/admin/games/${gameId}/audio`, {
      method: "DELETE", headers: { "X-CSRF-Token": state.session.csrfToken },
    }));
    replaceGame(data.game);
    toast(`Đã xóa audio của ${data.game.name}`);
  } catch (error) {
    toast(error.message, "error");
    setBusy(card, false);
  }
}

function previewAudio(card, button) {
  const audio = card.querySelector("audio");
  document.querySelectorAll("audio").forEach((other) => { if (other !== audio) other.pause(); });
  if (audio.paused) {
    audio.play().then(() => { button.textContent = "Tạm dừng"; }).catch((error) => toast(error.message, "error"));
  } else {
    audio.pause();
    button.textContent = "Nghe thử";
  }
  audio.onended = () => { button.textContent = "Nghe thử"; };
}

async function logout() {
  try {
    await fetch("/api/auth/logout", { method: "POST", headers: { "X-CSRF-Token": state.session.csrfToken } });
  } finally {
    localStorage.removeItem("hon-roi.operator-trusted.v1");
    location.assign("/");
  }
}

async function bootstrap() {
  try {
    state.session = await json(await fetch("/api/auth/session", { cache: "no-store" }));
    if (!state.session.authenticated) return location.assign("/?login=1&next=/admin");
    const data = await json(await fetch("/api/admin/games", { cache: "no-store" }));
    state.games = data.games;
    state.maxAudioBytes = data.maxAudioBytes;
    if (Number.isInteger(data.maxActionTimeoutMs)) state.maxActionSeconds = data.maxActionTimeoutMs / 1000;
    byId("logoutButton").addEventListener("click", logout);
    byId("adminNotice").hidden = false;
    byId("adminNotice").textContent = "Sau khi lưu, hãy tải lại trang trình diễn khi robot đang rảnh.";
    render();
  } catch (error) {
    byId("gameGrid").innerHTML = `<div class="loading">${escapeHtml(error.message)}</div>`;
  }
}

bootstrap();
