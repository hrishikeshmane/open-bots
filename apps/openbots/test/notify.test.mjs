import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import * as http from "node:http";
import { createRequire, syncBuiltinESMExports } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { writeEndpoints } from "../src/control/endpoints.mjs";
import { writeExecutorConfig } from "../src/control/executor.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { addAllowedOrigins, ensureControlToken } from "../src/control/token.mjs";
import {
  applyNotificationsPatch,
  DEFAULT_NOTIFICATIONS,
  launcherLoopbackPorts,
  normalizeConfig,
  notificationFiles,
  readNotificationsConfig,
  readNotificationsToken,
  writeNotifications,
} from "../src/notify/config.mjs";
import { classifyAddress, EgressError, parseServerUrl, resolveServer } from "../src/notify/egress.mjs";
import { createNotifier, NOTIFIER_LABEL } from "../src/notify/notifier.mjs";
import { ntfyBody, publishNtfy } from "../src/notify/ntfy.mjs";
import { createPushPipeline } from "../src/notify/pipeline.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { until } from "./until.mjs";

/** A fake machine like control.test.mjs': a symlinked home, the dev state root under it. */
function fakeMachine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-notify-")));
  const realHome = path.join(root, "real", "home");
  fs.mkdirSync(realHome, { recursive: true });
  const linkHome = path.join(root, "link-home");
  fs.symlinkSync(realHome, linkHome);
  const state = path.join(linkHome, "opne-bots-dev");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  const paths = controlPaths(layout, { home: linkHome });
  return { root, realHome, linkHome, layout, paths, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

/** A local stand-in for ntfy: records every request, answers as `behavior` says. */
async function fakeNtfy() {
  const received = [];
  const behavior = { status: 200, hang: false, redirect: false };
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      received.push({ method: request.method, url: request.url, headers: request.headers, raw, body: raw ? JSON.parse(raw) : null });
      if (behavior.hang) return;
      if (behavior.redirect) {
        response.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" });
        return response.end();
      }
      response.writeHead(behavior.status, { "content-type": "application/json" });
      response.end(behavior.status === 200 ? '{"id":"abc","event":"message"}' : '{"code":40101,"error":"unauthorized; secret-detail"}');
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  return { port, url: `http://127.0.0.1:${port}`, received, behavior, close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }) };
}

function request(port, { method = "GET", url = "/v1/notifications", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode, raw, json: raw ? JSON.parse(raw) : null });
      });
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

describe("egress: SSRF guard", () => {
  it("classifies addresses: public, private, loopback, always blocked", () => {
    const cases = {
      "1.1.1.1": "public",
      "8.8.8.8": "public",
      "10.1.2.3": "private",
      "172.16.0.1": "private",
      "172.32.0.1": "public",
      "192.168.1.10": "private",
      "100.100.1.1": "private",
      "127.0.0.1": "loopback",
      "127.9.9.9": "loopback",
      "0.0.0.0": "blocked",
      "169.254.169.254": "blocked",
      "169.254.1.1": "blocked",
      "100.100.100.200": "blocked",
      "168.63.129.16": "blocked",
      "224.0.0.1": "blocked",
      "255.255.255.255": "blocked",
      "192.0.2.5": "blocked",
      "198.18.0.1": "blocked",
      "::1": "loopback",
      "::": "blocked",
      "::ffff:127.0.0.1": "loopback",
      "::ffff:169.254.169.254": "blocked",
      "::ffff:8.8.8.8": "public",
      "64:ff9b::a9fe:a9fe": "blocked",
      "2002:a9fe:a9fe::1": "blocked",
      "2002:0808:0808::1": "public",
      "fd00:ec2::254": "blocked",
      "fd12:3456::1": "private",
      "fe80::1": "blocked",
      "ff02::1": "blocked",
      "2001:db8::1": "blocked",
      "2001:0:4136:e378::1": "blocked",
      "2606:4700::1111": "public",
      "not-an-ip": "blocked",
      // IPv4-translated (RFC 2765): the IPv4 decides.
      "::ffff:0:127.0.0.1": "loopback",
      "::ffff:0:169.254.169.254": "blocked",
      "::ffff:0:10.0.0.1": "private",
      "::ffff:0:8.8.8.8": "public",
      // Local-use NAT64 (RFC 8215): the /96 reading, the /48 reading, the stricter of both.
      "64:ff9b:1::a9fe:a9fe": "blocked",
      "64:ff9b:1::7f00:1": "loopback",
      "64:ff9b:1::808:808": "public",
      "64:ff9b:1:a9fe:a9:fe00::": "blocked",
      "64:ff9b:1:808:8:800::": "public",
      "64:ff9b:1:808:8:800::a9fe:a9fe": "blocked",
      "64:ff9b:1::": "blocked",
    };
    for (const [address, kind] of Object.entries(cases)) assert.equal(classifyAddress(address).kind, kind, address);
  });

  it("accepts plain server URLs only", () => {
    assert.equal(parseServerUrl("https://ntfy.sh/").normalized, "https://ntfy.sh");
    assert.equal(parseServerUrl("https://example.com/ntfy/").normalized, "https://example.com/ntfy");
    for (const bad of ["ftp://ntfy.sh", "https://user:pw@ntfy.sh", "https://ntfy.sh/?x=1", "https://ntfy.sh/#a", "nope", "", "http://127.0.0.1:3773", "https://h:3774", `https://${"a".repeat(200)}.com`, "https://ntfy.sh/a b"]) {
      assert.throws(() => parseServerUrl(bad), EgressError, bad);
    }
    // WHATWG normalizes numeric hosts, so 0x7f.1 and 2130706433 are 127.0.0.1 and get classified.
    assert.equal(parseServerUrl("http://2130706433").host, "127.0.0.1");
  });

  it("checks every resolved address and pins the first", async () => {
    const lookup = (answers) => async () => answers;
    const publicOnly = await resolveServer("https://ntfy.example", { allowPrivate: false, lookup: lookup([{ address: "93.184.216.34", family: 4 }]) });
    assert.equal(publicOnly.address, "93.184.216.34");
    assert.equal(publicOnly.private, false);
    // One private answer among public ones refuses the name (no rebinding through a mixed answer).
    await assert.rejects(resolveServer("https://ntfy.example", { allowPrivate: false, lookup: lookup([{ address: "93.184.216.34", family: 4 }, { address: "10.0.0.5", family: 4 }]) }), { code: "private_address" });
    await assert.rejects(resolveServer("https://ntfy.example", { allowPrivate: true, lookup: lookup([{ address: "169.254.169.254", family: 4 }]) }), { code: "blocked_address" });
    const lan = await resolveServer("http://ntfy.lan", { allowPrivate: true, lookup: lookup([{ address: "192.168.1.20", family: 4 }]) });
    assert.equal(lan.private, true);
    await assert.rejects(resolveServer("http://ntfy.example", { allowPrivate: false, lookup: lookup([{ address: "93.184.216.34", family: 4 }]) }), { code: "https_required" });
    await assert.rejects(resolveServer("https://localhost", { allowPrivate: false }), { code: "private_address" });
    await assert.rejects(
      resolveServer("https://nowhere.invalid", { allowPrivate: false, lookup: async () => { throw Object.assign(new Error("x"), { code: "ENOTFOUND" }); } }),
      { code: "dns_failed" },
    );
  });

  it("refuses the launcher's own ports on loopback even with the LAN opt-in", async () => {
    const toLoopback = async () => [{ address: "127.0.0.1", family: 4 }];
    for (const port of [4773, 4779, 5174, 4399, 4312]) {
      await assert.rejects(resolveServer(`http://127.0.0.1:${port}`, { allowPrivate: true }), { code: "blocked_address" }, String(port));
      await assert.rejects(resolveServer(`http://ntfy.test:${port}`, { allowPrivate: true, lookup: toLoopback }), { code: "blocked_address" }, `name → ${port}`);
    }
    await assert.rejects(resolveServer("http://[::1]:9999", { allowPrivate: true, loopbackPorts: new Set([9999]) }), { code: "blocked_address" });
    await assert.rejects(resolveServer("http://[::ffff:127.0.0.1]:4779", { allowPrivate: true }), { code: "blocked_address" });
    // Another port on this machine, or the same port on a LAN host, is the user's call.
    assert.equal((await resolveServer("http://127.0.0.1:8080", { allowPrivate: true })).private, true);
    assert.equal((await resolveServer("http://192.168.1.5:4773", { allowPrivate: true })).private, true);
  });

  it("knows the configured ports: recorded endpoints, Executor, registered bot-web origins", () => {
    const machine = fakeMachine();
    try {
      writeEndpoints(machine.paths, { t3: "http://127.0.0.1:4873", control: "http://127.0.0.1:4889" });
      writeExecutorConfig(machine.paths, { version: 1, mode: "managed", port: 4555 }, { dev: true });
      addAllowedOrigins(machine.paths.controlDir, ["http://127.0.0.1:5299", "http://localhost:5299"]);
      const ports = launcherLoopbackPorts(machine.paths, { extraOrigins: ["http://127.0.0.1:5301"] });
      for (const port of [3773, 3774, 4773, 4779, 5174, 4399, 4312, 4873, 4889, 4555, 5299, 5301]) assert.ok(ports.has(port), String(port));
      assert.equal(ports.has(8080), false);
    } finally {
      machine.cleanup();
    }
  });
});

