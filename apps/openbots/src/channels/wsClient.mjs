// A minimal RFC 6455 WebSocket: the client the Slack gateway (slack.mjs) opens its Socket Mode
// link with, and the frame codec the stub Slack (scripts/qa/stubs/slack.mjs) serves it with.
// Node 24 ships a WebSocket client, but it resolves the host itself: the channels egress
// (egress.mjs) must connect to exactly the address it checked (DNS pinning, like notify's
// `pinnedRequest`), so the upgrade goes through `http(s).request` with a pinned `lookup`, TLS
// still verifying the host name (`servername`). No dependency.
//
//   - the handshake: a random Sec-WebSocket-Key, the server's Sec-WebSocket-Accept checked, a
//     deadline, no redirects (a non-101 answer is an error with its status);
//   - frames: text, binary (ignored), close, ping (answered), pong; client frames masked, server
//     frames unmasked (either side refuses the other's wrong kind: 1002); fragmentation with
//     control frames between fragments; RSV bits refused (no extensions are negotiated);
//   - a cap on one message (1 MiB by default): a bigger one closes with 1009 before it is
//     buffered; invalid UTF-8 in a text message closes with 1007;
//   - the close handshake: a close is answered with the same code, the socket ends after it (or
//     after 3 s), and `close(code, reason)` is emitted once, 1006 when the socket just went away.
//
// Events of a WsConnection: `open`, `message` (text), `ping`, `pong`, `close` (code, reason), `error`.
import * as crypto from "node:crypto";
import { EventEmitter } from "node:events";
import * as http from "node:http";
import * as https from "node:https";
import * as net from "node:net";

/** The GUID RFC 6455 §1.3 appends to the key. */
const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
export const OPCODES = Object.freeze({ continuation: 0x0, text: 0x1, binary: 0x2, close: 0x8, ping: 0x9, pong: 0xa });
export const CLOSE_CODES = Object.freeze({ normal: 1000, goingAway: 1001, protocolError: 1002, unsupported: 1003, noStatus: 1005, abnormal: 1006, invalidData: 1007, policy: 1008, tooBig: 1009, internal: 1011 });
/** The largest message either side accepts by default. */
export const MAX_MESSAGE_BYTES = 1024 * 1024;
const CLOSE_GRACE_MS = 3000;

/** A protocol violation: `code` is the close code to send. */
export class WsProtocolError extends Error {
  constructor(message, code = CLOSE_CODES.protocolError) {
    super(message);
    this.name = "WsProtocolError";
    this.code = code;
  }
}

/** The Sec-WebSocket-Accept value for a key. */
export const acceptKey = (key) => crypto.createHash("sha1").update(`${key}${WS_GUID}`).digest("base64");

/** Whether a received close code may appear on the wire (RFC 6455 §7.4). */
export const validCloseCode = (code) => (code >= 1000 && code <= 1003) || (code >= 1007 && code <= 1011) || (code >= 3000 && code <= 4999);

/**
 * One frame as bytes. `mask`: true (a random key, what a client sends), a 4-byte Buffer (tests),
 * or false (a server's frames).
 */
export function encodeFrame(opcode, payload = Buffer.alloc(0), { fin = true, mask = false } = {}) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const length = data.length;
  const extra = length < 126 ? 0 : length < 65536 ? 2 : 8;
  const key = mask === true ? crypto.randomBytes(4) : Buffer.isBuffer(mask) ? mask : null;
  const header = Buffer.alloc(2 + extra + (key ? 4 : 0));
  header[0] = (fin ? 0x80 : 0) | (opcode & 0x0f);
  header[1] = (key ? 0x80 : 0) | (length < 126 ? length : length < 65536 ? 126 : 127);
  if (extra === 2) header.writeUInt16BE(length, 2);
  if (extra === 8) header.writeBigUInt64BE(BigInt(length), 2);
  if (!key) return Buffer.concat([header, data]);
  key.copy(header, 2 + extra);
  const masked = Buffer.alloc(length);
  for (let index = 0; index < length; index += 1) masked[index] = data[index] ^ key[index & 3];
  return Buffer.concat([header, masked]);
}

/** A close frame's payload: the code and a reason cut to fit 125 bytes. */
export function closePayload(code, reason = "") {
  if (code === undefined || code === null) return Buffer.alloc(0);
  let text = Buffer.from(String(reason));
  if (text.length > 123) text = text.subarray(0, 123);
  const out = Buffer.alloc(2 + text.length);
  out.writeUInt16BE(code, 0);
  text.copy(out, 2);
  return out;
}

