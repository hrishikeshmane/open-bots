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

import { checkComputerInput, COMPUTER_ROUTE_SCOPES, computerRoutes, computerView, SHOT_NAME } from "../src/control/computerApi.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { DEVICE_SCOPES } from "../src/control/devices.mjs";
import { ALL_SCOPES, ROUTE_SCOPES } from "../src/control/scopes.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { addAllowedOrigins, ensureControlToken } from "../src/control/token.mjs";
import { updateRemote } from "../src/remote/config.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";
import { until } from "./until.mjs";

const HOST = "box.tail1234.ts.net";
const OWNER = "you@example.com";
const WEB = `https://${HOST}`;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
const TOKEN = "cu_AAAAAAAAAAAAAAAAAAAAAA";
const DOWNLOAD = "0a1b2c3d-0000-4000-8000-000000000001";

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
    saveDownload: async (botId, id, options) => {
      calls.push(["saveDownload", botId, id, options]);
      if (id !== DOWNLOAD) throw Object.assign(new Error("There is no such download."), { status: 404, code: "not_found" });
      return { saved: "downloads/report.pdf", path: "/secret/path" };
    },
    deleteDownload: async (botId, id) => {
      calls.push(["deleteDownload", botId, id]);
      return { ok: true };
    },
    installBrowser: () => {
      calls.push(["installBrowser"]);
      return { phase: "downloading", receivedBytes: 5, totalBytes: 100, failure: null, path: "/secret/path" };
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

  it("downloads: listed without paths; save into the Bot folder; delete", async () => {
    host.state.downloads = [{ id: DOWNLOAD, name: "report.pdf", url: "https://files.example/r.pdf", site: "files.example", size: 10, state: "done", at: "2026-10-21T00:00:00.000Z", saved: "downloads/report.pdf", file: "/state/computer/scout/downloads/x" }, { id: "x", name: 1, state: "weird" }];
    const view = await request(port, { url: "/v1/bots/scout/computer", headers: auth() });
    assert.deepEqual(view.json.downloads, [{ id: DOWNLOAD, name: "report.pdf", url: "https://files.example/r.pdf", site: "files.example", size: 10, state: "done", at: "2026-10-21T00:00:00.000Z", saved: "downloads/report.pdf" }, { id: "x", name: null, url: null, site: null, size: 0, state: "failed", at: null }]);
    const saved = await request(port, { method: "POST", url: `/v1/bots/scout/computer/downloads/${DOWNLOAD}/save`, headers: auth() });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.deepEqual(saved.json, { saved: "downloads/report.pdf" });
    const call = host.calls.findLast((entry) => entry[0] === "saveDownload");
    assert.deepEqual(call.slice(0, 3), ["saveDownload", "scout", DOWNLOAD]);
    assert.equal(call[3].folder, path.join(box.paths.projectsDir, "scout"), "the Bot's own folder, from the API's check");
    assert.equal((await request(port, { method: "POST", url: "/v1/bots/scout/computer/downloads/0a1b2c3d-0000-4000-8000-00000000000f/save", headers: auth() })).status, 404);
    for (const id of ["..", "a%2Fb", "short", "x".repeat(65)]) assert.equal((await request(port, { method: "POST", url: `/v1/bots/scout/computer/downloads/${id}/save`, headers: auth() })).status, 400, id);
    assert.equal((await request(port, { method: "POST", url: `/v1/bots/nobody/computer/downloads/${DOWNLOAD}/save`, headers: auth() })).status, 404);
    assert.deepEqual((await request(port, { method: "DELETE", url: `/v1/bots/scout/computer/downloads/${DOWNLOAD}`, headers: auth() })).json, { ok: true });
    assert.deepEqual(host.calls.findLast((entry) => entry[0] === "deleteDownload"), ["deleteDownload", "scout", DOWNLOAD]);
    delete host.state.downloads;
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
    const install = await request(port, { method: "POST", url: "/v1/computer/browser/install", headers: phone, body: {} });
    assert.equal(install.status, 403, "a phone can't install the browser");
    assert.equal(install.json.code, "local_only");
  });

  it("POST /v1/computer/browser/install: starts the install and answers its state, nothing else", async () => {
    const before = host.calls.filter((entry) => entry[0] === "installBrowser").length;
    const answer = await request(port, { method: "POST", url: "/v1/computer/browser/install", headers: auth(), body: {} });
    assert.equal(answer.status, 200);
    assert.deepEqual(answer.json, { install: { phase: "downloading", receivedBytes: 5, totalBytes: 100, failure: null } });
    assert.equal(host.calls.filter((entry) => entry[0] === "installBrowser").length, before + 1);
    assert.equal((await request(port, { method: "POST", url: "/v1/computer/browser/install", headers: auth(), body: { url: "https://elsewhere.example/x.zip" } })).status, 400, "no address from the caller");
    assert.equal((await request(port, { method: "POST", url: "/v1/computer/browser/install", body: {} })).status, 401);
  });

  it("the status carries the install's state while the browser is missing", () => {
    const view = computerView({ enabled: true, running: false, unready: { code: "no_browser", message: "The browser isn't installed on this computer yet.", install: { phase: "failed", receivedBytes: 10, totalBytes: 20, failure: { reason: "checksum", message: "M.", next: "N.", detail: "x" } } } }, []);
    assert.deepEqual(view.unready, { code: "no_browser", message: "The browser isn't installed on this computer yet.", install: { phase: "failed", receivedBytes: 10, totalBytes: 20, failure: { reason: "checksum", message: "M.", next: "N." } } });
    assert.deepEqual(computerView({ enabled: true, unready: { code: "no_driver", message: "x" } }, []).unready, { code: "no_driver", message: "x" });
  });

  it("server close ends an open long-poll at once (204)", async () => {
    const own = await startControlServer({ port: 0, paths: box.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, computerHost: host });
    const ownPort = own.address().port;
    host.next = "never";
    const polls = () => host.calls.filter(([name]) => name === "wait").length;
    const before = polls();
    const polling = request(ownPort, { url: "/v1/bots/scout/computer/frame?after=3", headers: { ...auth(), connection: "close" } });
    await until("the long-poll waits at the host", () => polls() > before);
    const closed = new Promise((resolve) => own.close(resolve));
    const answer = await polling;
    assert.equal(answer.status, 204);
    await closed;
  });
});

