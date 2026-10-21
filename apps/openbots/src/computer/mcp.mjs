#!/usr/bin/env node
// The `computer` MCP server: the Bot side of computer use (docs/hld/computer-use.md "What the Bot
// gets"). A stdio server (newline-delimited JSON-RPC, hand-rolled like connectors-mcp's
// McpStdioServer: initialize, ping, tools/list, tools/call) that forwards every call to the
// launcher's browser host over the Bot's own Unix socket, `<state>/computer/<bot>/host.sock`
// (CONTRACT "The socket protocol"). It never imports Playwright, never opens Chromium, the
// profile or the network: the socket is the only thing it reaches.
//
// Which socket:
//   --socket <path>                    Claude: the Bot folder's `.mcp.json` entry names it.
//   --bots-root <dir> --state <root>   Codex: config.toml is one per instance, so the server finds
//                                      its Bot from its cwd. Codex 0.163 starts one server per
//                                      thread with cwd = the thread's cwd (the Bot folder) and an
//                                      env of HOME, PATH, PWD only (measured offline, b/codex-cwd.mjs).
//   OPEN_BOTS_COMPUTER_SOCKET          the same as --socket.
// No socket there (the Bot's Computer is off, or the launcher is not running): every tool answers
// "The computer is off for this Bot." as an error.
//
// The ctx each request carries: callId from `_meta["claudecode/toolUseId"]` (Claude) or
// `_meta.callId` (Codex); sessionId from CLAUDE_CODE_SESSION_ID (Claude puts it in a stdio
// server's env) or Codex's `_meta["x-codex-turn-metadata"].session_id`; threadId from Codex's
// `thread_id` there (Claude gives none; T3's own thread id reaches neither). Results: a text block,
// an image block when the host sends one, never `structuredContent` (Codex drops images then).
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { ALL_TOOLS, COMPUTER_INSTRUCTIONS, COMPUTER_SERVER, COMPUTER_TOOLS } from "./tools.mjs";

export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
export const SERVER_INFO = Object.freeze({ name: "open-bots-computer", version: "0.1.0" });
export const OFF_TEXT = "The computer is off for this Bot.";
/** The longest a call waits for the host (preview_wait_for takes up to 60 s; a confirm waits on nothing). */
export const CALL_TIMEOUT_MS = 120_000;
const BOT_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const CTX_ID = /^[A-Za-z0-9_.:-]{1,200}$/;
const MAX_LINE = 32 * 1024 * 1024;

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const ctxId = (value) => (typeof value === "string" && CTX_ID.test(value) ? value : null);

/** `--name value` from argv (the last one wins), or undefined. */
function arg(argv, name) {
  let value;
  for (let index = 0; index < argv.length - 1; index += 1) if (argv[index] === `--${name}`) value = argv[index + 1];
  return value;
}

const real = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
};

/**
 * `{ socket, botId }` for this process, or `{ socket: null, botId: null, why }`. Claude: `--socket`
 * (the Bot id is its folder's name, `<state>/computer/<bot>/host.sock`). Codex: the cwd must be a
 * folder directly in `--bots-root`, and its name a Bot id.
 */
export function resolveSocket({ argv = process.argv.slice(2), env = process.env, cwd = process.cwd() } = {}) {
  const explicit = arg(argv, "socket") ?? (typeof env.OPEN_BOTS_COMPUTER_SOCKET === "string" && env.OPEN_BOTS_COMPUTER_SOCKET !== "" ? env.OPEN_BOTS_COMPUTER_SOCKET : undefined);
  if (explicit !== undefined) {
    const socket = path.resolve(explicit);
    const botId = path.basename(path.dirname(socket));
    return BOT_ID.test(botId) ? { socket, botId } : { socket: null, botId: null, why: "the socket path names no Bot" };
  }
  const botsRoot = arg(argv, "bots-root");
  const state = arg(argv, "state");
  if (botsRoot === undefined || state === undefined) return { socket: null, botId: null, why: "no --socket and no --bots-root/--state" };
  const here = real(cwd);
  const root = real(botsRoot);
  if (here === null || root === null || path.dirname(here) !== root) return { socket: null, botId: null, why: "not started in a Bot folder" };
  const botId = path.basename(here);
  if (!BOT_ID.test(botId)) return { socket: null, botId: null, why: "the folder name is no Bot id" };
  return { socket: path.join(path.resolve(state), "computer", botId, "host.sock"), botId };
}

