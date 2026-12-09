const PROTOCOL_EVENTS = new Set([
  "BLE", "HUB_STATUS", "START_PROGRAM", "HELLO", "READY", "RUN", "RUN_LOCAL", "ACK", "DONE", "STOP", "ERROR",
  "GATT_WRITE", "STDIN_FLOW", "BAD_JSON", "STDOUT_OVERFLOW", "PING", "PONG",
  "STALE_STATUS_DROPPED", "STATUS_DROPPED", "INPUT_DROPPED",
]);

const clip = (value, size) => String(value ?? "").slice(0, size);
const age = (value) => Number.isFinite(value) ? Math.max(0, value) : null;

export function bindSpikeFaultReports(controller, source, getCsrfToken) {
  let reportedSession;
  controller.addEventListener("fault", async ({ detail }) => {
    const csrf = getCsrfToken();
    const diagnostics = controller.getDiagnostics();
    // Simulators do not implement the physical transport diagnostics.
    if (!csrf || diagnostics.transportVersion === undefined || reportedSession === diagnostics.session) return;
    reportedSession = diagnostics.session;
    const entries = controller.logger?.entries ?? [];
    const lastStatus = entries.findLast((entry) => entry.event === "HUB_STATUS");
    const recent = entries
      .filter((entry) => entry === lastStatus || (entry.event !== "HUB_STATUS" && PROTOCOL_EVENTS.has(entry.event))).slice(-12)
      .map((entry) => ({ at: clip(entry.timestamp, 32), event: entry.event, message: clip(entry.message, 420) }));
    const body = {
      source, phase: detail.phase, code: detail.code, message: clip(detail.message, 500),
      session: diagnostics.session, sequence: detail.sequence, command: clip(detail.command, 16),
      firmware: clip(diagnostics.firmware, 48), profile: clip(diagnostics.profile, 32),
      master_build: clip(diagnostics.master?.build, 80), slot: diagnostics.hubStatus?.selectedSlot ?? null,
      running: diagnostics.hubRunning ?? null,
      heartbeat_age_ms: age(diagnostics.heartbeatAgeMs), stdout_age_ms: age(diagnostics.stdoutAgeMs),
      watchdog_ms: diagnostics.watchdogMs, host_lease_ms: diagnostics.master?.hostLeaseMs ?? null,
      ping_age_ms: age(diagnostics.lastPingAgeMs), transport_version: diagnostics.transportVersion,
      dropped_status: diagnostics.droppedStatus,
      heartbeat_queued: diagnostics.heartbeatQueued,
      compact_ping: diagnostics.compactPing, last_write: diagnostics.lastWrite,
      pong_credit: diagnostics.pongCredit, heartbeat_ms: diagnostics.heartbeatMs,
      pong_rtt_ms: age(diagnostics.pongRttMs), max_pong_rtt_ms: age(diagnostics.maxPongRttMs),
      radio: diagnostics.radio ?? [],
      expected: diagnostics.expected ?? [], wire: clip(detail.wire, 420), recent,
      counters: { sent: diagnostics.sentBytes, read: diagnostics.hubInputCount, expected: detail.expectedCredit },
    };
    try {
      const response = await fetch("/api/admin/robot-faults", {
        method: "POST", keepalive: true,
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf }, body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const { id } = await response.json();
      controller.log("STATE", "VPS_LOG", `Đã ghi lỗi SPIKE trên VPS. Mã ${id}.`);
    } catch (error) {
      controller.log("ERROR", "VPS_LOG_FAILED", `Chưa gửi được lỗi lên VPS (${error.message}). Hãy dùng Export JSON.`);
    }
  });
}
