export const EV3 = Object.freeze({
  SYSTEM_COMMAND_NO_REPLY: 0x81,
  WRITE_MAILBOX: 0x9e,
  DIRECT_COMMAND_NO_REPLY: 0x80,
  DIRECT_REPLY: 0x02,
  DIRECT_REPLY_ERROR: 0x04,
  SYSTEM_REPLY: 0x03,
  SYSTEM_REPLY_ERROR: 0x05,
  OP_OUTPUT_STOP: 0xa3,
  ALL_OUTPUTS: 0x0f,
  LAYER_0: 0x00,
  BRAKE: 0x01,
});

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: false });

export class ProtocolError extends Error {
  constructor(message, raw = null) {
    super(message);
    this.name = "ProtocolError";
    this.raw = raw;
  }
}

export class MessageCounter {
  constructor(initial = 1) {
    this.value = initial & 0xffff;
  }

  next() {
    const result = this.value;
    this.value = (this.value + 1) & 0xffff;
    return result;
  }
}

export class SequenceCounter {
  constructor(initial = 1, onAdvance = null) {
    this.value = Math.min(Math.max(Math.trunc(initial), 1), 99_999);
    this.onAdvance = onAdvance;
  }

  next() {
    const result = this.value;
    this.value = this.value >= 99_999 ? 1 : this.value + 1;
    this.onAdvance?.(this.value);
    return result;
  }
}

export function packWireValue(sequenceId, opcode) {
  if (!Number.isInteger(sequenceId) || sequenceId < 1 || sequenceId > 99_999) {
    throw new ProtocolError("sequenceId phải là số nguyên từ 1 đến 99999");
  }
  if (!Number.isInteger(opcode) || opcode < 0 || opcode > 99) {
    throw new ProtocolError("opcode phải là số nguyên từ 0 đến 99");
  }
  const value = sequenceId * 100 + opcode;
  if (value > 16_777_216) {
    throw new ProtocolError("wireValue vượt giới hạn số nguyên chính xác của float32");
  }
  return value;
}

export function unpackWireValue(value) {
  if (!Number.isFinite(value)) {
    throw new ProtocolError("Numeric mailbox không chứa số hữu hạn");
  }
  const rounded = Math.round(value);
  const sequenceId = Math.floor(rounded / 100);
  const opcode = rounded % 100;
  if (sequenceId < 1 || opcode < 0) {
    throw new ProtocolError(`wireValue không hợp lệ: ${value}`);
  }
  return { wireValue: rounded, sequenceId, opcode };
}

export function buildNumericMailboxPacket(mailbox, wireValue, messageCounter) {
  if (!/^[a-z][a-z0-9_-]{0,30}$/i.test(mailbox)) {
    throw new ProtocolError(`Tên mailbox không hợp lệ: ${mailbox}`);
  }
  if (!Number.isFinite(wireValue)) {
    throw new ProtocolError("Giá trị Numeric mailbox không hợp lệ");
  }

  const nameBytes = textEncoder.encode(mailbox);
  const encodedNameLength = nameBytes.length + 1;
  const payloadLength = 4;
  const commandSize = 2 + 1 + 1 + 1 + encodedNameLength + 2 + payloadLength;
  const packet = new Uint8Array(commandSize + 2);
  const view = new DataView(packet.buffer);
  let offset = 0;

  view.setUint16(offset, commandSize, true);
  offset += 2;
  view.setUint16(offset, messageCounter & 0xffff, true);
  offset += 2;
  view.setUint8(offset++, EV3.SYSTEM_COMMAND_NO_REPLY);
  view.setUint8(offset++, EV3.WRITE_MAILBOX);
  // WRITEMAILBOX counts the terminating NUL in the mailbox-name length.
  // EV3-G uses that declared size to find the numeric payload. Excluding the
  // NUL shifts the float by one byte (for example, 4593390 becomes ~-1.3e-31).
  view.setUint8(offset++, encodedNameLength);
  packet.set(nameBytes, offset);
  offset += nameBytes.length;
  view.setUint8(offset++, 0);
  view.setUint16(offset, payloadLength, true);
  offset += 2;
  view.setFloat32(offset, wireValue, true);

  return packet;
}

export function buildEmergencyStopPacket(messageCounter) {
  const commandSize = 9;
  const packet = new Uint8Array(commandSize + 2);
  const view = new DataView(packet.buffer);
  let offset = 0;

  view.setUint16(offset, commandSize, true);
  offset += 2;
  view.setUint16(offset, messageCounter & 0xffff, true);
  offset += 2;
  view.setUint8(offset++, EV3.DIRECT_COMMAND_NO_REPLY);
  view.setUint16(offset, 0, true);
  offset += 2;
  view.setUint8(offset++, EV3.OP_OUTPUT_STOP);
  view.setUint8(offset++, EV3.LAYER_0);
  view.setUint8(offset++, EV3.ALL_OUTPUTS);
  view.setUint8(offset, EV3.BRAKE);

  return packet;
}

