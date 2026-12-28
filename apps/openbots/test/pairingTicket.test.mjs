// Security finding P1-2: a pairing link rides in a browser opener's argv (`xdg-open <link>`),
// which any local user can read in /proc/<pid>/cmdline, so it never carries the master launcher
// token. The launcher puts a one-time, 60-second ticket there (control/tickets.mjs), which the
// web app swaps for the token over the control API: once, within its minute.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { openInBrowser } from "../src/browser.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { mintControlTicket, pairingControlParams } from "../src/control/launcher.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { createTickets, TICKET_TTL_MS } from "../src/control/tickets.mjs";
import { addAllowedOrigins, ensureControlToken, readControlToken } from "../src/control/token.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";

const WEB = "http://127.0.0.1:5174";

function request(port, { method = "GET", url, headers = {}, body } = {}) {
  const payload = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const length = payload === undefined ? {} : { "content-length": Buffer.byteLength(payload) };
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, ...length, ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.headers, json: raw.length > 0 && String(res.headers["content-type"]).includes("json") ? JSON.parse(raw) : null });
      });
    });
    req.on("error", reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

/** For a stand-in API of these tests: it isn't an install's launcher, so nothing can check that it is one (door.test.mjs does that). */
const createConnection = (options, callback) => {
  const socket = net.connect({ host: "127.0.0.1", port: options.port });
  socket.once("connect", () => callback(null, socket));
  return undefined;
};

const json = { "content-type": "application/json" };

describe("pairing tickets on the control API", () => {
  let root;
  let layout;
  let paths;
  let server;
  let port;
  let token;
  let clock = 1_000_000;

  before(async () => {
    root = fs.realpathSync(scratchDir("openbots-tickets-"));
    const state = path.join(root, "opne-bots-dev");
    fs.mkdirSync(state, { recursive: true });
    layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
    paths = controlPaths(layout, { home: root });
    ensureControlToken(paths.controlDir);
    addAllowedOrigins(paths.controlDir, [WEB]);
    token = readControlToken(paths.controlDir);
    server = await startControlServer({ port: 0, paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, tickets: createTickets({ now: () => clock }) });
    port = server.address().port;
  });
  after(() => server?.close());

  const mint = () => request(port, { method: "POST", url: "/v1/pairing/tickets", headers: { authorization: `Bearer ${token}`, ...json }, body: {} });
  const redeem = (ticket, headers = { origin: WEB }) => request(port, { method: "POST", url: "/v1/pairing/redeem", headers: { ...json, ...headers }, body: { ticket } });

  it("a ticket is swapped for the token once; a second use is refused as used", async () => {
    const minted = await mint();
    assert.equal(minted.status, 200);
    assert.match(minted.json.ticket, /^obt_[A-Za-z0-9_-]{43}$/);
    assert.ok(!minted.json.ticket.includes(token));
    assert.equal(Date.parse(minted.json.expiresAt), clock + TICKET_TTL_MS);
    const first = await redeem(minted.json.ticket);
    assert.equal(first.status, 200);
    // That browser's own token (browsers.mjs), never the master token.
    assert.match(first.json.controlToken, /^obb_brw_[0-9a-f]{16}\./);
    assert.ok(!first.json.controlToken.includes(token));
    assert.equal(first.json.browser.id, minted.json.browserId);
    assert.equal(first.headers["access-control-allow-origin"], WEB, "an allowed bot-web reads the answer");
    const second = await redeem(minted.json.ticket);
    assert.equal(second.status, 410);
    assert.equal(second.json.code, "ticket_used");
    assert.match(second.json.error, /already used/);
    assert.equal(second.json.controlToken, undefined);
  });

  it("a ticket older than a minute is refused as expired (fake clock)", async () => {
    const minted = await mint();
    clock += TICKET_TTL_MS - 1;
    const almost = await mint();
    clock += 1;
    const stale = await redeem(minted.json.ticket);
    assert.equal(stale.status, 410);
    assert.equal(stale.json.code, "ticket_expired");
    assert.match(stale.json.error, /expired/);
    assert.equal(stale.json.controlToken, undefined);
    assert.equal((await redeem(almost.json.ticket)).status, 200, "a younger ticket still works");
  });

  it("refuses an unknown ticket, a disallowed Origin, a remote-looking Host, and minting without the bearer", async () => {
    const unknown = await redeem(`obt_${"A".repeat(43)}`);
    assert.equal(unknown.status, 401);
    assert.equal(unknown.json.code, "bad_ticket");
    assert.equal((await redeem("not-a-ticket")).json.code, "bad_ticket");
    const minted = await mint();
    assert.equal((await redeem(minted.json.ticket, { origin: "http://evil.example" })).status, 403);
    assert.equal((await request(port, { method: "POST", url: "/v1/pairing/redeem", headers: { "content-type": "text/plain", origin: WEB }, body: JSON.stringify({ ticket: minted.json.ticket }) })).status, 415, "JSON only (a cross-origin call is preflighted)");
    assert.equal((await request(port, { method: "POST", url: "/v1/pairing/redeem", headers: { ...json, host: "evil.example" }, body: { ticket: minted.json.ticket } })).status, 421);
    assert.equal((await request(port, { method: "POST", url: "/v1/pairing/tickets", headers: json, body: {} })).status, 401);
    assert.equal((await request(port, { method: "GET", url: "/v1/pairing/redeem" })).status, 405);
    // The refused tries above did not spend it.
    assert.equal((await redeem(minted.json.ticket)).status, 200);
  });

  it("the link the launcher builds, and the browser opener's argv, carry the ticket, never the token", async () => {
    const control = await pairingControlParams(layout, { port, webPort: 5174, addOrigins: false });
    const link = `${WEB}/pair?host=${encodeURIComponent("http://127.0.0.1:4773")}${control.query}#token=CODE123456${control.fragment}`;
    const argv = [];
    const spawnImpl = (command, args) => {
      argv.push([command, ...args]);
      const child = new EventEmitter();
      child.unref = () => {};
      setImmediate(() => child.emit("spawn"));
      return child;
    };
    assert.equal(await openInBrowser(link, "xdg-open", { spawnImpl }), true);
    const cmdline = argv.flat().join("\0");
    assert.ok(!cmdline.includes(token), "the master token is in no argv");
    assert.doesNotMatch(cmdline, /controlToken/);
    const ticket = /[#&]controlTicket=([^&]+)/.exec(cmdline)?.[1];
    assert.ok(ticket, "the link carries a ticket");
    const swapped = await redeem(ticket);
    assert.match(swapped.json.controlToken, /^obb_/, "and it redeems against the same control API");
  });
});

describe("a pairing ticket from a launcher that answers late", () => {
  it("is waited for while this install's own launcher is busy, and only then; past the wait it says busy", async () => {
    const api = http.createServer((_request, response) => setTimeout(() => (response.setHeader("content-type", "application/json"), response.end(JSON.stringify({ ticket: "obt_late" }))), 1_500));
    await new Promise((resolve) => api.listen(0, "127.0.0.1", resolve));
    const { port } = api.address();
    try {
      const said = [];
      const [late, notOurs, tooLate] = await Promise.allSettled([
        mintControlTicket(port, "token", { createConnection, wait: { afterMs: 200, look: () => "busy", onWait: (state) => said.push(state) } }),
        mintControlTicket(port, "token", { createConnection, wait: { afterMs: 200, look: () => null } }),
        mintControlTicket(port, "token", { createConnection, wait: { afterMs: 200, waitMs: 400, look: () => "busy" } }),
      ]);
      assert.equal(late.value, "obt_late");
      assert.deepEqual(said, ["busy"]);
      assert.match(notOurs.reason.message, /did not answer for a pairing ticket/);
      assert.match(tooLate.reason.message, /running but busy/);
      assert.equal(tooLate.reason.word, "TIMEOUT");
    } finally {
      api.closeAllConnections();
      api.close();
    }
  });
});

describe("the ticket request survives a launcher API that stalls past its keep-alive limit", () => {
  it("is sent on a fresh connection, so a stalled API can't reset it (pair's \"fetch failed\", ECONNRESET)", { skip: process.platform === "win32" && "SIGSTOP" }, async () => {
    // Node's default limits: idle 5 s (+1 s grace); the client keeps a socket at most 5 - 2 s.
    const source = `const s = require("node:http").createServer((q, r) => { q.resume(); q.on("end", () => { r.setHeader("content-type", "application/json"); r.end(JSON.stringify({ ticket: "obt_fresh" })); }); }); s.listen(0, "127.0.0.1", () => console.log(s.address().port));`;
    const api = spawn(process.execPath, ["-e", source], { stdio: ["ignore", "pipe", "inherit"] });
    try {
      const port = Number(await new Promise((resolve) => api.stdout.once("data", resolve)));
      // An earlier request to the same API (the challenge) leaves a kept-alive socket behind.
      await (await fetch(`http://127.0.0.1:${port}/v1/health/challenge`)).text();
      api.kill("SIGSTOP");
      const resume = new Promise((resolve) => setTimeout(() => resolve(api.kill("SIGCONT")), 7_000));
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      const ticket = mintControlTicket(port, "token", { createConnection });
      await resume;
      assert.equal(await ticket, "obt_fresh");
    } finally {
      api.kill("SIGCONT");
      api.kill();
    }
  });
});