/**
 * The first frame in `buffer`, or null when it isn't all there yet: `{ fin, opcode, masked,
 * payload (unmasked), bytes }`. Throws WsProtocolError on a malformed header, or a payload over
 * `maxPayloadBytes` (1009) as soon as its length is read.
 */
export function decodeFrame(buffer, { maxPayloadBytes = MAX_MESSAGE_BYTES } = {}) {
  if (buffer.length < 2) return null;
  const fin = (buffer[0] & 0x80) !== 0;
  if ((buffer[0] & 0x70) !== 0) throw new WsProtocolError("reserved bits set without an extension");
  const opcode = buffer[0] & 0x0f;
  if (![0x0, 0x1, 0x2, 0x8, 0x9, 0xa].includes(opcode)) throw new WsProtocolError(`unknown opcode ${opcode}`);
  const masked = (buffer[1] & 0x80) !== 0;
  let length = buffer[1] & 0x7f;
  let offset = 2;
  if (length === 126) {
    if (buffer.length < 4) return null;
    length = buffer.readUInt16BE(2);
    offset = 4;
  } else if (length === 127) {
    if (buffer.length < 10) return null;
    const big = buffer.readBigUInt64BE(2);
    if (big > BigInt(Number.MAX_SAFE_INTEGER)) throw new WsProtocolError("frame too large", CLOSE_CODES.tooBig);
    length = Number(big);
    offset = 10;
  }
  if (opcode >= 0x8 && (length > 125 || !fin)) throw new WsProtocolError("a control frame must be whole and at most 125 bytes");
  if (length > maxPayloadBytes) throw new WsProtocolError(`a frame of ${length} bytes is over the ${maxPayloadBytes}-byte cap`, CLOSE_CODES.tooBig);
  const keyBytes = masked ? 4 : 0;
  if (buffer.length < offset + keyBytes + length) return null;
  const key = masked ? buffer.subarray(offset, offset + 4) : null;
  offset += keyBytes;
  const payload = Buffer.from(buffer.subarray(offset, offset + length));
  if (key) for (let index = 0; index < payload.length; index += 1) payload[index] ^= key[index & 3];
  return { fin, opcode, masked, payload, bytes: offset + length };
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

/**
 * One WebSocket over a connected socket. `role: "client"` masks what it sends and refuses masked
 * frames; `"server"` the opposite. Created detached by `connectWebSocket` (attached at the
 * upgrade) or attached at once by `acceptWebSocket`.
 */
export class WsConnection extends EventEmitter {
  #socket = null;
  #role;
  #maxMessageBytes;
  #buffer = Buffer.alloc(0);
  #fragments = null;
  #closeSent = false;
  #closeReceived = false;
  #closedEmitted = false;
  #closeInfo = null;
  #graceTimer = null;

  constructor({ role = "client", maxMessageBytes = MAX_MESSAGE_BYTES } = {}) {
    super();
    this.#role = role;
    this.#maxMessageBytes = maxMessageBytes;
    /** connecting | open | closing | closed */
    this.state = "connecting";
    /** When a frame last arrived (ms): the Slack client's liveness check. */
    this.lastReceivedAt = Date.now();
  }

  /** Takes over a socket after the handshake; `head`: bytes already read past the HTTP head. */
  attach(socket, head = Buffer.alloc(0)) {
    this.#socket = socket;
    this.state = "open";
    socket.setNoDelay?.(true);
    socket.on("data", (chunk) => this.#onData(chunk));
    socket.on("error", (error) => this.emit("error", error));
    socket.on("close", () => this.#finish());
    socket.on("end", () => socket.end());
    this.emit("open");
    if (head.length > 0) this.#onData(head);
    return this;
  }

  /** Sends a text message (silently dropped unless open). */
  send(text) {
    if (this.state !== "open") return false;
    return this.#write(OPCODES.text, Buffer.from(String(text)));
  }

  ping(data = Buffer.alloc(0)) {
    if (this.state !== "open") return false;
    return this.#write(OPCODES.ping, Buffer.from(data));
  }

  /** Starts the close handshake; the socket ends when the peer answers, or after 3 s. */
  close(code = CLOSE_CODES.normal, reason = "") {
    if (this.state === "closed" || this.#socket === null) {
      if (this.state === "connecting") this.#fail(code, reason);
      return;
    }
    if (this.#closeSent) return;
    this.#closeSent = true;
    this.#closeInfo ??= { code, reason };
    this.state = "closing";
    this.#write(OPCODES.close, closePayload(code, reason));
    this.#graceTimer = setTimeout(() => this.#socket?.destroy(), CLOSE_GRACE_MS);
    this.#graceTimer.unref?.();
  }

  /** Drops the socket at once (no close handshake): the peer sees 1006. */
  terminate() {
    if (this.#socket) this.#socket.destroy();
    else this.#fail(CLOSE_CODES.abnormal, "terminated");
  }

  /** Before attach: the handshake failed. */
  fail(error) {
    this.emit("error", error);
    this.#fail(CLOSE_CODES.abnormal, error?.message ?? "connect failed");
  }

  #fail(code, reason) {
    this.state = "closed";
    if (this.#closedEmitted) return;
    this.#closedEmitted = true;
    this.emit("close", code, reason);
  }

  #write(opcode, payload) {
    try {
      return this.#socket.write(encodeFrame(opcode, payload, { mask: this.#role === "client" }));
    } catch {
      return false;
    }
  }

  #onData(chunk) {
    this.lastReceivedAt = Date.now();
    this.#buffer = this.#buffer.length === 0 ? chunk : Buffer.concat([this.#buffer, chunk]);
    try {
      for (;;) {
        if (this.state === "closed") return;
        const frame = decodeFrame(this.#buffer, { maxPayloadBytes: this.#maxMessageBytes });
        if (frame === null) return;
        this.#buffer = this.#buffer.subarray(frame.bytes);
        this.#onFrame(frame);
      }
    } catch (error) {
      const code = error instanceof WsProtocolError ? error.code : CLOSE_CODES.protocolError;
      this.emit("error", error);
      this.#buffer = Buffer.alloc(0);
      this.close(code, error.message);
      // Failing the connection (RFC 6455 §7.1.7): no more frames from either side.
      this.state = "closing";
      this.#closeReceived = true;
      this.#socket?.end();
    }
  }

  #onFrame({ fin, opcode, masked, payload }) {
    if (masked !== (this.#role === "server")) throw new WsProtocolError(this.#role === "client" ? "the server masked a frame" : "the client sent an unmasked frame");
    if (opcode === OPCODES.ping) {
      if (this.state === "open") this.#write(OPCODES.pong, payload);
      this.emit("ping", payload);
      return;
    }
    if (opcode === OPCODES.pong) {
      this.emit("pong", payload);
      return;
    }
    if (opcode === OPCODES.close) {
      this.#onClose(payload);
      return;
    }
    // After our own close, data still arrives until the peer's close (RFC 6455 §5.5.1).
    if (this.state === "closed" || this.#closeReceived) return;
    if (opcode === OPCODES.continuation) {
      if (this.#fragments === null) throw new WsProtocolError("a continuation frame without a message");
      this.#fragments.size += payload.length;
      if (this.#fragments.size > this.#maxMessageBytes) throw new WsProtocolError("message over the size cap", CLOSE_CODES.tooBig);
      this.#fragments.parts.push(payload);
      if (fin) {
        const { opcode: first, parts } = this.#fragments;
        this.#fragments = null;
        this.#deliver(first, Buffer.concat(parts));
      }
      return;
    }
    if (this.#fragments !== null) throw new WsProtocolError("a new message before the last one finished");
    if (!fin) {
      this.#fragments = { opcode, parts: [payload], size: payload.length };
      return;
    }
    this.#deliver(opcode, payload);
  }

  #deliver(opcode, data) {
    if (opcode !== OPCODES.text) return; // binary: nothing here speaks it
    let text;
    try {
      text = utf8.decode(data);
    } catch {
      throw new WsProtocolError("a text message that isn't UTF-8", CLOSE_CODES.invalidData);
    }
    this.emit("message", text);
  }

  #onClose(payload) {
    let code = CLOSE_CODES.noStatus;
    let reason = "";
    if (payload.length === 1) throw new WsProtocolError("a one-byte close payload");
    if (payload.length >= 2) {
      code = payload.readUInt16BE(0);
      if (!validCloseCode(code)) throw new WsProtocolError(`close code ${code} isn't allowed on the wire`);
      try {
        reason = utf8.decode(payload.subarray(2));
      } catch {
        throw new WsProtocolError("a close reason that isn't UTF-8", CLOSE_CODES.invalidData);
      }
    }
    this.#closeReceived = true;
    this.#closeInfo ??= { code, reason };
    if (!this.#closeSent) {
      this.#closeSent = true;
      this.state = "closing";
      this.#write(OPCODES.close, closePayload(code === CLOSE_CODES.noStatus ? undefined : code, ""));
    }
    // The server ends the TCP connection first (RFC 6455 §7.1.1); a client waits a moment for it.
    if (this.#role === "server") this.#socket.end();
    clearTimeout(this.#graceTimer);
    this.#graceTimer = setTimeout(() => this.#socket?.destroy(), this.#role === "server" ? CLOSE_GRACE_MS : 1000);
    this.#graceTimer.unref?.();
  }

  #finish() {
    clearTimeout(this.#graceTimer);
    const info = this.#closeInfo ?? { code: CLOSE_CODES.abnormal, reason: "" };
    this.#fail(info.code, info.reason);
  }
}

/**
 * Opens a client WebSocket to a target the egress checked: `{ url (its protocol says TLS or
 * not), host, port, address, family }` (egress.mjs `resolveSlackTarget`). `path`: path + query.
 * Returns the WsConnection at once; it emits `open` after a valid 101, or `error` + `close` 1006.
 */
export function connectWebSocket(target, { path = "/", headers = {}, timeoutMs = 10_000, maxMessageBytes = MAX_MESSAGE_BYTES } = {}) {
  const ws = new WsConnection({ role: "client", maxMessageBytes });
  const secure = target.url.protocol === "https:" || target.url.protocol === "wss:";
  const client = secure ? https : http;
  const key = crypto.randomBytes(16).toString("base64");
  const literal = net.isIP(target.host) !== 0;
  const defaultPort = secure ? 443 : 80;
  let settled = false;
  const request = client.request({
    method: "GET",
    host: target.host,
    port: target.port,
    path,
    headers: {
      ...headers,
      host: target.port === defaultPort ? target.host : `${target.host}:${target.port}`,
      connection: "Upgrade",
      upgrade: "websocket",
      "sec-websocket-version": "13",
      "sec-websocket-key": key,
    },
    // DNS pinning: only the checked address, never a second lookup.
    lookup: (_host, options, callback) => (options?.all ? callback(null, [{ address: target.address, family: target.family }]) : callback(null, target.address, target.family)),
    ...(literal ? {} : { servername: target.host }),
    // Explicit, so no environment (NODE_TLS_REJECT_UNAUTHORIZED) or default can turn it off.
    ...(secure ? { rejectUnauthorized: true } : {}),
    agent: false,
  });
  const failOnce = (error) => {
    if (settled) return;
    settled = true;
    clearTimeout(deadline);
    ws.fail(error);
  };
  const deadline = setTimeout(() => {
    failOnce(Object.assign(new Error(`no WebSocket handshake within ${Math.round(timeoutMs / 1000)} s`), { code: "timeout" }));
    request.destroy();
  }, timeoutMs);
  deadline.unref?.();
  request.on("upgrade", (response, socket, head) => {
    if (settled) return socket.destroy();
    const accept = response.headers["sec-websocket-accept"];
    if (response.statusCode !== 101 || String(response.headers.upgrade ?? "").toLowerCase() !== "websocket" || accept !== acceptKey(key)) {
      socket.destroy();
      return failOnce(Object.assign(new Error("the server's WebSocket handshake didn't check out"), { code: "bad_handshake" }));
    }
    settled = true;
    clearTimeout(deadline);
    ws.attach(socket, head);
  });
  request.on("response", (response) => {
    response.resume();
    failOnce(Object.assign(new Error(`the server answered ${response.statusCode} instead of a WebSocket`), { code: "bad_status", status: response.statusCode }));
  });
  request.on("error", (error) => failOnce(Object.assign(new Error(`could not reach the WebSocket server (${error?.code ?? error?.message ?? "error"})`), { code: "network" })));
  request.end();
  return ws;
}

/**
 * The server side of a handshake (an http server's `upgrade` event): checks the request, answers
 * 101 and returns the attached WsConnection, or answers 400 and returns null.
 */
export function acceptWebSocket(request, socket, head = Buffer.alloc(0), { maxMessageBytes = MAX_MESSAGE_BYTES } = {}) {
  const key = request.headers["sec-websocket-key"];
  const ok = request.method === "GET" && String(request.headers.upgrade ?? "").toLowerCase() === "websocket" && request.headers["sec-websocket-version"] === "13" && typeof key === "string" && Buffer.from(key, "base64").length === 16;
  if (!ok) {
    socket.end("HTTP/1.1 400 Bad Request\r\nconnection: close\r\ncontent-length: 0\r\n\r\n");
    return null;
  }
  socket.write(["HTTP/1.1 101 Switching Protocols", "upgrade: websocket", "connection: Upgrade", `sec-websocket-accept: ${acceptKey(key)}`, "", ""].join("\r\n"));
  return new WsConnection({ role: "server", maxMessageBytes }).attach(socket, head);
}
