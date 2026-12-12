// The `computer` MCP server (src/computer/mcp.mjs) against a fake browser host: a tiny Unix
// socket server that answers per CONTRACT "The socket protocol". The server runs as Claude and
// Codex start it (a child process on stdio), so argv, cwd and env are the real ones.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { COMPUTER_MCP_FILE } from "../src/computer/enable.mjs";
import { OFF_TEXT, resolveSocket, toolResult } from "../src/computer/mcp.mjs";
import { ACT, ALL_TOOLS, CONFIRM, NOT_OFFERED, READ } from "../src/computer/tools.mjs";
import { scratchDir } from "./scratch.mjs";

/**
 * A scratch state dir short enough for `<state>/computer/<bot>/host.sock`: macOS's temp dir
 * (/private/var/folders/…/T/) leaves too little of a Unix socket's 104 bytes, so it goes under /tmp there.
 */
const socketScratch = (prefix) => scratchDir(process.platform === "darwin" ? path.join("/tmp", prefix) : prefix);

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]).toString("base64");

/** A fake host on `<state>/computer/<bot>/host.sock`: `answer(request)` → the result or error. */
async function fakeHost(state, botId, answer, { expect = botId } = {}) {
  const dir = path.join(state, "computer", botId);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const sock = path.join(dir, "host.sock");
  const seen = [];
  const server = net.createServer((conn) => {
    let buffer = "";
    conn.setEncoding("utf8");
    conn.on("data", (chunk) => {
      buffer += chunk;
      let newline;
      while ((newline = buffer.indexOf("\n")) !== -1) {
        const request = JSON.parse(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        seen.push(request);
        if (request.hello) {
          const ok = request.hello.botId === expect;
          conn.write(`${JSON.stringify(ok ? { id: 0, ok: true } : { id: 0, ok: false, error: { code: "refused", message: "wrong Bot" } })}\n`);
          continue;
        }
        Promise.resolve(answer(request)).then((reply) => conn.write(`${JSON.stringify({ id: request.id, ...reply })}\n`));
      }
    });
  });
  // A path too long for a Unix socket (104 bytes on macOS) fails here, not as a hang.
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(sock, resolve);
  });
  return { sock, seen, close: () => new Promise((resolve) => server.close(resolve)) };
}