describe("ntfy publish (local fake server)", () => {
  let ntfy;
  before(async () => {
    ntfy = await fakeNtfy();
  });
  after(() => ntfy.close());
  beforeEach(() => {
    ntfy.received.length = 0;
    Object.assign(ntfy.behavior, { status: 200, hang: false, redirect: false });
  });
  const config = () => ({ server: `http://ntfy.test:${ntfy.port}`, topic: "openbots-abc", allowPrivateNetwork: true });
  // The name resolves (once) to loopback; the request must go there with the name as Host.
  let lookups = 0;
  const lookup = async () => {
    lookups += 1;
    return [{ address: "127.0.0.1", family: 4 }];
  };

  it("posts JSON to the server root with the bearer, to the pinned address", async () => {
    lookups = 0;
    const result = await publishNtfy(config(), "tk_secret", { title: "Chief of Staff needs you", message: "Wants to send an email", priority: 4, tags: ["bell"], click: "http://127.0.0.1:5174/bots/chief" }, { lookup });
    assert.equal(result.status, 200);
    assert.equal(lookups, 1);
    const [got] = ntfy.received;
    assert.equal(got.method, "POST");
    assert.equal(got.url, "/");
    assert.equal(got.headers.host, `ntfy.test:${ntfy.port}`);
    assert.equal(got.headers.authorization, "Bearer tk_secret");
    assert.equal(got.headers["content-type"], "application/json");
    assert.deepEqual(got.body, { topic: "openbots-abc", message: "Wants to send an email", title: "Chief of Staff needs you", priority: 4, tags: ["bell"], click: "http://127.0.0.1:5174/bots/chief" });
  });

  it("sends no Authorization without a token, and keeps a base path", async () => {
    await publishNtfy({ ...config(), server: `http://127.0.0.1:${ntfy.port}/ntfy` }, null, { title: null, message: "hi", priority: 3, tags: [] });
    assert.equal(ntfy.received[0].url, "/ntfy/");
    assert.equal(ntfy.received[0].headers.authorization, undefined);
    assert.equal("title" in ntfy.received[0].body, false);
  });

  it("refuses loopback without the opt-in, before any request", async () => {
    await assert.rejects(publishNtfy({ ...config(), allowPrivateNetwork: false }, null, { message: "x" }, { lookup }), { code: "private_address" });
    assert.equal(ntfy.received.length, 0);
  });

  it("does not follow redirects and never echoes the server's body", async () => {
    ntfy.behavior.redirect = true;
    await assert.rejects(publishNtfy(config(), null, { message: "x" }, { lookup }), (error) => error.code === "ntfy_status" && /redirect/.test(error.message));
    assert.equal(ntfy.received.length, 1);
    ntfy.behavior.redirect = false;
    ntfy.behavior.status = 401;
    await assert.rejects(publishNtfy(config(), "bad", { message: "x" }, { lookup }), (error) => error.code === "ntfy_status" && /401/.test(error.message) && !/secret-detail/.test(error.message));
  });

  it("gives up at the deadline", async () => {
    ntfy.behavior.hang = true;
    await assert.rejects(publishNtfy(config(), null, { message: "x" }, { lookup, timeoutMs: 300 }), { code: "timeout" });
  });

  it("cuts the body to ntfy's limits and filters tags", () => {
    const body = ntfyBody("t", { title: "x".repeat(500), message: "y".repeat(5000), priority: 9, tags: ["ok", "Bad Tag", "a", "b"], click: null });
    assert.equal(body.title.length, 120);
    assert.equal(body.message.length, 1000);
    assert.equal(body.priority, 3);
    assert.deepEqual(body.tags, ["ok", "a", "b"]);
    assert.equal("click" in body, false);
  });
});

describe("notifications config", () => {
  it("validates patches strictly", () => {
    const base = normalizeConfig(null);
    assert.deepEqual(base, { ...DEFAULT_NOTIFICATIONS, events: { ...DEFAULT_NOTIFICATIONS.events }, quietHours: { ...DEFAULT_NOTIFICATIONS.quietHours }, mutedBots: [] });
    const bad = [
      { nope: 1 },
      { enabled: "yes" },
      { topic: "has space" },
      { topic: "x".repeat(65) },
      { server: "ftp://x" },
      { privacy: "full" },
      { events: { other: true } },
      { events: { needsYou: 1 } },
      { quietHours: { start: "7:00" } },
      { quietHours: { timeZone: "Mars/Olympus" } },
      { maxPerBotPerHour: 0 },
      { maxPerBotPerHour: 61 },
      { maxPerBotPerHour: 2.5 },
      { clickOrigin: "http://h/path" },
      { clickOrigin: "javascript:alert(1)" },
      { mutedBots: ["Not A Slug"] },
      { token: "has space" },
      { token: 5 },
      { enabled: true },
      [],
    ];
    for (const patch of bad) assert.throws(() => applyNotificationsPatch(base, patch), (error) => error.status === 400, JSON.stringify(patch));
    const { config, token } = applyNotificationsPatch(base, {
      enabled: true,
      topic: " openbots-xyz ",
      server: "https://ntfy.example.com/",
      privacy: "title-only",
      events: { routineDone: false },
      quietHours: { enabled: true, start: "23:00", timeZone: "Europe/Berlin" },
      maxPerBotPerHour: 3,
      clickOrigin: "https://bots.example.com/",
      mutedBots: ["b", "a", "b"],
      token: " tk_abc ",
    });
    assert.equal(config.topic, "openbots-xyz");
    assert.equal(config.server, "https://ntfy.example.com");
    assert.deepEqual(config.events, { needsYou: true, routineDone: false, failed: true, limits: true, replyReady: false, reminders: true });
    assert.deepEqual(config.quietHours, { enabled: true, start: "23:00", end: "07:00", timeZone: "Europe/Berlin" });
    assert.equal(config.clickOrigin, "https://bots.example.com");
    assert.deepEqual(config.mutedBots, ["a", "b"]);
    assert.equal(token, "tk_abc");
    assert.equal(applyNotificationsPatch(config, { token: null }).token, null);
    assert.equal(applyNotificationsPatch(config, {}).token, undefined);
  });

  it("drops the token when the server's origin changes, unless the patch brings a new one", () => {
    const config = applyNotificationsPatch(normalizeConfig(null), { server: "https://ntfy.example.com", topic: "t1" }).config;
    for (const server of ["https://other.example.com", "http://ntfy.example.com", "https://ntfy.example.com:8443"]) {
      const next = applyNotificationsPatch(config, { server });
      assert.equal(next.token, null, server);
      assert.equal(next.serverOriginChanged, true, server);
    }
    assert.equal(applyNotificationsPatch(config, { server: "https://other.example.com", token: "tk_new" }).token, "tk_new");
    // The same origin under another base path keeps it; so does any other change.
    assert.equal(applyNotificationsPatch(config, { server: "https://ntfy.example.com/ntfy" }).token, undefined);
    assert.equal(applyNotificationsPatch(config, { server: "https://ntfy.example.com/" }).token, undefined);
    assert.equal(applyNotificationsPatch(config, { topic: "t2", enabled: true }).token, undefined);
  });

  it("reads a damaged stored config leniently", () => {
    const config = normalizeConfig({ enabled: true, topic: "", server: "ftp://x", privacy: 3, maxPerBotPerHour: 999, mutedBots: ["ok", "NO", 5], quietHours: { start: "99:00" } });
    assert.equal(config.enabled, false, "no topic, no push");
    assert.equal(config.server, "https://ntfy.sh");
    assert.equal(config.privacy, "summary");
    assert.equal(config.maxPerBotPerHour, 6);
    assert.deepEqual(config.mutedBots, ["ok"]);
    assert.equal(config.quietHours.start, "22:00");
  });

  it("keeps the token 0600 in a 0700 dir, and ignores one others can read", () => {
    const machine = fakeMachine();
    try {
      writeNotifications(machine.paths, normalizeConfig({ topic: "t1" }), "tk_secret");
      const files = notificationFiles(machine.paths);
      assert.equal(fs.statSync(files.token).mode & 0o777, 0o600);
      assert.equal(fs.statSync(files.secrets).mode & 0o777, 0o700);
      assert.equal(fs.statSync(files.config).mode & 0o777, 0o600);
      assert.equal(fs.readFileSync(files.config, "utf8").includes("tk_secret"), false);
      assert.equal(readNotificationsToken(machine.paths).token, "tk_secret");
      fs.chmodSync(files.token, 0o644);
      assert.deepEqual(readNotificationsToken(machine.paths), { token: null, problem: "the token file is readable by others (chmod 600 it, or save the token again)" });
      writeNotifications(machine.paths, normalizeConfig({ topic: "t1" }), null);
      assert.equal(fs.existsSync(files.token), false);
    } finally {
      machine.cleanup();
    }
  });
});

