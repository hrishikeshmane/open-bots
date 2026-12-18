// browser.mjs's goto against a stand-in Chrome that speaks just enough of the DevTools protocol: a
// same-document navigation (only the #hash changes) answers without a loaderId and fires no load
// event, so goto must not wait for one; a navigation to another document still waits for its load.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";

const BROWSER = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "qa", "browser.mjs");

// The stand-in: a WebSocket server (text frames only) on a free loopback port that prints Chrome's
// "DevTools listening" line. Page.navigate to a URL with a # answers { frameId } alone; any other
// answers { frameId, loaderId } and fires Page.loadEventFired LOAD_MS later.
const STAND_IN = String.raw`
const crypto = require("node:crypto");
const net = require("node:net");
const LOAD_MS = Number(process.env.STAND_IN_LOAD_MS);
const server = net.createServer((socket) => {
  let buffer = Buffer.alloc(0);
  let open = false;
  const send = (value) => {
    const body = Buffer.from(JSON.stringify(value));
    const head = body.length < 126 ? Buffer.from([0x81, body.length]) : Buffer.from([0x81, 126, body.length >> 8, body.length & 255]);
    socket.write(Buffer.concat([head, body]));
  };
  const answer = (message) => {
    const reply = (result) => send({ id: message.id, result, ...(message.sessionId ? { sessionId: message.sessionId } : {}) });
    if (message.method === "Target.createTarget") return reply({ targetId: "t1" });
    if (message.method === "Target.attachToTarget") return reply({ sessionId: "s1" });
    if (message.method === "Page.navigate") {
      if (message.params.url.includes("#")) return reply({ frameId: "f1" });
      reply({ frameId: "f1", loaderId: "l" + message.id });
      setTimeout(() => send({ method: "Page.loadEventFired", params: { timestamp: 1 }, sessionId: message.sessionId }), LOAD_MS);
      return;
    }
    if (message.method === "Runtime.evaluate") return reply({ result: { type: "string", value: "noop" } });
    reply({});
  };
  socket.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    if (!open) {
      const end = buffer.indexOf("\r\n\r\n");
      if (end < 0) return;
      const key = /Sec-WebSocket-Key: (\S+)/i.exec(buffer.subarray(0, end).toString())[1];
      const accept = crypto.createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
      socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n");
      buffer = buffer.subarray(end + 4);
      open = true;
    }
    while (buffer.length >= 2) {
      let length = buffer[1] & 127;
      let at = 2;
      if (length === 126) {
        if (buffer.length < 4) return;
        length = buffer.readUInt16BE(2);
        at = 4;
      }
      if (buffer.length < at + 4 + length) return;
      const opcode = buffer[0] & 15;
      const mask = buffer.subarray(at, at + 4);
      const body = Buffer.from(buffer.subarray(at + 4, at + 4 + length).map((byte, index) => byte ^ mask[index % 4]));
      buffer = buffer.subarray(at + 4 + length);
      if (opcode === 8) return socket.end();
      if (opcode === 1) answer(JSON.parse(body.toString()));
    }
  });
  socket.on("error", () => {});
});
server.listen(0, "127.0.0.1", () => process.stderr.write("DevTools listening on ws://127.0.0.1:" + server.address().port + "/devtools/browser/x\n"));
`;

describe("browser.mjs goto", { skip: process.platform === "win32" }, () => {
  let dir;
  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "browser-goto-test-"));
    fs.writeFileSync(path.join(dir, "stand-in.cjs"), STAND_IN);
    fs.writeFileSync(path.join(dir, "chrome"), `#!/bin/sh\nexec "${process.execPath}" "${path.join(dir, "stand-in.cjs")}"\n`, { mode: 0o755 });
  });
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  /** Runs `steps` with a 6 s --timeout; resolves the report and how long the run took. */
  function run(name, steps, loadMs) {
    const file = path.join(dir, `${name}.json`);
    fs.writeFileSync(file, JSON.stringify(steps));
    const started = Date.now();
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [BROWSER, "--steps", file, "--timeout", "6000"], { env: { ...process.env, OPEN_BOTS_CHROME: path.join(dir, "chrome"), STAND_IN_LOAD_MS: String(loadMs) }, stdio: ["ignore", "pipe", "ignore"] });
      let stdout = "";
      child.stdout.on("data", (chunk) => (stdout += chunk));
      const timer = setTimeout(() => (child.kill("SIGKILL"), reject(new Error("browser.mjs did not finish within 30 s"))), 30_000);
      child.on("close", () => {
        clearTimeout(timer);
        resolve({ report: JSON.parse(stdout), ms: Date.now() - started });
      });
    });
  }

  it("does not wait for a load event after a same-document (#hash) navigation", async () => {
    const { report, ms } = await run("hash", [{ goto: "http://127.0.0.1:9/page" }, { goto: "http://127.0.0.1:9/page#one" }, { goto: "http://127.0.0.1:9/page#two" }, { eval: "'noop'" }], 300);
    assert.equal(report.error, undefined, report.error);
    assert.deepEqual(report.evals, ["noop"]);
    // Two hash steps that each waited the whole 6 s timeout would take over 12 s.
    assert.ok(ms < 6_000, `two #hash steps took ${ms} ms: goto waited for a load event that never comes`);
  });

  it("still waits for the load event of a navigation to another document", async () => {
    const { report, ms } = await run("load", [{ goto: "http://127.0.0.1:9/one" }, { goto: "http://127.0.0.1:9/two" }, { eval: "'noop'" }], 1_500);
    assert.equal(report.error, undefined, report.error);
    assert.ok(ms >= 3_000, `two document loads of 1.5 s each took ${ms} ms: goto did not wait for them`);
  });
});
