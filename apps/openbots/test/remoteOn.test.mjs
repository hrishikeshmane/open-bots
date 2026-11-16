// Remote access from the web app's switch: what Tailscale still needs, read without changing it
// (remote/tailscale.mjs `tailscaleReadiness`, GET /v1/remote/setup), and turning it on (POST
// /v1/remote/on: the CLI's own flow in the supervisor, remote/turnOn.mjs) with only the computer's
// own token. The flow itself, through a fake Serve and the self-test, is scripts/qa/remote-e2e.ts's.
// Every `tailscale` here is the QA stand-in (scripts/qa/fake-tailscale.mjs) or a missing path.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { controlPaths } from "../src/control/config.mjs";
import { createDevices } from "../src/control/devices.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { addAllowedOrigins, ensureControlToken, readControlToken } from "../src/control/token.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { readRemote, turnRemoteOff, updateRemote } from "../src/remote/config.mjs";
import { turnOnInProcess } from "../src/remoteCli.mjs";
import { MAC_APP_TAILSCALE, runTailscale, tailscaleBin, tailscaleReadiness } from "../src/remote/tailscale.mjs";
import { createTurnOnJob } from "../src/remote/turnOn.mjs";
import { StatusError } from "../src/statusWords.mjs";
import { scratchDir } from "./scratch.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const HOST = "box.tail1234.ts.net";
const OWNER = "you@example.com";
const WEB = "http://127.0.0.1:5174";
const json = { "content-type": "application/json" };

const RUNNING = {
  BackendState: "Running",
  Self: { DNSName: `${HOST}.`, UserID: 1, Online: true },
  User: { 1: { ID: 1, LoginName: OWNER } },
  Peer: {},
  CurrentTailnet: { MagicDNSEnabled: true },
  CertDomains: [HOST],
};