/** The MCP server as a child on stdio; `request(method, params)` resolves to the JSON-RPC answer. */
function startMcp(args, { cwd, env = {} } = {}) {
  const child = spawn(process.execPath, [COMPUTER_MCP_FILE, ...args], { cwd, env: { PATH: process.env.PATH, ...env }, stdio: ["pipe", "pipe", "pipe"] });
  const waiting = new Map();
  let buffer = "";
  let nextId = 1;
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr += chunk));
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf("\n")) !== -1) {
      const message = JSON.parse(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
    }
  });
  const exited = new Promise((resolve) => child.on("exit", resolve));
  return {
    request(method, params) {
      const id = nextId++;
      return new Promise((resolve) => {
        waiting.set(id, resolve);
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) })}\n`);
      });
    },
    get stderr() {
      return stderr;
    },
    async close() {
      child.stdin.end();
      await exited;
    },
  };
}

const call = (mcp, name, args = {}, meta) => mcp.request("tools/call", { name, arguments: args, ...(meta ? { _meta: meta } : {}) });

describe("the computer MCP server", () => {
  let state;
  let host;
  let mcp;
  before(async () => {
    state = fs.realpathSync(socketScratch("openbots-computer-mcp-"));
    host = await fakeHost(state, "shop-bot", (request) => {
      switch (request.tool) {
        case "preview_navigate":
          return { ok: true, result: { text: `Opened ${request.args.url}.` } };
        case "preview_click":
          return {
            ok: true,
            result: {
              needs_approval: { token: "cu_AAAAAAAAAAAAAAAAAAAAAA", summary: "Submit an order on shop.example", site: "shop.example", method: "POST", url: "https://shop.example/cart" },
              text: 'This needs the owner\'s OK. Call preview_confirm with token "cu_AAAAAAAAAAAAAAAAAAAAAA" and summary "Submit an order on shop.example", exactly as given.',
            },
          };
        case "preview_snapshot":
          return request.args.includeImage
            ? { ok: true, result: { text: "- button \"Buy\" [ref=e3]", image: { mimeType: "image/jpeg", data: JPEG }, shot: `${request.ctx.callId}.jpg` } }
            : { ok: true, result: { text: "- button \"Buy\" [ref=e3]" } };
        case "preview_type":
          return { ok: false, error: { code: "owner_has_control", message: "The owner is using the computer. Wait, then try again." } };
        default:
          return { ok: true, result: { text: `${request.tool} done` } };
      }
    });
    mcp = startMcp(["--socket", host.sock], { env: { CLAUDE_CODE_SESSION_ID: "sess-claude-1" } });
  });
  after(async () => {
    await mcp?.close();
    await host?.close();
  });

  it("initializes with instructions and lists exactly T3's names, minus the ones never offered", async () => {
    const init = await mcp.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2" } });
    assert.equal(init.result.protocolVersion, "2025-06-18");
    assert.match(init.result.instructions, /connector/);
    assert.match(init.result.instructions, /snapshot/);
    assert.match(init.result.instructions, /Take over/);
    const list = await mcp.request("tools/list");
    const names = list.result.tools.map((tool) => tool.name);
    assert.deepEqual([...names].sort(), [...ALL_TOOLS].sort());
    assert.deepEqual([...READ].sort(), ["preview_hover", "preview_scroll", "preview_snapshot", "preview_status", "preview_wait_for"]);
    assert.deepEqual([...ACT].sort(), ["preview_click", "preview_navigate", "preview_press", "preview_select", "preview_type"]);
    assert.deepEqual(CONFIRM, ["preview_confirm"]);
    for (const name of NOT_OFFERED) assert.ok(!names.includes(name), name);
    for (const tool of list.result.tools) {
      const props = Object.keys(tool.inputSchema.properties ?? {});
      for (const cut of ["tabId", "sessionId", "profileId", "target", "save"]) assert.ok(!props.includes(cut), `${tool.name} ${cut}`);
      assert.equal(tool.inputSchema.type, "object");
    }
    const confirm = list.result.tools.find((tool) => tool.name === "preview_confirm");
    assert.deepEqual(confirm.inputSchema.required, ["token", "summary"]);
    assert.match(confirm.description, /verbatim/);
  });

  it("forwards a call with a hello, the id echoed and the ctx (Claude's tool use id and session)", async () => {
    const answer = await call(mcp, "preview_navigate", { url: "https://shop.example" }, { "claudecode/toolUseId": "toolu_01ABC", progressToken: 3 });
    assert.deepEqual(answer.result, { content: [{ type: "text", text: "Opened https://shop.example." }] });
    const hello = host.seen.find((request) => request.hello);
    assert.equal(hello.id, 0);
    assert.equal(hello.hello.botId, "shop-bot");
    assert.ok(Number.isInteger(hello.hello.pid));
    const forwarded = host.seen.find((request) => request.tool === "preview_navigate");
    assert.deepEqual(forwarded.args, { url: "https://shop.example" });
    assert.deepEqual(forwarded.ctx, { threadId: null, sessionId: "sess-claude-1", callId: "toolu_01ABC" });
    assert.equal(host.seen.filter((request) => request.hello).length, 1, "one hello per connection");
  });

  it("says needs_approval as text for the Bot to pass on to preview_confirm, not as an error", async () => {
    const answer = await call(mcp, "preview_click", { locator: "aria-ref=e3" });
    assert.equal(answer.result.isError, undefined);
    assert.equal(answer.result.content.length, 1);
    assert.match(answer.result.content[0].text, /preview_confirm/);
    assert.match(answer.result.content[0].text, /cu_AAAAAAAAAAAAAAAAAAAAAA/);
    assert.equal(answer.result.structuredContent, undefined);
  });

  it("passes an image through as an MCP image block, names the shot last, never structuredContent", async () => {
    const answer = await call(mcp, "preview_snapshot", { includeImage: true }, { "claudecode/toolUseId": "toolu_02SHOT" });
    assert.equal(answer.result.structuredContent, undefined);
    assert.deepEqual(answer.result.content[1], { type: "image", data: JPEG, mimeType: "image/jpeg" });
    assert.equal(answer.result.content[0].text.split("\n").at(-1), "Screenshot: toolu_02SHOT.jpg");
    const plain = await call(mcp, "preview_snapshot", {});
    assert.equal(plain.result.content.length, 1);
  });

  it("answers the host's refusals as errors in its own words", async () => {
    const answer = await call(mcp, "preview_type", { text: "hi" });
    assert.equal(answer.result.isError, true);
    assert.equal(answer.result.content[0].text, "The owner is using the computer. Wait, then try again.");
  });

  it("refuses a tool it does not offer", async () => {
    const answer = await call(mcp, "preview_evaluate", { expression: "1" });
    assert.equal(answer.error.code, -32602);
    assert.ok(!host.seen.some((request) => request.tool === "preview_evaluate"));
  });
});

describe("the computer MCP server with no socket", () => {
  it("answers every tool with 'The computer is off for this Bot.'", async () => {
    const state = fs.realpathSync(socketScratch("openbots-computer-off-"));
    const mcp = startMcp(["--socket", path.join(state, "computer", "quiet-bot", "host.sock")]);
    try {
      await mcp.request("initialize", { protocolVersion: "2025-11-25" });
      assert.equal((await mcp.request("tools/list")).result.tools.length, ALL_TOOLS.length);
      for (const name of ["preview_status", "preview_navigate", "preview_confirm"]) {
        const answer = await call(mcp, name, {});
        assert.deepEqual(answer.result, { content: [{ type: "text", text: OFF_TEXT }], isError: true }, name);
      }
    } finally {
      await mcp.close();
    }
  });

  it("is off, too, when the host refuses the hello (a socket that is not this Bot's)", async () => {
    const state = fs.realpathSync(socketScratch("openbots-computer-hello-"));
    // A socket in "mine"'s dir whose host serves another Bot.
    const host = await fakeHost(state, "mine", () => ({ ok: true, result: { text: "never" } }), { expect: "other-bot" });
    const dir = path.dirname(host.sock);
    const mcp = startMcp(["--socket", path.join(dir, "host.sock")]);
    try {
      const answer = await call(mcp, "preview_status");
      assert.equal(answer.result.isError, true);
      assert.ok(!host.seen.some((request) => request.tool));
    } finally {
      await mcp.close();
      await host.close();
    }
  });
});

describe("the computer MCP server under Codex (one config for the instance)", () => {
  it("finds its Bot from its cwd and the Codex ids from _meta", async () => {
    const state = fs.realpathSync(socketScratch("openbots-computer-codex-"));
    const projects = path.join(state, "projects");
    fs.mkdirSync(path.join(projects, "codex-bot"), { recursive: true });
    fs.mkdirSync(path.join(projects, "off-bot"), { recursive: true });
    const host = await fakeHost(state, "codex-bot", (request) => ({ ok: true, result: { text: `${request.tool} ok` } }));
    const args = ["--bots-root", projects, "--state", state];
    const on = startMcp(args, { cwd: path.join(projects, "codex-bot"), env: { HOME: state, PWD: path.join(projects, "codex-bot") } });
    const off = startMcp(args, { cwd: path.join(projects, "off-bot") });
    const outside = startMcp(args, { cwd: state });
    try {
      const meta = { callId: "call_9", "x-codex-turn-metadata": { session_id: "019a-sess", thread_id: "019a-thread", turn_id: "t1" } };
      const answer = await call(on, "preview_status", {}, meta);
      assert.deepEqual(answer.result, { content: [{ type: "text", text: "preview_status ok" }] });
      assert.deepEqual(host.seen.find((request) => request.tool).ctx, { threadId: "019a-thread", sessionId: "019a-sess", callId: "call_9" });
      assert.equal((await call(off, "preview_status")).result.content[0].text, OFF_TEXT);
      assert.equal((await call(outside, "preview_status")).result.content[0].text, OFF_TEXT);
    } finally {
      await Promise.all([on.close(), off.close(), outside.close()]);
      await host.close();
    }
  });

  it("resolves only a folder directly in the bots root", () => {
    const state = fs.realpathSync(socketScratch("openbots-computer-resolve-"));
    const projects = path.join(state, "projects");
    fs.mkdirSync(path.join(projects, "a-bot", "notes"), { recursive: true });
    const argv = ["--bots-root", projects, "--state", state];
    assert.deepEqual(resolveSocket({ argv, env: {}, cwd: path.join(projects, "a-bot") }), { socket: path.join(state, "computer", "a-bot", "host.sock"), botId: "a-bot" });
    assert.equal(resolveSocket({ argv, env: {}, cwd: path.join(projects, "a-bot", "notes") }).socket, null);
    assert.equal(resolveSocket({ argv: [], env: {}, cwd: projects }).socket, null);
    assert.equal(resolveSocket({ argv: [], env: { OPEN_BOTS_COMPUTER_SOCKET: path.join(state, "computer", "b-bot", "host.sock") } }).botId, "b-bot");
  });
});

describe("toolResult", () => {
  it("builds the needs_approval sentence when the host sends none, and drops an odd shot name or image type", () => {
    const built = toolResult({ ok: true, result: { needs_approval: { token: "cu_x", summary: "Pay 3 EUR on shop.example" } } });
    assert.match(built.content[0].text, /token "cu_x" and summary "Pay 3 EUR on shop.example"/);
    const odd = toolResult({ ok: true, result: { text: "t", shot: "../../x.jpg", image: { mimeType: "text/html", data: "PGI+" } } });
    assert.deepEqual(odd, { content: [{ type: "text", text: "t" }] });
    assert.equal(toolResult({ timeout: true }).isError, true);
  });
});