describe("control API: /v1/notifications", () => {
  let machine;
  let server;
  let port;
  let token;
  let ntfy;
  const reloads = [];
  const notifier = { reload: () => reloads.push("reload"), status: () => ({ state: "running", detail: null, since: null }) };
  // Names resolve as these tests say; ntfy.test is our fake on loopback.
  const lookup = async (host) => {
    if (host === "ntfy.test") return [{ address: "127.0.0.1", family: 4 }];
    if (host === "metadata.test") return [{ address: "169.254.169.254", family: 4 }];
    if (host === "public.test") return [{ address: "93.184.216.34", family: 4 }];
    throw Object.assign(new Error("no"), { code: "ENOTFOUND" });
  };
  const auth = () => ({ authorization: `Bearer ${token}` });
  const put = (value) => request(port, { method: "PUT", headers: { ...auth(), "content-type": "application/json" }, body: JSON.stringify(value) });
  const test = () => request(port, { method: "POST", url: "/v1/notifications/test", headers: { ...auth(), "content-type": "application/json" }, body: "{}" });

  before(async () => {
    machine = fakeMachine();
    ntfy = await fakeNtfy();
    token = ensureControlToken(machine.paths.controlDir);
    addAllowedOrigins(machine.paths.controlDir, ["http://127.0.0.1:5175"]);
    server = await startControlServer({ port: 0, paths: machine.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, notifier, defaultClickOrigin: "http://127.0.0.1:5174", notifyLookup: lookup });
    port = server.address().port;
  });
  after(async () => {
    server?.close();
    await ntfy?.close();
    machine?.cleanup();
  });

  it("needs the bearer token", async () => {
    assert.equal((await request(port)).status, 401);
    assert.equal((await request(port, { method: "PUT", headers: { "content-type": "application/json" }, body: "{}" })).status, 401);
    assert.equal((await request(port, { method: "POST", url: "/v1/notifications/test", headers: { authorization: "Bearer nope", "content-type": "application/json" }, body: "{}" })).status, 401);
  });

  it("is off until configured", async () => {
    const response = await request(port, { headers: auth() });
    assert.equal(response.status, 200);
    assert.equal(response.json.configured, false);
    assert.equal(response.json.config.enabled, false);
    assert.equal(response.json.tokenSet, false);
    assert.equal(response.json.defaultClickOrigin, "http://127.0.0.1:5174");
    assert.equal((await test()).status, 409);
  });

  it("refuses bad bodies: shape, size, type", async () => {
    assert.equal((await put({ topic: "bad topic" })).status, 400);
    assert.equal((await put({ enabled: true })).json.code, "no_topic");
    const big = await request(port, { method: "PUT", headers: { ...auth(), "content-type": "application/json" }, body: JSON.stringify({ topic: "x", pad: "y".repeat(20_000) }) });
    assert.equal(big.status, 413);
    assert.equal((await request(port, { method: "PUT", headers: { ...auth(), "content-type": "text/plain" }, body: "{}" })).status, 415);
    assert.equal(fs.existsSync(notificationFiles(machine.paths).config), false, "nothing saved");
  });

  it("refuses internal addresses (SSRF) unless the user allows a LAN server, and never metadata", async () => {
    const meta = await put({ topic: "openbots-test", server: "http://169.254.169.254" });
    assert.equal(meta.status, 400);
    assert.equal(meta.json.code, "blocked_address");
    assert.equal((await put({ topic: "openbots-test", server: "https://metadata.test", allowPrivateNetwork: true })).json.code, "blocked_address");
    const lan = await put({ topic: "openbots-test", server: "http://10.0.0.7" });
    assert.equal(lan.json.code, "private_address");
    assert.match(lan.json.error, /your own network/);
    assert.equal((await put({ topic: "openbots-test", server: "http://public.test" })).json.code, "https_required");
    assert.equal((await put({ topic: "openbots-test", server: `http://ntfy.test:${ntfy.port}`, allowPrivateNetwork: false })).json.code, "private_address");
  });

  it("says which refusal each one is (`reason`), for the UI's sentence", async () => {
    const reasonOf = async (patch) => {
      const response = await put({ topic: "openbots-test", ...patch });
      return `${response.json.code}/${response.json.reason}`;
    };
    assert.equal(await reasonOf({ server: "http://169.254.169.254" }), "blocked_address/metadata");
    assert.equal(await reasonOf({ server: "http://[64:ff9b::a9fe:a9fe]" }), "blocked_address/metadata");
    assert.equal(await reasonOf({ server: "http://0.0.0.0" }), "blocked_address/reserved");
    assert.equal(await reasonOf({ server: "http://127.0.0.1:4779", allowPrivateNetwork: true }), "blocked_address/launcher_port");
    assert.equal(await reasonOf({ server: "http://127.0.0.1:3773" }), "blocked_address/user_t3_port");
    assert.equal(await reasonOf({ server: "http://10.0.0.7" }), "private_address/private");
    assert.equal(await reasonOf({ server: "http://127.0.0.1:8080", allowPrivateNetwork: false }), "private_address/loopback");
    assert.equal(await reasonOf({ server: "https://user:pw@ntfy.sh" }), "bad_url/credentials");
    assert.equal(await reasonOf({ server: "ftp://ntfy.sh" }), "bad_url/scheme");
    assert.equal(await reasonOf({ server: "https://ntfy.sh/?x=1" }), "bad_url/query");
    assert.equal(await reasonOf({ server: "http://public.test" }), "https_required/undefined");
  });

  it("saves the config and token, never returns the token, reloads the notifier", async () => {
    reloads.length = 0;
    const response = await put({ enabled: true, topic: "openbots-test", server: `http://ntfy.test:${ntfy.port}`, allowPrivateNetwork: true, token: "tk_topsecret" });
    assert.equal(response.status, 200, response.raw);
    assert.equal(response.json.configured, true);
    assert.equal(response.json.tokenSet, true);
    assert.equal(response.json.server.host, "ntfy.test");
    assert.equal(response.raw.includes("tk_topsecret"), false);
    assert.equal(reloads.length, 1);
    const read = await request(port, { headers: auth() });
    assert.equal(read.raw.includes("tk_topsecret"), false);
    assert.equal(read.json.worker.state, "running");
    // A patch keeps what it does not name (the token included).
    const muted = await put({ mutedBots: ["chief-of-staff"] });
    assert.deepEqual(muted.json.config.mutedBots, ["chief-of-staff"]);
    assert.equal(muted.json.tokenSet, true);
    assert.equal(muted.json.config.topic, "openbots-test");
  });

  it("an unresolvable name is saved with a warning (every send checks again); a new origin removes the token", async () => {
    const response = await put({ server: "https://nowhere.test" });
    assert.equal(response.status, 200);
    assert.match(response.json.warning, /Couldn't find nowhere\.test right now/);
    assert.match(response.json.warning, /access token was removed because the server changed/);
    assert.equal(response.json.tokenCleared, true);
    assert.equal(response.json.tokenSet, false);
    assert.equal(fs.existsSync(notificationFiles(machine.paths).token), false);
    // Back to the fake with the token again; saving without a server change keeps it.
    const back = await put({ server: `http://ntfy.test:${ntfy.port}`, token: "tk_topsecret" });
    assert.equal(back.json.tokenSet, true);
    assert.equal(back.json.tokenCleared, false);
    assert.equal((await put({ privacy: "summary" })).json.tokenSet, true);
  });

  it("refuses the launcher's own loopback ports with the LAN opt-in on: defaults, this API, its bot-web", async () => {
    for (const target of ["http://127.0.0.1:4773", "http://127.0.0.1:4779", "http://ntfy.test:5174", `http://127.0.0.1:${port}`, "http://127.0.0.1:5175", "http://127.0.0.1:5174"]) {
      const response = await put({ server: target, allowPrivateNetwork: true });
      assert.equal(response.json?.code, "blocked_address", target);
    }
    assert.equal((await request(port, { headers: auth() })).json.config.server, `http://ntfy.test:${ntfy.port}`, "nothing saved");
  });

  it("sends a test push to the fake ntfy with the token, and rate-limits tests", async () => {
    ntfy.received.length = 0;
    const response = await test();
    assert.equal(response.status, 200, response.raw);
    assert.deepEqual(response.json, { sent: true, status: 200 });
    assert.equal(ntfy.received.length, 1);
    assert.equal(ntfy.received[0].headers.authorization, "Bearer tk_topsecret");
    assert.equal(ntfy.received[0].body.topic, "openbots-test");
    assert.equal(ntfy.received[0].body.click, "http://127.0.0.1:5174/settings#notifications");
    const read = await request(port, { headers: auth() });
    assert.equal(read.json.lastSent.ok, true);
    assert.equal(read.json.lastSent.test, true);
    let limited = null;
    for (let index = 0; index < 6 && limited === null; index += 1) {
      const next = await test();
      if (next.status === 429) limited = next;
    }
    assert.ok(limited, "a sixth test within a minute is refused");
  });

  it("reports a refused delivery as 502 without the server's words", async () => {
    // A new server (limits are per control server, so start one).
    const other = await startControlServer({ port: 0, paths: machine.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, notifyLookup: lookup });
    try {
      ntfy.behavior.status = 403;
      const response = await request(other.address().port, { method: "POST", url: "/v1/notifications/test", headers: { authorization: `Bearer ${token}`, host: `127.0.0.1:${other.address().port}`, "content-type": "application/json" }, body: "{}" });
      assert.equal(response.status, 502);
      assert.equal(response.json.code, "ntfy_status");
      assert.equal(response.json.reason, "403");
      assert.equal(response.raw.includes("secret-detail"), false);
      const read = await request(other.address().port, { headers: { authorization: `Bearer ${token}`, host: `127.0.0.1:${other.address().port}` } });
      assert.equal(read.json.worker.state, "not-managed", "a sidecar runs no notifier");
    } finally {
      ntfy.behavior.status = 200;
      other.close();
    }
  });

  it("denies the notifications dir, config and token to Bots once the bots settings are written", async () => {
    const ensured = await request(port, { method: "POST", url: "/v1/bots-provider/ensure", headers: { ...auth(), "content-type": "application/json" }, body: "{}" });
    assert.equal(ensured.status, 200);
    const settings = JSON.parse(fs.readFileSync(ensured.json.settingsPath, "utf8"));
    const deny = settings.permissions.deny;
    const files = notificationFiles(machine.paths);
    const real = fs.realpathSync(files.dir);
    for (const rule of [`Read(/${files.dir}/**)`, `Edit(/${files.dir}/**)`, `Write(/${real}/**)`, `Read(/${files.token})`, `Read(/${files.config})`]) assert.ok(deny.includes(rule), rule);
    assert.ok(settings.sandbox.filesystem.denyRead.includes(files.dir));
    assert.ok(settings.sandbox.filesystem.denyRead.includes(files.token));
    const read = await request(port, { headers: auth() });
    assert.equal(read.json.protection.ok, true, JSON.stringify(read.json.protection));
  });
});

// ---- the pipeline ---------------------------------------------------------------------------

const T0 = Date.parse("2026-10-14T12:00:00.000Z");
const iso = (ms) => new Date(T0 + ms).toISOString();

function botMachine({ slugs = ["chief-of-staff"], config = {} } = {}) {
  const machine = fakeMachine();
  fs.mkdirSync(machine.paths.projectsDir, { recursive: true });
  for (const slug of slugs) {
    fs.mkdirSync(path.join(machine.paths.projectsDir, slug));
    const name = slug === "chief-of-staff" ? "Chief of Staff" : slug.toUpperCase();
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description: "QA", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "test" } };
    fs.writeFileSync(path.join(machine.paths.projectsDir, slug, "bot.json"), JSON.stringify(spec));
  }
  writeNotifications(machine.paths, normalizeConfig({ enabled: true, topic: "openbots-test", server: "http://127.0.0.1:9", allowPrivateNetwork: true, ...config }), undefined);
  return machine;
}

