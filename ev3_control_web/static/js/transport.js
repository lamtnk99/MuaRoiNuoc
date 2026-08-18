const SPP_UUID = "00001101-0000-1000-8000-00805f9b34fb";

export const SerialSelectionMode = Object.freeze({
  BLUETOOTH: "bluetooth",
  MANUAL: "manual",
});

export function serialRequestOptions(selectionMode = SerialSelectionMode.BLUETOOTH) {
  if (selectionMode === SerialSelectionMode.MANUAL) return undefined;
  if (selectionMode === SerialSelectionMode.BLUETOOTH) {
    return { filters: [{ bluetoothServiceClassId: SPP_UUID }] };
  }
  throw new TypeError(`Chế độ chọn serial không hợp lệ: ${selectionMode}`);
}

function transportEvent(type, detail = {}) {
  return new CustomEvent(type, { detail });
}

export class SerialTransport extends EventTarget {
  constructor({ baudRate = 115200, selectionMode = SerialSelectionMode.BLUETOOTH } = {}) {
    super();
    this.baudRate = baudRate;
    this.selectionMode = selectionMode;
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.connected = false;
    this.disconnecting = false;
    this.normalQueue = [];
    this.priorityQueue = [];
    this.draining = false;
    this.info = {};
    this.boundNavigatorDisconnect = (event) => {
      const disconnectedPort = event.port ?? event.target;
      if (disconnectedPort === this.port) this.#handleUnexpectedDisconnect("Thiết bị Bluetooth đã ngắt");
    };
  }

  static diagnostics() {
    return {
      secureContext: globalThis.isSecureContext === true,
      webSerial: "serial" in globalThis.navigator,
      userAgent: globalThis.navigator?.userAgent ?? "unknown",
    };
  }

  async connect() {
    const diag = SerialTransport.diagnostics();
    if (!diag.secureContext) {
      throw new Error("Web Serial yêu cầu localhost hoặc HTTPS");
    }
    if (!diag.webSerial) {
      throw new Error("Trình duyệt này không hỗ trợ Web Serial. Hãy dùng Chrome desktop.");
    }
    if (this.connected) return;

    this.disconnecting = false;
    const requestOptions = serialRequestOptions(this.selectionMode);
    this.port = requestOptions
      ? await navigator.serial.requestPort(requestOptions)
      : await navigator.serial.requestPort();
    try {
      await this.port.open({ baudRate: this.baudRate, bufferSize: 4096 });
    } catch (error) {
      // A failed RFCOMM open can otherwise leave the selected SerialPort
      // referenced until the page is refreshed, making the next retry harder.
      try {
        await this.port.close();
      } catch {
        // The port may never have reached an open state.
      }
      this.port = null;
      this.info = {};
      throw error;
    }
    this.info = this.port.getInfo?.() ?? {};
    this.writer = this.port.writable.getWriter();
    this.connected = true;
    navigator.serial.addEventListener("disconnect", this.boundNavigatorDisconnect);
    this.dispatchEvent(transportEvent("connect", { info: this.info }));
    this.#readLoop();
  }

  send(packet, { priority = false, label = "packet" } = {}) {
    if (!this.connected || !this.writer) {
      return Promise.reject(new Error("Bluetooth serial chưa kết nối"));
    }
    const bytes = packet instanceof Uint8Array ? packet.slice() : new Uint8Array(packet);
    return new Promise((resolve, reject) => {
      const item = { bytes, label, resolve, reject };
      (priority ? this.priorityQueue : this.normalQueue).push(item);
      this.#drain();
    });
  }

  clearNormalQueue(reason = "Hủy bởi STOP") {
    const error = new Error(reason);
    for (const item of this.normalQueue.splice(0)) item.reject(error);
  }

  async #drain() {
    if (this.draining || !this.connected || !this.writer) return;
    this.draining = true;
    try {
      while (this.connected && (this.priorityQueue.length || this.normalQueue.length)) {
        const item = this.priorityQueue.shift() ?? this.normalQueue.shift();
        try {
          await this.writer.write(item.bytes);
          item.resolve();
        } catch (error) {
          item.reject(error);
          this.dispatchEvent(transportEvent("error", { error, phase: "write", label: item.label }));
          throw error;
        }
      }
    } catch {
      this.#rejectQueues("Hàng đợi serial bị dừng do lỗi ghi");
    } finally {
      this.draining = false;
    }
  }

  async #readLoop() {
    try {
      while (this.connected && this.port?.readable) {
        this.reader = this.port.readable.getReader();
        try {
          while (this.connected) {
            const { value, done } = await this.reader.read();
            if (done) break;
            if (value?.length) {
              this.dispatchEvent(transportEvent("data", { bytes: new Uint8Array(value) }));
            }
          }
        } finally {
          this.reader.releaseLock();
          this.reader = null;
        }
        if (!this.connected) break;
      }
      if (!this.disconnecting && this.connected) {
        this.#handleUnexpectedDisconnect("Luồng đọc Bluetooth đã kết thúc");
      }
    } catch (error) {
      if (!this.disconnecting) {
        this.dispatchEvent(transportEvent("error", { error, phase: "read" }));
        this.#handleUnexpectedDisconnect(error.message || "Lỗi đọc Bluetooth");
      }
    }
  }

  #handleUnexpectedDisconnect(reason) {
    if (!this.connected) return;
    this.connected = false;
    this.#rejectQueues(reason);
    this.dispatchEvent(transportEvent("disconnect", { reason, unexpected: true }));
  }

  #rejectQueues(reason) {
    const error = new Error(reason);
    for (const item of [...this.priorityQueue.splice(0), ...this.normalQueue.splice(0)]) {
      item.reject(error);
    }
  }

  async disconnect() {
    if (!this.port) return;
    this.disconnecting = true;
    this.connected = false;
    this.#rejectQueues("Đã ngắt kết nối");
    navigator.serial?.removeEventListener("disconnect", this.boundNavigatorDisconnect);
    try {
      await this.reader?.cancel();
    } catch {
      // Reader may already be closed by the operating system.
    }
    try {
      this.writer?.releaseLock();
    } catch {
      // Writer may already be released after a fatal error.
    }
    this.writer = null;
    try {
      await this.port.close();
    } catch {
      // Closing an already disconnected RFCOMM port can throw on Windows.
    }
    this.port = null;
    this.info = {};
    this.disconnecting = false;
    this.dispatchEvent(transportEvent("disconnect", { reason: "Ngắt kết nối thủ công", unexpected: false }));
  }

  getDiagnostics() {
    return {
      mode: this.selectionMode === SerialSelectionMode.MANUAL ? "EV3 thật · COM thủ công" : "EV3 thật · Bluetooth SPP",
      selectionMode: this.selectionMode,
      permission: this.port ? "Đã cấp" : "Chưa chọn thiết bị",
      connected: this.connected,
      logicalConnected: this.port?.connected ?? "—",
      baudRate: this.baudRate,
      serviceId: this.info.bluetoothServiceClassId ?? "SPP / chưa xác định",
      usbVendorId: this.info.usbVendorId ?? "—",
      reader: this.reader ? "locked" : "idle",
      writer: this.writer ? "locked" : "idle",
      queue: this.priorityQueue.length + this.normalQueue.length,
    };
  }
}

export { SPP_UUID };
