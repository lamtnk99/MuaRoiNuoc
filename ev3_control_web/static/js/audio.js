export class SynchronizedAudio {
  constructor(games, logger = null) {
    this.games = new Map(games.map((game) => [game.id, game]));
    this.logger = logger;
    this.raw = new Map();
    this.decoded = new Map();
    this.context = null;
    this.playback = null;
    this.completion = null;
    games.filter((game) => game.audio?.url).forEach((game) => this.prefetch(game));
  }

  prefetch(game) {
    if (!game.audio?.url || this.raw.has(game.id)) return;
    const promise = fetch(game.audio.url, { cache: "force-cache" }).then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.arrayBuffer();
    });
    this.raw.set(game.id, promise);
    promise.catch((error) => this.#log("audio-prefetch-error", `Không tải trước được audio: ${error.message}`, {
      gameId: game.id,
      level: "ERROR",
    }));
  }

  async prepare(game) {
    if (!game.audio?.url) return { ready: false, warning: "Tích trò này chưa được gắn audio." };
    try {
      const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AudioContextClass) throw new Error("trình duyệt không hỗ trợ Web Audio");
      this.context ||= new AudioContextClass();
      await this.context.resume();
      this.prefetch(game);
      if (!this.decoded.has(game.id)) {
        const data = await this.raw.get(game.id);
        this.decoded.set(game.id, await this.context.decodeAudioData(data.slice(0)));
      }
      const durationSeconds = this.decoded.get(game.id)?.duration ?? null;
      this.#log("audio-ready", `Audio đã giải mã${durationSeconds ? ` · ${durationSeconds.toFixed(2)} giây` : ""}`, {
        gameId: game.id,
        durationSeconds,
      });
      return { ready: true, warning: "" };
    } catch (error) {
      this.#log("audio-prepare-error", `Không chuẩn bị được audio: ${error.message}`, {
        gameId: game.id,
        level: "ERROR",
      });
      return { ready: false, warning: `Không phát được audio (${error.message}); robot vẫn tiếp tục chạy.` };
    }
  }

  arm(gameId, ready) {
    this.#finish("superseded");
    if (!ready) return Promise.resolve({ reason: "unavailable" });
    return new Promise((resolve) => {
      this.completion = { gameId, resolve };
    });
  }

  start(gameId) {
    const buffer = this.decoded.get(gameId);
    if (!buffer || !this.context) {
      this.#finish("unavailable", gameId);
      return false;
    }

    // Invalidate the previous playback before stopping it. Its delayed
    // `onended` event must never complete the newly armed performance.
    this.#stopSource(0);
    const source = this.context.createBufferSource();
    const gain = this.context.createGain();
    const token = Symbol("audio-playback");
    const startedAt = performance.now();
    source.buffer = buffer;
    source.connect(gain).connect(this.context.destination);
    gain.gain.value = 1;
    this.playback = { token, gameId, source, gain, startedAt, durationSeconds: buffer.duration };
    source.onended = () => {
      if (this.playback?.token !== token) return;
      const elapsedSeconds = (performance.now() - startedAt) / 1000;
      this.playback = null;
      this.#log("audio-ended", `Audio đã phát hết · ${elapsedSeconds.toFixed(2)} giây`, {
        gameId,
        elapsedSeconds,
        durationSeconds: buffer.duration,
      });
      this.#finish("ended", gameId);
    };
    source.start();
    this.#log("audio-start", `Audio bắt đầu · dự kiến ${buffer.duration.toFixed(2)} giây`, {
      gameId,
      durationSeconds: buffer.duration,
    });
    return true;
  }

  stop(fadeSeconds = 0.2, reason = "stopped") {
    const playback = this.playback;
    this.#stopSource(fadeSeconds);
    if (playback) {
      const elapsedSeconds = (performance.now() - playback.startedAt) / 1000;
      this.#log("audio-stopped", `Audio bị dừng (${reason}) sau ${elapsedSeconds.toFixed(2)} giây`, {
        gameId: playback.gameId,
        reason,
        elapsedSeconds,
        durationSeconds: playback.durationSeconds,
      });
    }
    this.#finish(reason);
  }

  #stopSource(fadeSeconds) {
    const playback = this.playback;
    if (!playback || !this.context) return;
    // Clear first so the old source's eventual onended callback is ignored.
    this.playback = null;
    const now = this.context.currentTime;
    try {
      playback.gain.gain.cancelScheduledValues(now);
      playback.gain.gain.setValueAtTime(Math.max(0.0001, playback.gain.gain.value), now);
      if (fadeSeconds > 0) playback.gain.gain.exponentialRampToValueAtTime(0.0001, now + fadeSeconds);
      playback.source.stop(now + fadeSeconds + 0.02);
    } catch {
      // The source may already have ended.
    }
  }

  #finish(reason, gameId = null) {
    const completion = this.completion;
    if (!completion || (gameId !== null && completion.gameId !== gameId)) return;
    this.completion = null;
    completion.resolve({ reason });
  }

  #log(event, message, fields = {}) {
    const { level = "INFO", ...detail } = fields;
    this.logger?.add({ level, direction: "AUDIO", event, message, ...detail });
  }

  getDiagnostics() {
    return {
      audioContext: this.context?.state ?? "chưa khởi tạo",
      audioActive: Boolean(this.playback),
      audioGameId: this.playback?.gameId ?? "—",
      audioDurationSeconds: this.playback?.durationSeconds ?? "—",
      audioElapsedSeconds: this.playback
        ? ((performance.now() - this.playback.startedAt) / 1000).toFixed(2)
        : "—",
    };
  }
}