const project = (machine, slug) => ({ id: `p-${slug}`, title: slug, workspaceRoot: path.join(machine.paths.projectsDir, slug), defaultModel: null, createdAt: iso(0), updatedAt: iso(0) });
const thread = (slug, fields = {}) => ({
  id: `t-${slug}`,
  projectId: `p-${slug}`,
  title: slug,
  status: "idle",
  pendingRuntimeRequest: null,
  lastError: null,
  latestRunCompletedAt: null,
  lastVisitedAt: null,
  activityRunStatus: null,
  activeRunId: null,
  latestRunId: null,
  lastMessage: null,
  pinnedAt: iso(1),
  autoSettleDisabledAt: iso(1),
  createdAt: iso(0),
  updatedAt: iso(0),
  ...fields,
});

/**
 * A chat view as the adapter's `threadChat` gives it, from `runs`: runId → { routine, reply,
 * status, error } (the run's routine id, its final reply, T3's run status, its failed error item).
 */
function chatFrom(runs) {
  const entries = Object.entries(runs);
  return {
    runs: entries.map(([id, run], index) => ({ id, ordinal: index + 1, status: run.status ?? "completed", userMessageId: `m-${id}`, requestedAt: iso(0), startedAt: iso(1), completedAt: iso(2), workStartedAt: null, queueHeld: false, scheduledTaskId: run.routine ?? null })),
    items: entries.flatMap(([id, run]) => [
      ...(run.reply === undefined ? [] : [{ kind: "assistant", id: `a-${id}`, runId: id, text: run.reply, status: "completed", streaming: false, completedAt: iso(2), updatedAt: iso(2), startedAt: iso(1) }]),
      ...(run.error === undefined ? [] : [{ kind: "error", id: `e-${id}`, runId: id, status: "failed", message: run.error.message, failureClass: run.error.failureClass, resetAt: run.error.resetAt ?? null }]),
    ]),
  };
}

function pipelineFor(machine, { runs = {}, now = () => T0 + 60_000 } = {}) {
  const sent = [];
  const calls = { pendingPreview: 0, threadChat: 0 };
  const pipeline = createPushPipeline({
    paths: machine.paths,
    readConfig: () => readNotificationsConfig(machine.paths).config,
    readToken: () => null,
    send: async (_config, _token, message) => {
      sent.push(message);
      return { status: 200 };
    },
    defaultClickOrigin: "http://127.0.0.1:5174",
    batchMs: 60_000,
    now,
    setTimer: () => 0,
    clearTimer: () => {},
  });
  pipeline.setLookups({
    pendingPreview: async () => {
      calls.pendingPreview += 1;
      return { requestId: "req-1", requestKind: "command", appName: null, tool: { kind: "tool", toolName: "mcp__connectors__gmail_users_messages_send", toolSource: { key: "connectors", name: "connectors", kind: "mcp" }, input: { kind: "object", value: { to: "boss@example.com" } } } };
    },
    threadChat: async () => {
      calls.threadChat += 1;
      return chatFrom(runs);
    },
    routines: async () => [{ id: "task-1", title: "Morning brief" }],
  });
  return { pipeline, sent, calls };
}

/** One run of the home thread: running, then finished (or failed) and unseen. */
function runOnce(pipeline, runId, finished, at) {
  pipeline.handleItem({ kind: "thread", thread: thread("chief-of-staff", { status: "running", latestRunId: runId }) });
  pipeline.handleItem({ kind: "thread", thread: thread("chief-of-staff", { status: finished, latestRunId: runId, latestRunCompletedAt: iso(at) }) });
}

const pending = (id, kind = "command") => ({ status: "running", activityRunStatus: "running", latestRunId: "run-1", pendingRuntimeRequest: { id, kind, createdAt: iso(30_000) } });

