// A Bot's computer through the launcher API (docs/hld/computer-use.md "Control API", computerApi.mjs),
// on a fake host: the status without tokens, On/Off through setComputerEnabled, the frame long-poll
// (200 JPEG with its headers, 204, 409, ended by the client and by the API's close, never blocking
// another request), strict input, screenshots' headers and names, Sign out, 503 without a host,
// unknown Bots, and a phone's scopes (Take over and Sign out yes, On/Off no).
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import { checkComputerInput, COMPUTER_ROUTE_SCOPES, computerView, SHOT_NAME } from "../src/control/computerApi.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { DEVICE_SCOPES } from "../src/control/devices.mjs";
import { ALL_SCOPES, ROUTE_SCOPES } from "../src/control/scopes.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { addAllowedOrigins, ensureControlToken } from "../src/control/token.mjs";
import { updateRemote } from "../src/remote/config.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";

const HOST = "box.tail1234.ts.net";
const OWNER = "you@example.com";
const WEB = `https://${HOST}`;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
const TOKEN = "cu_AAAAAAAAAAAAAAAAAAAAAA";

function machine() {
  const root = fs.realpathSync(scratchDir("openbots-computer-api-"));
  const state = path.join(root, "opne-bots-dev");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  const paths = controlPaths(layout, { home: root });
  for (const slug of ["scout", "other"]) {
    fs.mkdirSync(path.join(layout.projectsDir, slug), { recursive: true });
    fs.writeFileSync(path.join(layout.projectsDir, slug, "bot.json"), JSON.stringify({ name: slug }));
  }
  return { root, paths, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

function remoteOn(controlDir) {
  updateRemote(controlDir, () => ({
    version: 1,
    provider: "tailscale-serve",
    state: "on",
    host: HOST,
    ports: { web: 443, server: 8443, launcher: 9443 },
    targets: { web: 5174, server: 4776, launcher: 4779 },
    owner: { login: OWNER },
    hostHeader: "preserved",
    enabledAt: new Date().toISOString(),
    verifiedAt: new Date().toISOString(),
  }));
}
const remote = () => ({ host: `${HOST}:9443`, "tailscale-user-login": OWNER, origin: WEB, "x-forwarded-for": "100.64.0.7" });

/** One request; `abortAfterMs` drops it from the client side. */
function request(port, { method = "GET", url, headers = {}, body, abortAfterMs } = {}) {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const length = payload === undefined ? {} : { "content-length": Buffer.byteLength(payload), "content-type": "application/json" };
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, ...length, ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.headers, raw, json: raw.length > 0 && String(res.headers["content-type"]).includes("json") ? JSON.parse(raw) : null });
      });
    });
    req.on("error", (error) => (abortAfterMs === undefined ? reject(error) : resolve({ status: "aborted" })));
    if (abortAfterMs !== undefined) setTimeout(() => req.destroy(), abortAfterMs);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

/** A computer host shaped like CONTRACT's, with knobs. */
function fakeHost() {
  const calls = [];
  const host = {
    calls,
    state: { enabled: true, running: true, url: "https://shop.example/cart", site: "shop.example", title: "Cart", controller: "agent", signedIn: ["shop.example"], lastStepAt: 5, pending: [{ token: TOKEN, summary: "Open shop.example?", site: "shop.example", method: "GET", url: "https://shop.example/", issuedAt: 7 }] },
    latest: { seq: 3, jpeg: JPEG, width: 1280, height: 800 },
    /** What wait() does: a value, or "never". */
    next: null,
    waiting: 0,
    shots: new Map([["toolu_01.jpg", JPEG]]),
    status: (botId) => {
      calls.push(["status", botId]);
      return { ...host.state };
    },
    steps: (botId, options) => {
      calls.push(["steps", botId, options]);
      return Array.from({ length: 60 }, (_, index) => ({ ts: index, tool: "preview_click", site: "shop.example", decision: "allowed", by: "bot", text: `Clicked ${index}`, callId: `c${index}`, token: TOKEN }));
    },
    frames: (botId) => ({
      latest: () => host.latest,
      wait: (afterSeq, ms) => {
        calls.push(["wait", botId, afterSeq, ms]);
        host.waiting += 1;
        if (host.next === "never") return new Promise(() => {});
        return Promise.resolve(host.next);
      },
    }),
    input: async (botId, input) => {
      calls.push(["input", botId, input]);
      if (input.type === "takeControl") host.state.controller = "you";
      if (input.type === "releaseControl") host.state.controller = "agent";
      if (input.type === "mouse" && host.state.controller !== "you") throw Object.assign(new Error("Take over first."), { status: 409, code: "not_in_control" });
      return { controller: host.state.controller };
    },
    shot: (botId, name) => {
      calls.push(["shot", botId, name]);
      return host.shots.get(name) ?? null;
    },
    signOut: async (botId) => {
      calls.push(["signOut", botId]);
      host.state.signedIn = [];
    },
  };
  return host;
}