/** A fake `tailscale` (the QA stand-in) with this state: `{ status, serve, serveDenied }`. */
function fakeTailscale(dir, state) {
  const statePath = path.join(dir, `tailscale-${Math.random().toString(16).slice(2)}.json`);
  fs.writeFileSync(statePath, JSON.stringify(state));
  const bin = `${statePath}.sh`;
  fs.writeFileSync(bin, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(repo, "scripts/qa/fake-tailscale.mjs"))} ${JSON.stringify(statePath)} "$@"\n`, { mode: 0o755 });
  return (args) => runTailscale(args, { bin });
}

function request(port, { method = "GET", url, headers = {}, body } = {}) {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const length = payload === undefined ? {} : { "content-length": Buffer.byteLength(payload) };
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, ...length, ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        resolve({ status: res.statusCode, json: raw.length > 0 && String(res.headers["content-type"]).includes("json") ? JSON.parse(raw) : null });
      });
    });
    req.on("error", reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

describe("what Tailscale still needs (read-only)", () => {
  let dir;
  before(() => {
    dir = scratchDir("openbots-tailscale-ready-");
  });

  it("names each missing piece by a code, and says ready only when Serve can be read", async () => {
    const cases = [
      [(args) => runTailscale(args, { bin: path.join(dir, "no-such-tailscale") }), "not_installed"],
      [fakeTailscale(dir, { status: { BackendState: "NeedsLogin" } }), "logged_out"],
      [fakeTailscale(dir, { status: { BackendState: "Stopped" } }), "not_running"],
      [fakeTailscale(dir, { status: { ...RUNNING, Self: { ...RUNNING.Self, DNSName: "box." } } }), "no_magicdns"],
      [fakeTailscale(dir, { status: { ...RUNNING, CurrentTailnet: { MagicDNSEnabled: false } } }), "no_magicdns"],
      [fakeTailscale(dir, { status: { ...RUNNING, CertDomains: [] } }), "no_https"],
      [fakeTailscale(dir, { status: { ...RUNNING, Self: { ...RUNNING.Self, Tags: ["tag:server"] } } }), "tagged"],
      [fakeTailscale(dir, { status: RUNNING, serveDenied: true }), "serve_denied"],
    ];
    for (const [run, code] of cases) {
      const ready = await tailscaleReadiness({ run });
      assert.equal(ready.ready, false, code);
      assert.equal(ready.code, code);
      assert.equal(typeof ready.problem, "string");
    }
    const ok = await tailscaleReadiness({ run: fakeTailscale(dir, { status: { ...RUNNING, Peer: { a: { UserID: 2 } } }, serve: {} }) });
    assert.deepEqual(ok, { ready: true, code: null, problem: null, host: HOST, owner: OWNER, others: 1 });
  });

  it("a dead Tailscale daemon reads as not running, a logged-out one by its words", async () => {
    const failing = (stderr) => async () => ({ ok: false, code: 1, stdout: "", stderr, missing: false });
    assert.equal((await tailscaleReadiness({ run: failing("failed to connect to local tailscaled; it doesn't appear to be running") })).code, "not_running");
    assert.equal((await tailscaleReadiness({ run: failing("You are logged out.") })).code, "logged_out");
  });

  it("finds the Mac app's own CLI when no tailscale is on PATH; OPEN_BOTS_TAILSCALE and PATH come first", () => {
    const exists = (file) => file === MAC_APP_TAILSCALE;
    assert.equal(tailscaleBin({ PATH: "/usr/bin" }, { platform: "darwin", exists }), MAC_APP_TAILSCALE);
    assert.equal(tailscaleBin({ PATH: "/opt/bin" }, { platform: "darwin", exists: (file) => file === "/opt/bin/tailscale" || exists(file) }), "tailscale");
    assert.equal(tailscaleBin({ PATH: "/usr/bin", OPEN_BOTS_TAILSCALE: "/x/tailscale" }, { platform: "darwin", exists }), "/x/tailscale");
    assert.equal(tailscaleBin({ PATH: "/usr/bin" }, { platform: "linux", exists }), "tailscale");
    assert.equal(tailscaleBin({ PATH: "/usr/bin" }, { platform: "darwin", exists: () => false }), "tailscale");
  });
});

describe("the turn-on job", () => {
  it("runs one at a time, reports each phase and a warning, and ends done or failed with a status word", async () => {
    let finish;
    const changes = [];
    const job = createTurnOnJob({
      enable: ({ progress, warn }) => {
        progress("serve");
        warn("Other people's devices are on this tailnet.");
        return new Promise((resolve, reject) => {
          finish = { resolve, reject };
        });
      },
      onChange: () => changes.push(job.status().phase),
    });
    assert.equal(job.status().state, "idle");
    assert.equal(job.start(), true);
    assert.equal(job.start(), false, "a second start while one runs");
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(job.status().state, "running");
    assert.equal(job.status().phase, "serve");
    assert.match(job.status().warning, /Other people's devices/);
    finish.reject(new StatusError("TAILSCALE_PROBLEM", "the self-test failed"));
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(job.status().error, { message: "the self-test failed", word: "TAILSCALE_PROBLEM" });
    assert.equal(job.status().state, "failed");
    assert.deepEqual(changes, ["tailscale", "serve", "serve", null]);
    assert.equal(job.start(), true, "it can be tried again");
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(job.status().error, null);
    finish.resolve({});
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(job.status().state, "done");
  });
});

describe("POST /v1/remote/on and GET /v1/remote/setup", () => {
  let root;
  let paths;
  let server;
  let bare;
  let token;
  let phoneToken;
  let release;
  const enables = [];

  const record = (state = "on") => ({
    version: 1,
    provider: "tailscale-serve",
    state,
    host: HOST,
    ports: { web: 443, server: 8443, launcher: 9443 },
    targets: { web: 5174, server: 4776, launcher: 4779 },
    owner: { login: OWNER },
    hostHeader: "preserved",
    enabledAt: new Date().toISOString(),
    verifiedAt: new Date().toISOString(),
  });

  before(async () => {
    root = fs.realpathSync(scratchDir("openbots-remote-on-"));
    const state = path.join(root, "opne-bots-dev");
    fs.mkdirSync(state, { recursive: true });
    paths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } }), { home: root });
    ensureControlToken(paths.controlDir);
    addAllowedOrigins(paths.controlDir, [WEB]);
    token = readControlToken(paths.controlDir);
    const devices = createDevices({ controlDir: paths.controlDir });
    phoneToken = devices.claim({ code: devices.mintCode().code, label: "iPhone", origin: `https://${HOST}` }).token;
    const remoteEnable = ({ progress }) => {
      enables.push(Date.now());
      progress("check");
      return new Promise((resolve) => {
        release = () => {
          updateRemote(paths.controlDir, () => record("on"));
          resolve();
        };
      });
    };
    const remoteSetup = async () => ({ ready: false, code: "not_installed", problem: "Tailscale isn't installed on this computer.", host: null, owner: null, others: 0 });
    const common = { port: 0, paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, devices };
    server = await startControlServer({ ...common, remoteEnable, remoteSetup });
    bare = await startControlServer(common);
  });
  after(() => {
    server?.close();
    bare?.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const port = () => server.address().port;
  const on = (headers, to = port()) => request(to, { method: "POST", url: "/v1/remote/on", headers: { ...json, ...headers }, body: {} });
  const master = () => ({ authorization: `Bearer ${token}`, origin: WEB });
  const remote = (extra) => ({ host: `${HOST}:9443`, "tailscale-user-login": OWNER, origin: `https://${HOST}`, "x-forwarded-for": "100.64.0.7", ...extra });

  it("says what Tailscale still needs, to the computer only", async () => {
    const setup = await request(port(), { url: "/v1/remote/setup", headers: { authorization: `Bearer ${token}` } });
    assert.equal(setup.status, 200);
    assert.equal(setup.json.code, "not_installed");
    assert.equal((await request(port(), { url: "/v1/remote/setup" })).status, 401);
    assert.equal((await request(bare.address().port, { url: "/v1/remote/setup", headers: { authorization: `Bearer ${token}` } })).status, 503, "a launcher that can't read Tailscale says so");
  });

  it("refuses no bearer, another site, a phone's token, and the master token over remote access, starting nothing", async () => {
    updateRemote(paths.controlDir, () => record("on"));
    assert.equal((await on({})).status, 401);
    assert.equal((await on({ authorization: `Bearer ${token}`, origin: "http://evil.example" })).status, 403);
    assert.equal((await on({ ...master(), host: `evil.example:${port()}` })).status, 421, "a rebinding Host");
    const phone = await on(remote({ authorization: `Bearer ${phoneToken}` }));
    assert.equal(phone.status, 403);
    assert.equal(phone.json.code, "local_only");
    const masterRemote = await on(remote({ authorization: `Bearer ${token}` }));
    assert.equal(masterRemote.status, 403);
    assert.equal(masterRemote.json.code, "local_only");
    assert.equal((await on({ authorization: `Bearer ${phoneToken}`, origin: WEB })).status, 401, "a phone's token on a local request");
    assert.equal(enables.length, 0);
  });

  it("starts the flow once, shows its progress in GET /v1/remote, and is on when the flow is", async () => {
    turnRemoteOff(paths.controlDir, "Turned off on this computer.");
    const started = await on(master());
    assert.equal(started.status, 200);
    assert.equal(started.json.state, "off", "the switch follows the launcher: not on yet");
    assert.equal(started.json.turnOn.state, "running");
    await new Promise((resolve) => setImmediate(resolve));
    const again = await on(master());
    assert.equal(again.status, 409);
    assert.equal(again.json.code, "turning_on");
    const during = await request(port(), { url: "/v1/remote", headers: { authorization: `Bearer ${token}` } });
    assert.equal(during.json.turnOn.phase, "check");
    assert.equal(enables.length, 1);
    release();
    await new Promise((resolve) => setImmediate(resolve));
    const done = await request(port(), { url: "/v1/remote", headers: { authorization: `Bearer ${token}` } });
    assert.equal(done.json.state, "on");
    assert.equal(done.json.turnOn.state, "done");
    assert.equal((await on(master())).json.state, "on", "already on: nothing to start");
    assert.equal(enables.length, 1);
    assert.equal((await on(master(), bare.address().port)).status, 200, "already on answers the status even where it can't turn on");
    turnRemoteOff(paths.controlDir, "Turned off on this computer.");
    const unable = await on(master(), bare.address().port);
    assert.equal(unable.status, 503);
  });
});