describe("push pipeline", () => {
  it("finds Bot home threads and pushes a new request once, with a safe summary", async () => {
    const machine = botMachine();
    try {
      const { pipeline, sent } = pipelineFor(machine);
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine, "chief-of-staff"), { ...project(machine, "x"), workspaceRoot: "/elsewhere/x" }], threads: [thread("chief-of-staff"), thread("x")] });
      assert.deepEqual([...pipeline.homes().values()], [{ slug: "chief-of-staff", name: "Chief of Staff" }]);
      pipeline.handleItem({ kind: "thread", thread: thread("chief-of-staff", pending("req-1")) });
      pipeline.handleItem({ kind: "thread", thread: thread("chief-of-staff", { ...pending("req-1"), activityRunStatus: "waiting" }) });
      pipeline.handleItem({ kind: "thread", thread: thread("x", pending("req-x")) });
      await pipeline.flush();
      assert.equal(sent.length, 1);
      assert.deepEqual(sent[0], { title: "Chief of Staff needs you", message: "Wants to send an email", priority: 4, tags: ["bell"], click: "http://127.0.0.1:5174/bots/chief-of-staff" });
      assert.equal(JSON.stringify(sent).includes("boss@example.com"), false);
      // More updates of the same request: nothing more.
      pipeline.handleItem({ kind: "thread", thread: thread("chief-of-staff", { ...pending("req-1"), updatedAt: iso(99) }) });
      await pipeline.flush();
      assert.equal(sent.length, 1);
      pipeline.stop();
      // A restart (a new worker) with the request still pending: the log remembers it.
      const again = pipelineFor(machine);
      again.pipeline.handleItem({ kind: "snapshot", projects: [project(machine, "chief-of-staff")], threads: [thread("chief-of-staff", pending("req-1"))] });
      await again.pipeline.flush();
      assert.equal(again.sent.length, 0);
    } finally {
      machine.cleanup();
    }
  });

  /** A group chat with one member's seat; `names(threadId)` writes that chat into the room's file, as the room host does. */
  function seatRoom(machine) {
    const folder = path.join(machine.paths.roomsDir, "launch-crew", "chief-of-staff");
    fs.mkdirSync(folder, { recursive: true });
    const dir = path.join(machine.paths.roomsStateDir, "launch-crew");
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, "room.json"), JSON.stringify({ name: "Launch crew" }), { mode: 0o600 });
    const names = (...threadIds) => fs.writeFileSync(path.join(dir, "state.json"), JSON.stringify({ members: threadIds.map((threadId) => ({ slug: "chief-of-staff", memberThreadId: threadId })) }), { mode: 0o600 });
    names("t-seat-old");
    return { names, project: { id: "p-seat", title: "Room", workspaceRoot: folder }, seat: (fields) => ({ ...thread("seat", { pinnedAt: null, autoSettleDisabledAt: null }), ...fields }) };
  }
  const open = (machine, room, pipeline) => pipeline.handleItem({ kind: "snapshot", projects: [project(machine, "chief-of-staff"), room.project], threads: [thread("chief-of-staff"), room.seat({ id: "t-seat-old" })] });

  it("pushes a group chat member's card once, though the room's file named its new chat only after the server had it", async () => {
    const machine = botMachine();
    try {
      const room = seatRoom(machine);
      const { pipeline, sent } = pipelineFor(machine);
      open(machine, room, pipeline);
      pipeline.handleItem({ kind: "thread", thread: room.seat() });
      assert.ok(!pipeline.botThreads().has("t-seat"), "not named yet");
      room.names("t-seat");
      pipeline.handleItem({ kind: "thread", thread: room.seat({ status: "running", latestRunId: "run-1", activityRunStatus: "running" }) });
      pipeline.handleItem({ kind: "thread", thread: room.seat(pending("req-1")) });
      pipeline.handleItem({ kind: "thread", thread: room.seat({ ...pending("req-1"), updatedAt: iso(99) }) });
      await pipeline.flush();
      assert.deepEqual(sent.map((push) => push.title), ["Chief of Staff (Launch crew) needs you"]);
      assert.equal(sent[0].click, "http://127.0.0.1:5174/bots/chief-of-staff/chats/t-seat");
      // Another Bot's project comes, a new chat too: every look finds the same card, told once.
      pipeline.handleItem({ kind: "project", project: project(machine, "other") });
      pipeline.handleItem({ kind: "thread", thread: { ...thread("other"), id: "t-other" } });
      await pipeline.flush();
      assert.equal(sent.length, 1);
    } finally {
      machine.cleanup();
    }
  });

  it("tells a card that already waits once its chat is known, whatever made it look: a new chat, the settings, a reconnect", async () => {
    const looks = {
      "a new chat": (machine, room, pipeline) => pipeline.handleItem({ kind: "thread", thread: { ...thread("other"), id: "t-other" } }),
      "the settings saved": (machine, room, pipeline) => pipeline.reload(),
      "a reconnect": (machine, room, pipeline) => pipeline.handleItem({ kind: "snapshot", projects: [project(machine, "chief-of-staff"), room.project], threads: [thread("chief-of-staff"), room.seat(pending("req-1"))] }),
    };
    for (const [what, look] of Object.entries(looks)) {
      const machine = botMachine();
      try {
        const room = seatRoom(machine);
        const { pipeline, sent } = pipelineFor(machine);
        open(machine, room, pipeline);
        pipeline.handleItem({ kind: "thread", thread: room.seat() });
        pipeline.handleItem({ kind: "thread", thread: room.seat(pending("req-1")) });
        await pipeline.flush();
        assert.equal(sent.length, 0, `${what}: nobody's yet`);
        room.names("t-seat");
        look(machine, room, pipeline);
        await pipeline.flush();
        look(machine, room, pipeline);
        await pipeline.flush();
        assert.deepEqual(sent.map((push) => push.title), ["Chief of Staff (Launch crew) needs you"], what);
      } finally {
        machine.cleanup();
      }
    }
  });

  it("a look for one chat leaves another chat's waiting card to be told by the next full look", async () => {
    const machine = botMachine();
    try {
      const room = seatRoom(machine);
      const { pipeline, sent } = pipelineFor(machine);
      open(machine, room, pipeline);
      const second = (fields) => room.seat({ id: "t-seat-2", ...fields });
      for (const seat of [room.seat(), second()]) pipeline.handleItem({ kind: "thread", thread: seat });
      pipeline.handleItem({ kind: "thread", thread: second(pending("req-2")) });
      room.names("t-seat", "t-seat-2");
      pipeline.handleItem({ kind: "thread", thread: room.seat(pending("req-1")) });
      assert.deepEqual(pipeline.queued(), ["request:req-1"]);
      pipeline.reload();
      assert.deepEqual(pipeline.queued(), ["request:req-1", "request:req-2"]);
      await pipeline.flush();
      assert.equal(sent.length, 1, "one push for both");
    } finally {
      machine.cleanup();
    }
  });

  it("reminds of a card found late as of any other, and quiet hours hold it", async () => {
    const machine = botMachine({ config: { quietHours: { enabled: true, start: "12:00", end: "12:10", timeZone: "UTC" } } });
    try {
      let clock = T0 + 60_000;
      const room = seatRoom(machine);
      const { pipeline, sent } = pipelineFor(machine, { now: () => clock });
      open(machine, room, pipeline);
      pipeline.handleItem({ kind: "thread", thread: room.seat() });
      room.names("t-seat");
      pipeline.handleItem({ kind: "thread", thread: room.seat(pending("req-1")) });
      await pipeline.flush();
      assert.equal(sent.length, 0, "quiet");
      clock = T0 + 11 * 60_000;
      await pipeline.flush();
      assert.equal(sent.length, 1);
      clock = T0 + 17 * 60_000;
      pipeline.scanReminders();
      await pipeline.flush();
      assert.equal(sent.length, 2, "the 15 minute reminder");
    } finally {
      machine.cleanup();
    }
  });

  it("reads one room for a chat of that room's, and nothing for a chat of nobody's", async () => {
    const machine = botMachine();
    try {
      const room = seatRoom(machine);
      const { pipeline, sent } = pipelineFor(machine);
      open(machine, room, pipeline);
      pipeline.handleItem({ kind: "project", project: { id: "p-x", title: "x", workspaceRoot: "/elsewhere/x" } });
      const mine = { ...thread("x"), id: "t-x" };
      pipeline.handleItem({ kind: "thread", thread: mine });
      pipeline.handleItem({ kind: "thread", thread: room.seat() });
      room.names("t-seat");
      const childFs = createRequire(import.meta.url)("node:fs");
      const original = childFs.openSync;
      const read = [];
      childFs.openSync = function counted(file, ...rest) {
        read.push(String(file));
        return original.call(this, file, ...rest);
      };
      const lists = childFs.readdirSync;
      let listed = 0;
      childFs.readdirSync = function counted(...args) {
        listed += 1;
        return lists.apply(this, args);
      };
      syncBuiltinESMExports();
      try {
        pipeline.handleItem({ kind: "thread", thread: { ...mine, ...pending("req-x") } });
        pipeline.handleItem({ kind: "thread", thread: room.seat({ status: "running", latestRunId: "run-1", activityRunStatus: "running" }) });
        assert.deepEqual([read, listed], [[], 0], "nobody's card, and a member that only works");
        pipeline.handleItem({ kind: "thread", thread: room.seat(pending("req-1")) });
      } finally {
        childFs.openSync = original;
        childFs.readdirSync = lists;
        syncBuiltinESMExports();
      }
      assert.equal(listed, 0, "neither the Bots nor the rooms are listed");
      assert.ok(pipeline.botThreads().has("t-seat"));
      await pipeline.flush();
      assert.equal(sent.length, 1);
    } finally {
      machine.cleanup();
    }
  });

  it("finds a new Bot's chat that was pinned only after its first sight", async () => {
    const machine = botMachine();
    try {
      const { pipeline, sent } = pipelineFor(machine);
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine, "chief-of-staff")], threads: [] });
      pipeline.handleItem({ kind: "thread", thread: thread("chief-of-staff", { pinnedAt: null, autoSettleDisabledAt: null }) });
      assert.equal(pipeline.homes().size, 0);
      pipeline.handleItem({ kind: "thread", thread: thread("chief-of-staff") });
      pipeline.handleItem({ kind: "thread", thread: thread("chief-of-staff", pending("req-1")) });
      await pipeline.flush();
      assert.deepEqual(sent.map((push) => push.title), ["Chief of Staff needs you"]);
    } finally {
      machine.cleanup();
    }
  });

  it("sends nothing for a request answered before the batch went out", async () => {
    const machine = botMachine();
    try {
      const { pipeline, sent } = pipelineFor(machine);
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine, "chief-of-staff")], threads: [thread("chief-of-staff")] });
      pipeline.handleItem({ kind: "thread", thread: thread("chief-of-staff", pending("req-1")) });
      pipeline.handleItem({ kind: "thread", thread: thread("chief-of-staff", { status: "running", latestRunId: "run-1", activityRunStatus: "running" }) });
      await pipeline.flush();
      assert.equal(sent.length, 0);
    } finally {
      machine.cleanup();
    }
  });

  it("classifies runs by their outcome: routine done, quiet, reported failure, plan limit, T3 failure", async () => {
    const machine = botMachine();
    try {
      const runs = {
        "run-u": { reply: "done" },
        "run-r": { routine: "task-1", reply: "Your brief" },
        "run-s": { routine: "task-1", reply: "[SILENT]" },
        "run-x": { routine: "task-1", reply: "Inbox summary:\n- 3 new\n[ROUTINE_FAILURE] Gmail is disconnected for lilet.park@example.com" },
        "run-l": { routine: "task-1", reply: "You've hit your session limit · resets 4:10pm" },
        "run-f": { status: "failed", error: { message: "API key sk-live-123 rejected", failureClass: "permission_error" } },
      };
      const { pipeline, sent } = pipelineFor(machine, { runs });
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine, "chief-of-staff")], threads: [thread("chief-of-staff", { status: "running", latestRunId: "run-0" })] });
      const step = async (runId, finished, at) => {
        runOnce(pipeline, runId, finished, at);
        await pipeline.flush();
        return sent.length;
      };
      // The user's own run finished: no push.
      assert.equal(await step("run-u", "completed", 50_000), 0);
      // A routine run finished: "finished a routine" with its title.
      assert.equal(await step("run-r", "completed", 51_000), 1);
      assert.deepEqual([sent[0].title, sent[0].message], ["Chief of Staff finished a routine", "“Morning brief”"]);
      // A quiet routine: nothing.
      assert.equal(await step("run-s", "completed", 52_000), 1);
      // [ROUTINE_FAILURE] anywhere in a completed run: "a routine failed" with a category, never its text.
      assert.equal(await step("run-x", "completed", 53_000), 2);
      assert.deepEqual([sent[1].title, sent[1].message, sent[1].tags], ["Chief of Staff: a routine failed", "“Morning brief” didn't finish: an app needs reconnecting", ["warning"]]);
      // A plan-limit notice as the reply: "hit your plan limit · resets …".
      assert.equal(await step("run-l", "completed", 54_000), 3);
      assert.equal(sent[2].title, "Chief of Staff hit your plan limit · resets 4:10pm");
      // A T3 failure: "couldn't reply" by its class, never the error text.
      assert.equal(await step("run-f", "failed", 55_000), 4);
      assert.deepEqual([sent[3].title, sent[3].message], ["Chief of Staff: couldn't reply", "Reason: a sign-in or permission problem"]);
      const all = JSON.stringify(sent);
      for (const secret of ["sk-live", "lilet.park", "Gmail is disconnected", "3 new", "Your brief"]) assert.equal(all.includes(secret), false, secret);
    } finally {
      machine.cleanup();
    }
  });

  it("names a routine made after the last routine read (a cache miss re-reads)", async () => {
    const machine = botMachine();
    try {
      let clock = T0 + 60_000;
      const runs = { "run-a": { routine: "task-1", reply: "a" }, "run-b": { routine: "task-2", reply: "[ROUTINE_FAILURE] the export was not found" } };
      const { pipeline, sent } = pipelineFor(machine, { runs, now: () => clock });
      let routines = [{ id: "task-1", title: "Morning brief" }];
      pipeline.setLookups({ pendingPreview: async () => null, threadChat: async () => chatFrom(runs), routines: async () => routines });
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine, "chief-of-staff")], threads: [thread("chief-of-staff")] });
      runOnce(pipeline, "run-a", "completed", 50_000);
      await pipeline.flush();
      routines = [...routines, { id: "task-2", title: "Weekly export" }];
      clock += 3000;
      runOnce(pipeline, "run-b", "completed", 51_000);
      await pipeline.flush();
      assert.deepEqual(sent.map((message) => message.message), ["“Morning brief”", "“Weekly export” didn't finish: something it needed was missing"]);
    } finally {
      machine.cleanup();
    }
  });

  it("each outcome follows its own toggle (a failure is not a 'routine finished')", async () => {
    const machine = botMachine({ config: { events: { needsYou: true, routineDone: true, failed: false, limits: false } } });
    try {
      const runs = { "run-x": { routine: "task-1", reply: "[ROUTINE_FAILURE] Gmail is disconnected" }, "run-l": { reply: "You've hit your session limit · resets 4:10pm" }, "run-r": { routine: "task-1", reply: "ok" } };
      const { pipeline, sent } = pipelineFor(machine, { runs });
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine, "chief-of-staff")], threads: [thread("chief-of-staff")] });
      runOnce(pipeline, "run-x", "completed", 50_000);
      await pipeline.flush();
      runOnce(pipeline, "run-l", "completed", 51_000);
      await pipeline.flush();
      assert.equal(sent.length, 0, "failures and limits are off");
      runOnce(pipeline, "run-r", "completed", 52_000);
      await pipeline.flush();
      assert.deepEqual(sent.map((message) => message.title), ["Chief of Staff finished a routine"]);
    } finally {
      machine.cleanup();
    }
  });

  it("pushes a limits pause once: '<Bot> paused automatic work', honoring mutes and the limits toggle", async () => {
    const machine = botMachine({ slugs: ["chief-of-staff", "quiet-one"], config: { mutedBots: ["quiet-one"] } });
    try {
      const { pipeline, sent } = pipelineFor(machine);
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine, "chief-of-staff"), project(machine, "quiet-one")], threads: [thread("chief-of-staff"), thread("quiet-one")] });
      const pause = { botId: "chief-of-staff", key: "2026-10-14:runs", type: "paused", at: iso(0), metric: "runs", count: 48, cap: 48, routines: ["Secret routine"], text: "Paused automatic work: 48 runs today (Secret routine)" };
      pipeline.handleLimitEvent(pause);
      pipeline.handleLimitEvent(pause);
      pipeline.handleLimitEvent({ ...pause, botId: "quiet-one" });
      pipeline.handleLimitEvent({ ...pause, type: "resumed", key: "later" });
      await pipeline.flush();
      assert.deepEqual(sent, [{ title: "Chief of Staff paused automatic work", message: "48 runs today · routines resume at midnight", priority: 4, tags: ["pause_button"], click: "http://127.0.0.1:5174/bots/chief-of-staff" }]);
      assert.equal(JSON.stringify(sent).includes("Secret routine"), false);
      pipeline.handleLimitEvent(pause);
      await pipeline.flush();
      assert.equal(sent.length, 1, "the same pause is pushed once");
    } finally {
      machine.cleanup();
    }
    const off = botMachine({ config: { events: { limits: false } } });
    try {
      const { pipeline, sent } = pipelineFor(off);
      pipeline.handleItem({ kind: "snapshot", projects: [project(off, "chief-of-staff")], threads: [thread("chief-of-staff")] });
      pipeline.handleLimitEvent({ botId: "chief-of-staff", key: "k", type: "paused", metric: "runs", count: 48 });
      await pipeline.flush();
      assert.equal(sent.length, 0);
    } finally {
      off.cleanup();
    }
  });

  it("pushes a routine the model guard paused once per routine and model, as needs-you (QA-2 B3 review)", async () => {
    const machine = botMachine({ config: { events: { limits: false } } });
    try {
      const { pipeline, sent } = pipelineFor(machine);
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine, "chief-of-staff")], threads: [thread("chief-of-staff")] });
      const paused = { botId: "chief-of-staff", key: "model:task-1:claude-opus-4-1", type: "model-paused", at: iso(0), routineId: "task-1", model: "claude-opus-4-1", text: "A routine of chief-of-staff is paused: claude-opus-4-1 isn't available on this computer." };
      pipeline.handleLimitEvent(paused);
      pipeline.handleLimitEvent(paused);
      await pipeline.flush();
      assert.deepEqual(sent, [{ title: "Chief of Staff needs you", message: "A routine is paused: claude-opus-4-1 isn't available on this computer", priority: 4, tags: ["pause_button"], click: "http://127.0.0.1:5174/bots/chief-of-staff" }]);
      // Paused again after someone resumed it on the same model: the same key, no second push.
      pipeline.handleLimitEvent({ ...paused, at: iso(60_000) });
      await pipeline.flush();
      assert.equal(sent.length, 1);
      // On another model this host lacks: new news.
      pipeline.handleLimitEvent({ ...paused, key: "model:task-1:claude-opus-4-5", model: "claude-opus-4-5" });
      await pipeline.flush();
      assert.equal(sent.length, 2);
    } finally {
      machine.cleanup();
    }
    const off = botMachine({ config: { events: { needsYou: false } } });
    try {
      const { pipeline, sent } = pipelineFor(off);
      pipeline.handleItem({ kind: "snapshot", projects: [project(off, "chief-of-staff")], threads: [thread("chief-of-staff")] });
      pipeline.handleLimitEvent({ botId: "chief-of-staff", key: "model:t:m", type: "model-paused", model: "m" });
      await pipeline.flush();
      assert.equal(sent.length, 0, "the needs-you toggle holds it");
    } finally {
      off.cleanup();
    }
  });

  it("pushes every send a saved rule allowed in a routine, once each, with no toggle; title only drops where it went", async () => {
    const machine = botMachine({ slugs: ["chief-of-staff", "quiet-one"], config: { mutedBots: ["quiet-one"], events: { needsYou: false, routineDone: false, failed: false, limits: false } } });
    try {
      const { pipeline, sent } = pipelineFor(machine);
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine, "chief-of-staff"), project(machine, "quiet-one")], threads: [thread("chief-of-staff"), thread("quiet-one")] });
      const send = { type: "rule-sent", botId: "chief-of-staff", requestId: "req-9", at: iso(0), detail: "Sent a message" };
      pipeline.handleRuleEvent(send);
      pipeline.handleRuleEvent(send);
      pipeline.handleRuleEvent({ ...send, botId: "quiet-one", requestId: "req-10" });
      pipeline.handleRuleEvent({ ...send, type: "other", requestId: "req-11" });
      await pipeline.flush();
      assert.deepEqual(sent, [{ title: "Chief of Staff used a saved rule", message: "Sent a message in a routine", priority: 4, tags: ["outbox_tray"], click: "http://127.0.0.1:5174/bots/chief-of-staff" }]);
      pipeline.handleRuleEvent(send);
      await pipeline.flush();
      assert.equal(sent.length, 1, "one push per request");
    } finally {
      machine.cleanup();
    }
    const titleOnly = botMachine({ config: { privacy: "title-only" } });
    try {
      const { pipeline, sent } = pipelineFor(titleOnly);
      pipeline.handleItem({ kind: "snapshot", projects: [project(titleOnly, "chief-of-staff")], threads: [thread("chief-of-staff")] });
      pipeline.handleRuleEvent({ type: "rule-sent", botId: "chief-of-staff", requestId: "req-1", at: iso(0), detail: "Post to #team-ops" });
      await pipeline.flush();
      assert.deepEqual(sent, [{ title: null, message: "Chief of Staff used a saved rule", priority: 4, tags: ["outbox_tray"], click: "http://127.0.0.1:5174/bots/chief-of-staff" }]);
    } finally {
      titleOnly.cleanup();
    }
  });

  it("title only: no pending-request lookup, no detail", async () => {
    const machine = botMachine({ config: { privacy: "title-only" } });
    try {
      const { pipeline, sent, calls } = pipelineFor(machine);
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine, "chief-of-staff")], threads: [thread("chief-of-staff", pending("req-1"))] });
      await pipeline.flush();
      assert.equal(calls.pendingPreview, 0);
      assert.deepEqual(sent, [{ title: null, message: "Chief of Staff needs you", priority: 4, tags: ["bell"], click: "http://127.0.0.1:5174/bots/chief-of-staff" }]);
    } finally {
      machine.cleanup();
    }
  });

  it("batches several Bots into one push, respects muted Bots, event toggles and the hourly limit", async () => {
    const machine = botMachine({ slugs: ["chief-of-staff", "researcher", "quiet-one"], config: { mutedBots: ["quiet-one"], maxPerBotPerHour: 1, events: { failed: false } } });
    try {
      const { pipeline, sent } = pipelineFor(machine);
      const slugs = ["chief-of-staff", "researcher", "quiet-one"];
      pipeline.handleItem({ kind: "snapshot", projects: slugs.map((slug) => project(machine, slug)), threads: slugs.map((slug) => thread(slug)) });
      for (const slug of slugs) pipeline.handleItem({ kind: "thread", thread: thread(slug, pending(`req-${slug}`)) });
      pipeline.handleItem({ kind: "thread", thread: thread("researcher", { status: "failed", latestRunId: "run-x", latestRunCompletedAt: iso(59_000) }) });
      pipeline.handleItem({ kind: "thread", thread: thread("researcher", pending("req-researcher")) });
      await pipeline.flush();
      assert.equal(sent.length, 1);
      // The one needs-you count across every Bot (QA design note): the muted Bot's card waits on you too.
      assert.equal(sent[0].title, "3 Bots need you");
      assert.equal(sent[0].click, "http://127.0.0.1:5174/");
      assert.equal(sent[0].message.includes("QUIET-ONE"), false);
      // Over the limit (1 per Bot per hour): held back and counted.
      pipeline.handleItem({ kind: "thread", thread: thread("chief-of-staff", pending("req-2")) });
      await pipeline.flush();
      assert.equal(sent.length, 1);
      const log = JSON.parse(fs.readFileSync(pipeline.logPath(), "utf8"));
      assert.deepEqual(log.suppressed.map((entry) => entry.key), ["request:req-2"]);
      assert.equal(fs.statSync(pipeline.logPath()).mode & 0o777, 0o600);
    } finally {
      machine.cleanup();
    }
  });

  it("holds pushes through quiet hours and sends what is still true when they end", async () => {
    const machine = botMachine({ config: { quietHours: { enabled: true, start: "11:00", end: "13:00", timeZone: "UTC" } } });
    try {
      let clock = T0 + 60_000;
      const { pipeline, sent } = pipelineFor(machine, { now: () => clock });
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine, "chief-of-staff")], threads: [thread("chief-of-staff", pending("req-1"))] });
      await pipeline.flush();
      assert.equal(sent.length, 0, "12:01 UTC is quiet");
      clock = Date.parse("2026-10-14T13:00:02Z");
      await pipeline.flush();
      assert.equal(sent.length, 1);
    } finally {
      machine.cleanup();
    }
  });

  it("retries a passing failure, gives up on a refusal", async () => {
    const machine = botMachine();
    try {
      let clock = T0 + 60_000;
      const attempts = [];
      const pipeline = createPushPipeline({
        paths: machine.paths,
        readConfig: () => readNotificationsConfig(machine.paths).config,
        readToken: () => null,
        send: async () => {
          attempts.push(clock);
          throw new EgressError(attempts.length === 1 ? "could not reach the server (ECONNREFUSED)" : "ntfy answered 401: refused", attempts.length === 1 ? "network" : "ntfy_status");
        },
        now: () => clock,
        setTimer: () => 0,
        clearTimer: () => {},
      });
      pipeline.setLookups({ pendingPreview: async () => null, runRoutineId: async () => null, routines: async () => [] });
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine, "chief-of-staff")], threads: [thread("chief-of-staff", pending("req-1"))] });
      await pipeline.flush();
      assert.deepEqual(pipeline.queued(), ["request:req-1"], "kept for a retry");
      await pipeline.flush();
      assert.equal(attempts.length, 1, "not before its retry time");
      clock += 31_000;
      await pipeline.flush();
      assert.equal(attempts.length, 2);
      assert.deepEqual(pipeline.queued(), [], "a 401 is not retried");
    } finally {
      machine.cleanup();
    }
  });
});