describe("computer routes", () => {
  let box;
  let server;
  let port;
  let master;
  let host;
  const enabled = [];
  const auth = () => ({ authorization: `Bearer ${master}` });
  const deviceSessions = { mintPairing: (id) => ({ credential: `pairing-for-${id}` }), revokeSessions: () => 1 };

  before(async () => {
    box = machine();
    master = ensureControlToken(box.paths.controlDir);
    addAllowedOrigins(box.paths.controlDir, ["http://127.0.0.1:5174"]);
    host = fakeHost();
    const setEnabled = async (input) => {
      enabled.push(input);
      host.state.enabled = input.enabled;
      await input.ensure();
      return { computer: { enabled: input.enabled } };
    };
    server = await startControlServer({ port: 0, paths: box.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, deviceSessions, claimsPerMinute: 1000, computerHost: host, computerSetEnabled: setEnabled });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    box?.cleanup();
  });
  beforeEach(() => {
    host.state.enabled = true;
    host.state.running = true;
    host.state.controller = "agent";
    host.next = null;
  });

  it("GET: the host's status and the last 50 steps, never a token", async () => {
    const answer = await request(port, { url: "/v1/bots/scout/computer", headers: auth() });
    assert.equal(answer.status, 200);
    assert.equal(answer.json.enabled, true);
    assert.equal(answer.json.site, "shop.example");
    assert.deepEqual(answer.json.signedIn, ["shop.example"]);
    assert.deepEqual(answer.json.pending, [{ summary: "Open shop.example?", site: "shop.example", method: "GET", url: "https://shop.example/", issuedAt: 7 }]);
    assert.equal(answer.json.steps.length, 50);
    assert.equal(answer.json.steps.at(-1).text, "Clicked 59");
    assert.ok(!answer.raw.toString().includes(TOKEN), "no token in the answer");
  });

  it("an unknown Bot is 404, a bad id 400", async () => {
    assert.equal((await request(port, { url: "/v1/bots/nobody/computer", headers: auth() })).status, 404);
    assert.equal((await request(port, { url: "/v1/bots/Bad_Id/computer", headers: auth() })).status, 400);
  });

  it("PUT {enabled}: setComputerEnabled with the host and the ensure; the body strictly", async () => {
    const answer = await request(port, { method: "PUT", url: "/v1/bots/scout/computer", headers: auth(), body: { enabled: false } });
    assert.equal(answer.status, 200);
    assert.equal(answer.json.enabled, false);
    const call = enabled.at(-1);
    assert.equal(call.botId, "scout");
    assert.equal(call.enabled, false);
    assert.equal(call.host, host);
    assert.equal(call.paths, box.paths);
    assert.equal(typeof call.ensure, "function");
    for (const body of [{ enabled: "yes" }, { enabled: true, extra: 1 }, {}, [true]]) {
      assert.equal((await request(port, { method: "PUT", url: "/v1/bots/scout/computer", headers: auth(), body })).status, 400, JSON.stringify(body));
    }
  });

  it("frame: the latest JPEG at once with its headers; 204 when nothing newer; 409 off or not running", async () => {
    const first = await request(port, { url: "/v1/bots/scout/computer/frame", headers: { ...auth(), origin: "http://127.0.0.1:5174" } });
    assert.equal(first.status, 200);
    assert.equal(first.headers["content-type"], "image/jpeg");
    assert.equal(first.headers["x-frame-seq"], "3");
    assert.equal(first.headers["x-frame-width"], "1280");
    assert.equal(first.headers["x-frame-height"], "800");
    assert.equal(first.headers["x-controller"], "agent");
    assert.equal(first.headers["x-content-type-options"], "nosniff");
    assert.match(first.headers["access-control-expose-headers"], /x-frame-seq/);
    assert.deepEqual(first.raw, JPEG);
    const none = await request(port, { url: "/v1/bots/scout/computer/frame?after=3", headers: auth() });
    assert.equal(none.status, 204);
    assert.equal(none.raw.length, 0);
    const wait = host.calls.findLast((entry) => entry[0] === "wait");
    assert.deepEqual(wait.slice(1, 3), ["scout", 3]);
    assert.ok(wait[3] <= 25_000);
    host.next = { seq: 4, jpeg: JPEG, width: 640, height: 400 };
    const newer = await request(port, { url: "/v1/bots/scout/computer/frame?after=3", headers: auth() });
    assert.equal(newer.status, 200);
    assert.equal(newer.headers["x-frame-seq"], "4");
    assert.equal((await request(port, { url: "/v1/bots/scout/computer/frame?after=x", headers: auth() })).status, 400);
    host.state.running = false;
    assert.equal((await request(port, { url: "/v1/bots/scout/computer/frame", headers: auth() })).json.code, "not_running");
    host.state.enabled = false;
    const off = await request(port, { url: "/v1/bots/scout/computer/frame", headers: auth() });
    assert.equal(off.status, 409);
    assert.equal(off.json.code, "off");
  });

  it("a long-poll blocks nothing else and ends when the client goes", async () => {
    host.next = "never";
    const before = host.waiting;
    const polling = request(port, { url: "/v1/bots/scout/computer/frame?after=3", headers: auth(), abortAfterMs: 300 });
    const started = Date.now();
    const other = await request(port, { url: "/v1/bots/scout/computer", headers: auth() });
    assert.equal(other.status, 200);
    assert.ok(Date.now() - started < 1_000, "another request answered while the poll waits");
    assert.equal((await polling).status, "aborted");
    assert.equal(host.waiting, before + 1);
  });

  it("POST input: strict ComputerStreamInput; the host's controller; its 409", async () => {
    assert.deepEqual((await request(port, { method: "POST", url: "/v1/bots/scout/computer/input", headers: auth(), body: { type: "takeControl" } })).json, { controller: "you" });
    const mouse = { type: "mouse", action: "down", x: 10, y: 20.5, button: "left", buttons: 1, clickCount: 1, modifiers: 0 };
    assert.equal((await request(port, { method: "POST", url: "/v1/bots/scout/computer/input", headers: auth(), body: mouse })).status, 200);
    assert.deepEqual(host.calls.findLast((entry) => entry[0] === "input")[2], mouse);
    for (const body of [{ type: "evaluate", script: "1" }, { ...mouse, x: "10" }, { ...mouse, extra: true }, { type: "takeControl", token: "x" }, { type: "text", text: "" }, { type: "key", action: "down", key: "a".repeat(65), code: "", modifiers: 0 }, { ...mouse, modifiers: 99 }]) {
      assert.equal((await request(port, { method: "POST", url: "/v1/bots/scout/computer/input", headers: auth(), body })).status, 400, JSON.stringify(body));
    }
    assert.deepEqual((await request(port, { method: "POST", url: "/v1/bots/scout/computer/input", headers: auth(), body: { type: "releaseControl" } })).json, { controller: "agent" });
    const refused = await request(port, { method: "POST", url: "/v1/bots/scout/computer/input", headers: auth(), body: mouse });
    assert.equal(refused.status, 409);
    assert.equal(refused.json.code, "not_in_control");
  });

  it("shots: image/jpeg, nosniff, a sandbox CSP; names checked; 404 when missing", async () => {
    const shot = await request(port, { url: "/v1/bots/scout/computer/shots/toolu_01.jpg", headers: auth() });
    assert.equal(shot.status, 200);
    assert.equal(shot.headers["content-type"], "image/jpeg");
    assert.equal(shot.headers["x-content-type-options"], "nosniff");
    assert.match(shot.headers["content-security-policy"], /^sandbox/);
    assert.deepEqual(shot.raw, JPEG);
    assert.equal((await request(port, { url: "/v1/bots/scout/computer/shots/missing.jpg", headers: auth() })).status, 404);
    for (const name of ["x.png", "a.b.jpg", "%2e%2e.jpg", `${"a".repeat(81)}.jpg`]) {
      assert.equal((await request(port, { url: `/v1/bots/scout/computer/shots/${name}`, headers: auth() })).status, 400, name);
    }
    assert.ok(!host.calls.some((entry) => entry[0] === "shot" && entry[2] !== "toolu_01.jpg" && entry[2] !== "missing.jpg"), "a bad name never reaches the host");
  });

  it("DELETE profile: Sign out of every site", async () => {
    const answer = await request(port, { method: "DELETE", url: "/v1/bots/scout/computer/profile", headers: auth() });
    assert.deepEqual(answer.json, { signedIn: [] });
    assert.deepEqual(host.calls.findLast((entry) => entry[0] === "signOut"), ["signOut", "scout"]);
  });

  it("a phone: watches, takes over and signs out; never turns it on or off", async () => {
    remoteOn(box.paths.controlDir);
    const code = await request(port, { method: "POST", url: "/v1/devices/codes", headers: auth(), body: { label: "Pixel" } });
    const claimed = await request(port, { method: "POST", url: "/v1/devices/claim", headers: remote(), body: { code: code.json.code, label: "Pixel" } });
    assert.equal(claimed.status, 200, JSON.stringify(claimed.json));
    assert.ok(claimed.json.device.scopes.includes("computer"));
    const phone = { ...remote(), authorization: `Bearer ${claimed.json.controlToken}` };
    assert.equal((await request(port, { url: "/v1/bots/scout/computer", headers: phone })).status, 200);
    assert.equal((await request(port, { url: "/v1/bots/scout/computer/frame", headers: phone })).status, 200);
    assert.equal((await request(port, { method: "POST", url: "/v1/bots/scout/computer/input", headers: phone, body: { type: "takeControl" } })).status, 200);
    assert.equal((await request(port, { method: "DELETE", url: "/v1/bots/scout/computer/profile", headers: { ...phone, "content-type": "application/json" } })).status, 200);
    const put = await request(port, { method: "PUT", url: "/v1/bots/scout/computer", headers: phone, body: { enabled: true } });
    assert.equal(put.status, 403);
    assert.equal(put.json.code, "local_only");
  });

  it("server close ends an open long-poll at once (204)", async () => {
    const own = await startControlServer({ port: 0, paths: box.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, computerHost: host });
    const ownPort = own.address().port;
    host.next = "never";
    const polling = request(ownPort, { url: "/v1/bots/scout/computer/frame?after=3", headers: { ...auth(), connection: "close" } });
    await new Promise((resolve) => setTimeout(resolve, 150));
    const closed = new Promise((resolve) => own.close(resolve));
    const answer = await polling;
    assert.equal(answer.status, 204);
    await closed;
  });
});