/**
 * The host connection: one socket, a hello first, many requests in flight by id. Reconnects on
 * the next call after a close. `call()` resolves to the host's response line (an object) or
 * `{ off: true }` when there is nothing to connect to.
 */
export function hostClient({ socket, botId, timeoutMs = CALL_TIMEOUT_MS, log = () => {} }) {
  let conn = null;
  let nextId = 1;
  const pending = new Map();

  const fail = (error) => {
    for (const [, waiter] of pending) waiter.resolve(error);
    pending.clear();
  };

  function open() {
    if (conn !== null) return conn;
    if (socket === null) return null;
    try {
      if (!fs.lstatSync(socket).isSocket()) return null;
    } catch {
      return null;
    }
    const sock = net.createConnection(socket);
    let buffer = "";
    const ready = new Promise((resolve) => {
      sock.once("connect", () => resolve(true));
      sock.once("error", () => resolve(false));
    });
    sock.setEncoding("utf8");
    sock.on("data", (chunk) => {
      buffer += chunk;
      if (buffer.length > MAX_LINE) {
        log("host line too long; closing");
        sock.destroy();
        return;
      }
      let newline;
      while ((newline = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (line.trim() === "") continue;
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          log("host sent a line that is not JSON");
          continue;
        }
        const waiter = isRecord(message) ? pending.get(message.id) : undefined;
        if (waiter === undefined) continue;
        pending.delete(message.id);
        waiter.resolve(message);
      }
    });
    const closed = () => {
      if (conn?.sock === sock) conn = null;
      fail({ off: true });
    };
    sock.on("error", (error) => log(`host socket: ${error.code ?? error.message}`));
    sock.on("close", closed);
    const hello = ready.then(async (ok) => {
      if (!ok) return { ok: false, off: true };
      const answer = await send(sock, { id: 0, hello: { botId, pid: process.pid } }, 0);
      return answer?.ok === true ? { ok: true } : { ok: false, off: answer?.off === true, error: answer?.error };
    });
    conn = { sock, hello };
    return conn;
  }

  function send(sock, message, id) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve({ timeout: true });
      }, timeoutMs);
      pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
      });
      sock.write(`${JSON.stringify(message)}\n`);
    });
  }

  return {
    async call(tool, args, ctx) {
      const current = open();
      if (current === null) return { off: true };
      const hello = await current.hello;
      if (!hello.ok) {
        current.sock.destroy();
        return hello.off ? { off: true } : { ok: false, error: isRecord(hello.error) ? hello.error : { code: "refused", message: "The computer refused this Bot." } };
      }
      const id = nextId++;
      return send(current.sock, { id, tool, args, ctx }, id);
    },
    close() {
      conn?.sock.destroy();
      conn = null;
    },
  };
}

const textResult = (text, isError = false) => ({ content: [{ type: "text", text }], ...(isError ? { isError: true } : {}) });

/** What the model gets for a host answer (CONTRACT): text, the image when sent, a shot's name last. */
export function toolResult(answer) {
  if (answer?.off === true) return textResult(OFF_TEXT, true);
  if (answer?.timeout === true) return textResult("The computer did not answer in time. Try again, or call preview_status.", true);
  if (!isRecord(answer)) return textResult("The computer sent no answer.", true);
  if (answer.ok !== true) {
    const message = isRecord(answer.error) && typeof answer.error.message === "string" && answer.error.message !== "" ? answer.error.message : "The computer refused this step.";
    return textResult(message, true);
  }
  const result = isRecord(answer.result) ? answer.result : {};
  const approval = isRecord(result.needs_approval) ? result.needs_approval : null;
  let text = typeof result.text === "string" ? result.text : "";
  if (approval !== null && text === "") {
    text = `This step needs the owner's OK: ${approval.summary}. Call preview_confirm with token "${approval.token}" and summary "${approval.summary}", exactly as written.`;
  }
  if (typeof result.shot === "string" && /^[A-Za-z0-9_-]{1,80}\.jpg$/.test(result.shot)) text = `${text}${text === "" ? "" : "\n"}Screenshot: ${result.shot}`;
  const content = [{ type: "text", text: text === "" ? "Done." : text }];
  const image = isRecord(result.image) ? result.image : null;
  if (image !== null && typeof image.data === "string" && /^image\/(jpeg|png)$/.test(String(image.mimeType))) content.push({ type: "image", data: image.data, mimeType: image.mimeType });
  return { content };
}