export function bytesToHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0").toUpperCase()).join(" ");
}

function readMailboxFrame(frame, view, messageCounter, commandType) {
  let offset = 6;
  if (offset >= frame.length) {
    throw new ProtocolError("Mailbox frame thiếu name length", frame);
  }

  const declaredNameLength = view.getUint8(offset++);
  if (declaredNameLength < 1 || offset + declaredNameLength > frame.length) {
    throw new ProtocolError("Mailbox name length không hợp lệ", frame);
  }

  let nameField = frame.slice(offset, offset + declaredNameLength);
  offset += declaredNameLength;

  // The standard format includes the NUL terminator in the length byte. Also
  // accept legacy/non-standard frames that leave the terminator just after it.
  if (nameField[nameField.length - 1] !== 0 && frame[offset] === 0) {
    offset += 1;
  }
  while (nameField.length && nameField[nameField.length - 1] === 0) {
    nameField = nameField.slice(0, -1);
  }
  const mailbox = textDecoder.decode(nameField);

  if (offset + 2 > frame.length) {
    throw new ProtocolError("Mailbox frame thiếu payload length", frame);
  }
  const payloadLength = view.getUint16(offset, true);
  offset += 2;
  if (payloadLength < 0 || offset + payloadLength > frame.length) {
    throw new ProtocolError("Mailbox payload length không hợp lệ", frame);
  }
  const payload = frame.slice(offset, offset + payloadLength);
  const decoded = {
    kind: "mailbox",
    messageCounter,
    commandType,
    mailbox,
    payload,
    raw: frame,
  };

  if (payloadLength === 4) {
    const payloadView = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
    decoded.value = payloadView.getFloat32(0, true);
    try {
      Object.assign(decoded, unpackWireValue(decoded.value));
    } catch {
      // Keep raw numeric data available to diagnostics even when it is not a wireValue.
    }
  }
  return decoded;
}

export function decodeFrame(frame) {
  const bytes = frame instanceof Uint8Array ? frame : new Uint8Array(frame);
  if (bytes.length < 5) {
    throw new ProtocolError("EV3 frame quá ngắn", bytes);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const declaredLength = view.getUint16(0, true);
  if (declaredLength + 2 !== bytes.length) {
    throw new ProtocolError(
      `EV3 frame length sai: khai báo ${declaredLength}, thực tế ${bytes.length - 2}`,
      bytes,
    );
  }

  const messageCounter = view.getUint16(2, true);
  const commandType = view.getUint8(4);
  if (
    commandType === EV3.SYSTEM_COMMAND_NO_REPLY &&
    bytes.length >= 7 &&
    view.getUint8(5) === EV3.WRITE_MAILBOX
  ) {
    return readMailboxFrame(bytes, view, messageCounter, commandType);
  }

  if (commandType === EV3.DIRECT_COMMAND_NO_REPLY) {
    return {
      kind: "direct-command",
      messageCounter,
      commandType,
      opcode: bytes.length > 7 ? view.getUint8(7) : null,
      raw: bytes,
    };
  }

  if ([EV3.DIRECT_REPLY, EV3.DIRECT_REPLY_ERROR].includes(commandType)) {
    return {
      kind: "direct-reply",
      messageCounter,
      commandType,
      ok: commandType === EV3.DIRECT_REPLY,
      payload: bytes.slice(5),
      raw: bytes,
    };
  }

  if ([EV3.SYSTEM_REPLY, EV3.SYSTEM_REPLY_ERROR].includes(commandType)) {
    return {
      kind: "system-reply",
      messageCounter,
      commandType,
      ok: commandType === EV3.SYSTEM_REPLY,
      payload: bytes.slice(5),
      raw: bytes,
    };
  }

  return { kind: "unknown", messageCounter, commandType, raw: bytes };
}

export class FrameParser {
  constructor({ maxFrameSize = 1024 } = {}) {
    this.maxFrameSize = maxFrameSize;
    this.buffer = new Uint8Array(0);
  }

  reset() {
    this.buffer = new Uint8Array(0);
  }

  push(chunk) {
    const incoming = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
    if (!incoming.length) return [];

    const combined = new Uint8Array(this.buffer.length + incoming.length);
    combined.set(this.buffer);
    combined.set(incoming, this.buffer.length);
    this.buffer = combined;

    const frames = [];
    while (this.buffer.length >= 2) {
      const view = new DataView(this.buffer.buffer, this.buffer.byteOffset, this.buffer.byteLength);
      const declaredLength = view.getUint16(0, true);
      const totalLength = declaredLength + 2;
      if (declaredLength < 3 || totalLength > this.maxFrameSize) {
        const raw = this.buffer;
        this.reset();
        throw new ProtocolError(`Frame length ngoài giới hạn: ${declaredLength}`, raw);
      }
      if (this.buffer.length < totalLength) break;

      frames.push(this.buffer.slice(0, totalLength));
      this.buffer = this.buffer.slice(totalLength);
    }
    return frames;
  }
}