describe("without a computer host", () => {
  it("every computer route answers 503", async () => {
    const box = machine();
    const master = ensureControlToken(box.paths.controlDir);
    const server = await startControlServer({ port: 0, paths: box.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false });
    try {
      const port = server.address().port;
      const auth = { authorization: `Bearer ${master}` };
      for (const [method, url, body] of [["GET", "/v1/bots/scout/computer"], ["PUT", "/v1/bots/scout/computer", { enabled: true }], ["GET", "/v1/bots/scout/computer/frame"], ["POST", "/v1/bots/scout/computer/input", { type: "takeControl" }], ["GET", "/v1/bots/scout/computer/shots/a.jpg"], ["DELETE", "/v1/bots/scout/computer/profile"]]) {
        const answer = await request(port, { method, url, headers: auth, ...(body ? { body } : {}) });
        assert.equal(answer.status, 503, `${method} ${url}`);
        assert.equal(answer.json.error, "the computer is off in this launcher");
      }
    } finally {
      server.close();
      box.cleanup();
    }
  });
});

describe("the computer's scopes and checks", () => {
  it("joins the scope table; a phone holds `computer`, not On/Off", () => {
    for (const [route, scope] of Object.entries(COMPUTER_ROUTE_SCOPES)) assert.equal(ROUTE_SCOPES[route], scope, route);
    assert.ok(ALL_SCOPES.includes("computer"));
    assert.ok(DEVICE_SCOPES.includes("computer"));
    assert.equal(COMPUTER_ROUTE_SCOPES["PUT /v1/bots/:bot/computer"], "admin");
    assert.equal(COMPUTER_ROUTE_SCOPES["POST /v1/bots/:bot/computer/input"], "computer");
    assert.equal(COMPUTER_ROUTE_SCOPES["DELETE /v1/bots/:bot/computer/profile"], "computer");
  });

  it("input: a clean copy of each type", () => {
    assert.deepEqual(checkComputerInput({ type: "key", action: "down", key: "a", code: "KeyA", keyCode: 65, text: "a", modifiers: 8 }), { type: "key", action: "down", key: "a", code: "KeyA", keyCode: 65, text: "a", modifiers: 8 });
    assert.deepEqual(checkComputerInput({ type: "wheel", x: 1, y: 2, deltaX: 0, deltaY: -120, modifiers: 0 }), { type: "wheel", x: 1, y: 2, deltaX: 0, deltaY: -120, modifiers: 0 });
    assert.deepEqual(checkComputerInput({ type: "dialog", accept: true }), { type: "dialog", accept: true });
    assert.deepEqual(checkComputerInput({ type: "text", text: "hello" }), { type: "text", text: "hello" });
    assert.throws(() => checkComputerInput(null), /a JSON object/);
    assert.throws(() => checkComputerInput({ type: "dialog", accept: "yes" }), /accept/);
  });

  it("PUT's default is builder B's setComputerEnabled", async () => {
    const enable = await import("../src/computer/enable.mjs");
    assert.equal(typeof enable.setComputerEnabled, "function");
  });

  it("the view keeps named fields only", () => {
    const view = computerView({ enabled: true, controller: "someone", pending: [{ token: TOKEN, summary: "s" }], secret: 1 }, [{ ts: 1, token: TOKEN }]);
    assert.equal(view.controller, "unclaimed");
    assert.ok(!JSON.stringify(view).includes(TOKEN));
    assert.equal("secret" in view, false);
    assert.ok(SHOT_NAME.test("toolu_01ABC.jpg"));
    assert.ok(!SHOT_NAME.test("../a.jpg"));
  });
});