/** The ctx of one tools/call (CONTRACT): ids from Claude's or Codex's `_meta`, Claude's session from env. */
export function callContext(params, env = process.env) {
  const meta = isRecord(params?._meta) ? params._meta : {};
  const codex = isRecord(meta["x-codex-turn-metadata"]) ? meta["x-codex-turn-metadata"] : {};
  return {
    threadId: ctxId(codex.thread_id),
    sessionId: ctxId(env.CLAUDE_CODE_SESSION_ID) ?? ctxId(codex.session_id),
    callId: ctxId(meta["claudecode/toolUseId"]) ?? ctxId(meta.callId),
  };
}

/**
 * The stdio server. `input`/`output`: the MCP transport; `client`: hostClient(); `log` goes to
 * stderr and never carries tool inputs or results.
 */
export function serveMcp({ input, output, client, env = process.env, log = () => {} }) {
  let buffer = "";
  const send = (message) => output.write(`${JSON.stringify(message)}\n`);
  const tools = COMPUTER_TOOLS.map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations: { title, ...annotations } }));

  async function handle(method, params) {
    switch (method) {
      case "initialize": {
        const requested = isRecord(params) && typeof params.protocolVersion === "string" ? params.protocolVersion : undefined;
        return {
          protocolVersion: requested !== undefined && SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : SUPPORTED_PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: COMPUTER_INSTRUCTIONS,
        };
      }
      case "ping":
        return {};
      case "tools/list":
        return { tools };
      case "tools/call": {
        const name = isRecord(params) ? params.name : undefined;
        if (typeof name !== "string" || !ALL_TOOLS.includes(name)) throw Object.assign(new Error(`Unknown tool: ${String(name).slice(0, 64)}`), { code: -32602 });
        const args = isRecord(params.arguments) ? params.arguments : {};
        return toolResult(await client.call(name, args, callContext(params, env)));
      }
      default:
        throw Object.assign(new Error(`Method not found: ${String(method).slice(0, 64)}`), { code: -32601 });
    }
  }

  async function dispatch(message) {
    if (!isRecord(message) || message.jsonrpc !== "2.0") {
      send({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } });
      return;
    }
    if (typeof message.method !== "string") return; // a response, or nothing we sent for
    if (message.id === undefined || message.id === null) return; // notifications
    try {
      send({ jsonrpc: "2.0", id: message.id, result: await handle(message.method, message.params) });
    } catch (error) {
      send({ jsonrpc: "2.0", id: message.id, error: { code: typeof error.code === "number" ? error.code : -32603, message: error.message ?? "Internal error" } });
    }
  }

  input.setEncoding("utf8");
  input.on("data", (chunk) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newline).replace(/\r$/, "");
      buffer = buffer.slice(newline + 1);
      if (line.trim() === "") continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
        continue;
      }
      if (Array.isArray(message)) {
        send({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batch requests are not supported" } });
        continue;
      }
      void dispatch(message);
    }
    if (buffer.length > MAX_LINE) {
      buffer = "";
      send({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Message too large" } });
    }
  });
  return new Promise((resolve) => input.on("end", resolve));
}

if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  const log = (message) => process.stderr.write(`[${COMPUTER_SERVER}] ${message}\n`);
  const where = resolveSocket();
  if (where.socket === null) log(`off: ${where.why}`);
  const client = hostClient({ socket: where.socket, botId: where.botId, log });
  await serveMcp({ input: process.stdin, output: process.stdout, client, log });
  client.close();
  process.exit(0);
}