// ---- the supervisor's notifier --------------------------------------------------------------

describe("notifier (supervisor side)", () => {
  function fakeWorker() {
    const worker = new EventEmitter();
    worker.messages = [];
    worker.send = (message) => worker.messages.push(message);
    worker.kill = () => setImmediate(() => worker.emit("exit", 0, "SIGTERM"));
    return worker;
  }

  it("runs no worker and mints no session until push is on; hands the token over IPC; revokes on stop", async () => {
    const machine = botMachine();
    try {
      writeNotifications(machine.paths, normalizeConfig({ enabled: false, topic: "openbots-test" }), undefined);
      const commands = [];
      const workers = [];
      const cli = async (_t3, args) => {
        commands.push(args.join(" "));
        if (args[2] === "issue") return 'log line\n{"token":"t3-secret","sessionId":"s-new","expiresAt":"2026-10-15T12:00:00Z","scopes":["orchestration:read"]}';
        if (args[2] === "list") return JSON.stringify([{ sessionId: "s-old", client: { label: NOTIFIER_LABEL } }, { sessionId: "s-user", client: { label: "bot-web" } }]);
        return "";
      };
      fs.mkdirSync(machine.layout.runDir, { recursive: true });
      const notifier = createNotifier({
        paths: machine.paths,
        t3: { command: "t3", env: {}, home: machine.layout.t3Home },
        t3Url: "http://127.0.0.1:4773",
        logFile: path.join(machine.root, "notifier.log"),
        runDir: machine.layout.runDir,
        cli,
        spawnWorker: () => {
          const worker = fakeWorker();
          workers.push(worker);
          return worker;
        },
      });
      notifier.reload();
      assert.equal(workers.length, 0);
      assert.equal(commands.length, 0);
      assert.equal(notifier.status().state, "off");
      writeNotifications(machine.paths, normalizeConfig({ enabled: true, topic: "openbots-test" }), undefined);
      notifier.reload();
      assert.equal(workers.length, 1);
      const workerConfig = JSON.parse(fs.readFileSync(path.join(machine.layout.runDir, "notifier.json"), "utf8"));
      assert.equal(workerConfig.t3Url, "http://127.0.0.1:4773");
      assert.equal(JSON.stringify(workerConfig).includes("t3-secret"), false);
      assert.equal(fs.statSync(path.join(machine.layout.runDir, "notifier.json")).mode & 0o777, 0o600);
      workers[0].emit("message", { type: "need-token" });
      await new Promise((resolve) => setTimeout(resolve, 20));
      // The worker asks for its token at start: it gets the current presence too (phase 2).
      assert.deepEqual(workers[0].messages, [{ type: "presence", watching: [] }, { type: "token", token: "t3-secret", expiresAt: "2026-10-15T12:00:00Z", serverPids: [] }]);
      notifier.presence([{ slug: "chief-of-staff", until: 9 }]);
      assert.deepEqual(workers[0].messages.at(-1), { type: "presence", watching: [{ slug: "chief-of-staff", until: 9 }] });
      assert.ok(commands.some((command) => command === "auth session revoke s-old"), "a leftover notifier session is revoked");
      assert.ok(!commands.some((command) => command.includes("s-user")), "other sessions are never touched");
      assert.ok(commands.some((command) => command.startsWith("auth session issue --json --ttl 24h --label openbots-notifier --scope orchestration:read")));
      notifier.reload();
      assert.deepEqual(workers[0].messages.at(-1), { type: "reload" });
      writeNotifications(machine.paths, normalizeConfig({ enabled: false, topic: "openbots-test" }), undefined);
      notifier.reload();
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.deepEqual(workers[0].messages.at(-1), { type: "stop" });
      assert.ok(commands.includes("auth session revoke s-new"));
      assert.equal(notifier.status().state, "off");
    } finally {
      machine.cleanup();
    }
  });

  it("stop() resolves only once its session's revoke has finished (the launcher waits for it before it exits)", async () => {
    const machine = botMachine();
    try {
      writeNotifications(machine.paths, normalizeConfig({ enabled: true, topic: "openbots-test" }), undefined);
      let finishRevoke = null;
      let revokedAt = null;
      const cli = async (_t3, args) => {
        if (args[2] === "issue") return '{"token":"t3-secret","sessionId":"s-new","expiresAt":"2026-10-15T12:00:00Z","scopes":["orchestration:read"]}';
        if (args[2] === "list") return "[]";
        if (args[2] === "revoke" && args[3] === "s-new") {
          await new Promise((resolve) => (finishRevoke = resolve));
          revokedAt = Date.now();
        }
        return "";
      };
      fs.mkdirSync(machine.layout.runDir, { recursive: true });
      const workers = [];
      const notifier = createNotifier({ paths: machine.paths, t3: { command: "t3", env: {}, home: machine.layout.t3Home }, t3Url: "http://127.0.0.1:4773", logFile: path.join(machine.root, "notifier.log"), runDir: machine.layout.runDir, cli, spawnWorker: () => {
        const worker = fakeWorker();
        workers.push(worker);
        return worker;
      } });
      notifier.reload();
      workers[0].emit("message", { type: "need-token" });
      await new Promise((resolve) => setTimeout(resolve, 20));
      let stopped = false;
      const stopping = Promise.resolve(notifier.stop()).then(() => (stopped = true));
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal(typeof finishRevoke, "function", "the revoke started");
      assert.equal(stopped, false, "stop() resolved while its revoke still ran");
      finishRevoke();
      await stopping;
      assert.ok(revokedAt !== null && Date.now() >= revokedAt);
    } finally {
      machine.cleanup();
    }
  });

  it("hands the worker's card closures to the channels, checked field by field (research 28 §5 item 2)", async () => {
    const machine = botMachine();
    try {
      writeNotifications(machine.paths, normalizeConfig({ enabled: true, topic: "openbots-test" }), undefined);
      fs.mkdirSync(machine.layout.runDir, { recursive: true });
      const closed = [];
      const workers = [];
      const notifier = createNotifier({
        paths: machine.paths,
        t3: { command: "t3", env: {}, home: machine.layout.t3Home },
        t3Url: "http://127.0.0.1:4773",
        logFile: path.join(machine.root, "notifier.log"),
        runDir: machine.layout.runDir,
        cli: async () => "[]",
        spawnWorker: () => {
          const worker = fakeWorker();
          workers.push(worker);
          return worker;
        },
        channelSink: { state: () => ({ on: true, privacy: "title-only" }), push: async () => true, closed: async (event) => closed.push(event) },
      });
      notifier.reload();
      workers[0].emit("message", { type: "channel-closed", event: { kind: "request-answered", requestId: "req-1", threadId: "t-cos", slug: "chief-of-staff", botName: "Chief of Staff", answeredFrom: "app", how: null, at: 5, extra: "dropped" } });
      workers[0].emit("message", { type: "channel-closed", event: { kind: "something-else", requestId: "req-2", threadId: "t", slug: "x" } });
      workers[0].emit("message", { type: "channel-closed", event: { kind: "stale-request", requestId: "req-3", threadId: "t-cos", slug: "chief-of-staff", answeredFrom: "slack", how: "run-ended", at: 6 } });
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.deepEqual(closed, [
        { kind: "request-answered", requestId: "req-1", threadId: "t-cos", slug: "chief-of-staff", botName: "Chief of Staff", answeredFrom: "app", how: null, at: 5 },
        { kind: "stale-request", requestId: "req-3", threadId: "t-cos", slug: "chief-of-staff", botName: "chief-of-staff", answeredFrom: null, how: "run-ended", at: 6 },
      ]);
      notifier.stop?.();
    } finally {
      machine.cleanup();
    }
  });

  it("answers need-token only while this install's server holds the port: another program there gets nothing and the session is revoked (review of fix/cli-polish)", async () => {
    const machine = botMachine();
    try {
      writeNotifications(machine.paths, normalizeConfig({ enabled: true, topic: "openbots-test" }), undefined);
      const commands = [];
      const workers = [];
      let minted = 0;
      const cli = async (_t3, args) => {
        commands.push(args.join(" "));
        if (args[2] === "issue") {
          minted += 1;
          return JSON.stringify({ token: `bearer-${minted}`, sessionId: `s-${minted}`, expiresAt: "2099-01-01T00:00:00Z", scopes: ["orchestration:read"] });
        }
        if (args[2] === "list") return "[]";
        return "";
      };
      let verdict = { ok: false, exposed: false, reason: "nothing listens on 127.0.0.1:4773" };
      fs.mkdirSync(machine.layout.runDir, { recursive: true });
      const notifier = createNotifier({
        paths: machine.paths,
        t3: { command: "t3", env: {}, home: machine.layout.t3Home },
        t3Url: "http://127.0.0.1:4773",
        logFile: path.join(machine.root, "notifier.log"),
        runDir: machine.layout.runDir,
        cli,
        guard: { check: () => verdict },
        guardRetryMs: 20,
        spawnWorker: () => {
          const worker = fakeWorker();
          workers.push(worker);
          return worker;
        },
      });
      notifier.reload();
      const tokens = () => workers[0].messages.filter((message) => message.type === "token").map((message) => message.token);
      // Four of the guard's retries (guardRetryMs), for what must not happen in them.
      const settle = () => new Promise((resolve) => setTimeout(resolve, 80));
      // The server isn't up yet: nothing is minted or handed out, and it keeps asking the guard.
      workers[0].emit("message", { type: "need-token", reason: "start" });
      await settle();
      assert.deepEqual(tokens(), []);
      assert.equal(minted, 0);
      // It is now: one session, handed out once even though the retries piled up.
      verdict = { ok: true, exposed: false, reason: null };
      await until("the first token is handed out", () => tokens().length > 0);
      await settle();
      assert.deepEqual(tokens(), ["bearer-1"]);
      // A lost connection asks again: the same session, checked again.
      workers[0].emit("message", { type: "need-token", reason: "reconnect" });
      await until("the token is handed out again", () => tokens().length > 1);
      assert.deepEqual(tokens(), ["bearer-1", "bearer-1"]);
      assert.equal(minted, 1);
      // Another program took the port: nothing is sent, and the session it may have seen is revoked.
      // (`doubt`: nobody was seen there, and another account's program could not have been: the same.)
      verdict = { ok: false, exposed: false, doubt: true, reason: "no program of this account listens on 127.0.0.1:4773, and another account's can't be seen here" };
      workers[0].emit("message", { type: "need-token", reason: "reconnect" });
      await until("the exposed session is revoked", () => commands.includes("auth session revoke s-1"));
      await settle();
      assert.deepEqual(tokens(), ["bearer-1", "bearer-1"]);
      // This install's server is back: a new session, never the revoked one.
      verdict = { ok: true, exposed: false, reason: null };
      await until("a new session's token is handed out", () => tokens().length > 2);
      assert.deepEqual(tokens(), ["bearer-1", "bearer-1", "bearer-2"]);
      // The server refused it, or it ends soon: a new one.
      workers[0].emit("message", { type: "need-token", reason: "rejected" });
      await until("a token replaces the refused one", () => tokens().length > 3);
      assert.equal(tokens().at(-1), "bearer-3");
      // The server ended, and nobody has looked at its port since: the session goes all the same.
      notifier.serverEnded();
      await settle();
      assert.ok(commands.includes("auth session revoke s-3"), "revoked as the server ended");
      workers[0].emit("message", { type: "need-token", reason: "reconnect" });
      await settle();
      assert.equal(tokens().at(-1), "bearer-4");
      writeNotifications(machine.paths, normalizeConfig({ enabled: false, topic: "openbots-test" }), undefined);
      notifier.reload();
    } finally {
      machine.cleanup();
    }
  });

  it("forwards the limits worker's pauses to the running worker, without routine titles; nothing while push is off", async () => {
    const machine = botMachine();
    try {
      const listeners = new Set();
      const limitEvents = (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      };
      const emit = (event) => {
        for (const listener of listeners) listener(event);
      };
      const ruleListeners = new Set();
      const ruleEvents = (listener) => {
        ruleListeners.add(listener);
        return () => ruleListeners.delete(listener);
      };
      const workers = [];
      fs.mkdirSync(machine.layout.runDir, { recursive: true });
      writeNotifications(machine.paths, normalizeConfig({ enabled: false, topic: "openbots-test" }), undefined);
      const notifier = createNotifier({
        paths: machine.paths,
        t3: { command: "t3", env: {}, home: machine.layout.t3Home },
        t3Url: "http://127.0.0.1:4773",
        logFile: path.join(machine.root, "notifier.log"),
        runDir: machine.layout.runDir,
        cli: async () => "[]",
        limitEvents,
        ruleEvents,
        spawnWorker: () => {
          const worker = fakeWorker();
          workers.push(worker);
          return worker;
        },
      });
      const pause = { botId: "chief-of-staff", key: "2026-10-14:runs", type: "paused", at: "2026-10-14T12:00:00Z", metric: "runs", count: 48, cap: 48, routines: ["Secret routine"], text: "Paused automatic work: 48 runs today (Secret routine)" };
      emit(pause);
      assert.equal(workers.length, 0, "push is off: no worker, nothing to hand it to");
      writeNotifications(machine.paths, normalizeConfig({ enabled: true, topic: "openbots-test" }), undefined);
      notifier.reload();
      emit(pause);
      emit({ ...pause, type: "resumed", reason: "midnight" });
      assert.deepEqual(workers[0].messages, [{ type: "limit-event", event: { botId: "chief-of-staff", key: "2026-10-14:runs", type: "paused", at: "2026-10-14T12:00:00Z", metric: "runs", count: 48 } }]);
      // The model guard's pause (QA-2 B3 review): its model id, never the routine's title.
      emit({ botId: "chief-of-staff", key: "model:task-1:claude-opus-4-1", type: "model-paused", at: "2026-10-14T12:00:30Z", routineId: "task-1", model: "claude-opus-4-1", text: "A routine of chief-of-staff is paused: claude-opus-4-1 isn't available on this computer." });
      assert.deepEqual(workers[0].messages.at(-1), { type: "limit-event", event: { botId: "chief-of-staff", key: "model:task-1:claude-opus-4-1", type: "model-paused", at: "2026-10-14T12:00:30Z", model: "claude-opus-4-1" } });
      // A saved rule's send in a routine goes to the worker too, with only what a push may say.
      for (const listener of ruleListeners) listener({ type: "rule-sent", botId: "chief-of-staff", ruleId: "r_0000000000000001", threadId: "thread-1", requestId: "req-9", at: "2026-10-14T12:01:00Z", detail: "Sent a message" });
      assert.deepEqual(workers[0].messages.at(-1), { type: "rule-event", event: { botId: "chief-of-staff", type: "rule-sent", requestId: "req-9", at: "2026-10-14T12:01:00Z", detail: "Sent a message" } });
      notifier.stop();
      assert.equal(listeners.size, 0, "stop unsubscribes");
      assert.equal(ruleListeners.size, 0, "stop unsubscribes the rules events too");
    } finally {
      machine.cleanup();
    }
  });
});