describe("Sign out, also forgetting the sites", () => {
  const routeOf = (routes, method, last) => routes.find(([m, parts]) => m === method && parts.at(-1) === last)[2];
  it("?sites=forget revokes the browser-site rules after signing out; without it they stay", async () => {
    const box = machine();
    try {
      const calls = [];
      const host = { signOut: async (botId) => calls.push(["signOut", botId]) };
      const routes = computerRoutes({ host, ensure: () => {}, paths: box.paths, readJson: async () => ({}), forgetSiteRules: async (botId) => (calls.push(["forget", botId]), 3) });
      const signOut = routeOf(routes, "DELETE", "profile");
      assert.deepEqual(await signOut({ url: "/v1/bots/scout/computer/profile?sites=forget" }, { bot: "scout" }), { signedIn: [], forgotSites: 3 });
      assert.deepEqual(calls, [["signOut", "scout"], ["forget", "scout"]]);
      assert.deepEqual(await signOut({ url: "/v1/bots/scout/computer/profile" }, { bot: "scout" }), { signedIn: [] });
      assert.equal(calls.filter(([what]) => what === "forget").length, 1, "the rules stay without ?sites=forget");
      for (const url of ["/v1/bots/scout/computer/profile?sites=keep", "/v1/bots/scout/computer/profile?sites=forget&sites=forget", "/v1/bots/scout/computer/profile?all=1"]) {
        await assert.rejects(signOut({ url }, { bot: "scout" }), (error) => error.status === 400, url);
      }
      const unwired = routeOf(computerRoutes({ host, ensure: () => {}, paths: box.paths, readJson: async () => ({}) }), "DELETE", "profile");
      const before = calls.length;
      await assert.rejects(unwired({ url: "/v1/bots/scout/computer/profile?sites=forget" }, { bot: "scout" }), (error) => error.status === 503);
      assert.equal(calls.length, before, "nothing half-done when the rules can't be forgotten");
    } finally {
      box.cleanup();
    }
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
    assert.equal(COMPUTER_ROUTE_SCOPES["POST /v1/bots/:bot/computer/downloads/:id/save"], "computer");
    assert.equal(COMPUTER_ROUTE_SCOPES["DELETE /v1/bots/:bot/computer/downloads/:id"], "computer");
  });

  it("input: a clean copy of each type", () => {
    assert.deepEqual(checkComputerInput({ type: "key", action: "down", key: "a", code: "KeyA", keyCode: 65, text: "a", modifiers: 8 }), { type: "key", action: "down", key: "a", code: "KeyA", keyCode: 65, text: "a", modifiers: 8 });
    assert.deepEqual(checkComputerInput({ type: "wheel", x: 1, y: 2, deltaX: 0, deltaY: -120, modifiers: 0 }), { type: "wheel", x: 1, y: 2, deltaX: 0, deltaY: -120, modifiers: 0 });
    assert.deepEqual(checkComputerInput({ type: "dialog", accept: true }), { type: "dialog", accept: true });
    assert.deepEqual(checkComputerInput({ type: "text", text: "hello" }), { type: "text", text: "hello" });
    assert.deepEqual(checkComputerInput({ type: "navigate", url: "news.example" }), { type: "navigate", url: "news.example" });
    assert.deepEqual(checkComputerInput({ type: "back" }), { type: "back" });
    assert.deepEqual(checkComputerInput({ type: "forward" }), { type: "forward" });
    assert.deepEqual(checkComputerInput({ type: "closeBrowser" }), { type: "closeBrowser" });
    assert.throws(() => checkComputerInput({ type: "closeBrowser", wipe: true }), /unknown field/);
    assert.deepEqual(checkComputerInput({ type: "viewTab", tabId: "4B17F88253B3BB928B026FFED9733088" }), { type: "viewTab", tabId: "4B17F88253B3BB928B026FFED9733088" });
    assert.deepEqual(checkComputerInput({ type: "closeTab", tabId: "T1" }), { type: "closeTab", tabId: "T1" });
    for (const body of [{ type: "viewTab" }, { type: "viewTab", tabId: "" }, { type: "viewTab", tabId: "../x" }, { type: "closeTab", tabId: 3 }, { type: "closeTab", tabId: "T1", all: true }]) assert.throws(() => checkComputerInput(body), /tabId|unknown field/, JSON.stringify(body));
    assert.deepEqual(computerView({ tabs: [{ id: "T1", url: "https://a.example/", site: "a.example", title: "A", bot: true, viewing: false, page: {} }, { id: 2 }] }, []).tabs, [{ id: "T1", url: "https://a.example/", site: "a.example", title: "A", bot: true, viewing: false }]);
    assert.deepEqual(checkComputerInput({ type: "reload" }), { type: "reload" });
    for (const body of [{ type: "navigate" }, { type: "navigate", url: "" }, { type: "navigate", url: 7 }, { type: "navigate", url: "a".repeat(2049) }, { type: "navigate", url: "x.example", target: "_blank" }, { type: "back", url: "x" }, { type: "reload", hard: true }]) {
      assert.throws(() => checkComputerInput(body), /bad|url|unknown field/, JSON.stringify(body));
    }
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

  it("offSince: when it was turned off, only while it is off", () => {
    const at = "2026-10-29T06:00:00.000Z";
    assert.equal(computerView({ enabled: false }, [], { offSince: at }).offSince, at);
    assert.equal(computerView({ enabled: true }, [], { offSince: at }).offSince, null);
    assert.equal(computerView({ enabled: false }, []).offSince, null);
  });
});

describe("where a Bot's browser can run", () => {
  it("Linux only: elsewhere the launcher makes no computer host, so its routes answer 503 and the app hides Computer", async () => {
    const { computerRunsHere } = await import("../src/computer/box.mjs");
    assert.equal(computerRunsHere("linux"), true);
    assert.equal(computerRunsHere("darwin"), false);
    assert.equal(computerRunsHere("win32"), false);
  });
});

describe("computerView's readiness", () => {
  it("passes the first missing part through while the browser isn't running, and nothing else", () => {
    const unready = { code: "no_browser", message: "The browser isn't installed on this computer yet." };
    assert.deepEqual(computerView({ enabled: true, unready }, []).unready, unready);
    assert.equal(computerView({ enabled: true }, []).unready, null);
    assert.equal(computerView({ enabled: true, unready: { code: 3 } }, []).unready, null);
  });
});