describe("the supervisor's turn-on (remoteCli `turnOnInProcess`)", () => {
  let root;
  let servers = [];
  const listen = (answer) =>
    new Promise((resolve) => {
      const server = http.createServer((request, response) => {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify(answer(request.url)));
      });
      server.listen(0, "127.0.0.1", () => resolve(server));
      servers.push(server);
    });
  before(() => {
    root = fs.realpathSync(scratchDir("openbots-turn-on-"));
    fs.mkdirSync(path.join(root, "state", "control"), { recursive: true });
  });
  after(() => {
    for (const server of servers) server.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  /** The supervisor's arguments, against a stand-in server and web app on loopback. */
  async function attempt({ tailscale, listeners }) {
    const t3 = await listen(() => ({ environmentId: "env-1" }));
    const web = await listen(() => ({ buildId: null }));
    const phases = [];
    const logged = [];
    const run = turnOnInProcess({
      root: path.join(root, "state"),
      dev: true,
      t3Home: path.join(root, "state", "t3"),
      ports: { t3: t3.address().port, web: web.address().port, control: 4989 },
      token: () => "token",
      listeners,
      bin: tailscale,
      log: (line) => logged.push(line),
      ownEnvironmentId: () => "env-1",
      progress: (phase) => phases.push(phase),
      warn: () => {},
      stored: null,
    });
    return { result: await run.then(() => null, (error) => error), phases, logged };
  }
  const fakeBin = (state) => {
    const statePath = path.join(root, `state-${Math.random().toString(16).slice(2)}.json`);
    fs.writeFileSync(statePath, JSON.stringify(state));
    const bin = `${statePath}.sh`;
    fs.writeFileSync(bin, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(repo, "scripts/qa/fake-tailscale.mjs"))} ${JSON.stringify(statePath)} "$@"\n`, { mode: 0o755 });
    return { bin, read: () => JSON.parse(fs.readFileSync(statePath, "utf8")) };
  };

  it("a logged-out Tailscale stops it before anything changes, with its status word", async () => {
    const { bin } = fakeBin({ status: { BackendState: "NeedsLogin" } });
    const { result, phases } = await attempt({ tailscale: bin, listeners: async () => ({}) });
    assert.equal(result?.word, "TAILSCALE_PROBLEM");
    assert.match(result.message, /logged out/);
    assert.deepEqual(phases, ["tailscale"]);
    assert.equal(readRemote(path.join(root, "state", "control")), null, "no record written");
  });

  it("maps the one Serve port (without blocking), then stays off when its gate can't listen", async () => {
    const tailscale = fakeBin({ status: RUNNING, serve: {} });
    const { result, phases, logged } = await attempt({ tailscale: tailscale.bin, listeners: async () => ({ gate: { listening: false, port: null, error: { port: 4776, code: "EADDRINUSE" } }, router: null }) });
    assert.deepEqual(phases, ["tailscale", "serve", "check"]);
    assert.ok(logged.some((line) => /ran: .* serve --bg --https=443 http:\/\/127\.0\.0\.1:4778/.test(line)), logged.join("\n"));
    assert.deepEqual(Object.keys(tailscale.read().serve.Web), [`${HOST}:443`], "the one mapping, to the router");
    assert.equal(result?.word, "TAILSCALE_PROBLEM");
    assert.match(result.message, /can't listen on 127\.0\.0\.1:4776/);
    const stored = readRemote(path.join(root, "state", "control"));
    assert.equal(stored.state, "off", "a failed check leaves it off");
  });
});

