// Each browser on this computer holds a launcher token of its own (control/browsers.mjs), so
// "Sign out others" and a row's Sign out really end that browser's access, across restarts; the
// old shared token only swaps itself for a browser's own, and only until it is ended.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { createBearerLimiter } from "../src/control/bearerLimit.mjs";
import { BROWSERS_FILE, browserLabel, createBrowsers, LEGACY_MS, UNSEEN_DROP_MS } from "../src/control/browsers.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { guardBearer, readGuardToken } from "../src/control/t3Guard/api.mjs";
import { createTickets } from "../src/control/tickets.mjs";
import { addAllowedOrigins, ensureControlToken, readControlToken } from "../src/control/token.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";

const WEB = "http://127.0.0.1:5174";
const OTHER_WEB = "http://127.0.0.1:5175";
const CHROME = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const FIREFOX = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14.0; rv:140.0) Gecko/20100101 Firefox/140.0";
const json = { "content-type": "application/json" };

function request(port, { method = "GET", url, headers = {}, body } = {}) {
  const payload = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const length = payload === undefined ? {} : { "content-length": Buffer.byteLength(payload) };
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, ...length, ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        let parsed = null;
        try {
          parsed = raw.length > 0 && String(res.headers["content-type"]).includes("json") ? JSON.parse(raw) : null;
        } catch {
          parsed = null;
        }
        resolve({ status: res.statusCode, headers: res.headers, json: parsed });
      });
    });
    req.on("error", reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

/** A scratch install: a control dir whose token file may predate per-browser tokens (`oldToken`). */
function install(prefix, { oldToken = null } = {}) {
  const root = fs.realpathSync(scratchDir(prefix));
  const state = path.join(root, "opne-bots-dev");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  const paths = controlPaths(layout, { home: root });
  if (oldToken !== null) {
    fs.mkdirSync(paths.controlDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(paths.controlDir, "token"), `${oldToken}\n`, { mode: 0o600 });
  }
  return { root, layout, paths };
}

/** A route key's path with every parameter filled ("GET /v1/bots/:bot/rules" → "/v1/bots/x/rules"). */
const sample = (key) => {
  const [method, pattern] = key.split(" ");
  return { method, url: pattern.split("/").map((part) => (part.startsWith(":") ? "x" : part)).join("/") };
};

describe("each browser's own launcher token", () => {
  let box;
  let server;
  let port;
  let master;
  let clock = Date.parse("2026-12-13T10:00:00Z");
  const now = () => clock;
  const start = async (options = {}) => {
    const started = await startControlServer({
      port: 0,
      paths: box.paths,
      launcherVersion: "0.0.1",
      t3Version: "test",
      dev: true,
      ensureOnStart: false,
      tickets: createTickets({ now }),
      browsers: createBrowsers({ controlDir: box.paths.controlDir, now }),
      // Walking the route table makes hundreds of wrong tries: the limit has its own test below.
      bearerLimiter: createBearerLimiter({ limit: 100_000, now }),
      ...options,
    });
    return { started, port: started.address().port };
  };
  const pairBrowser = async ({ origin = WEB, agent = CHROME } = {}) => {
    const minted = await request(port, { method: "POST", url: "/v1/pairing/tickets", headers: { authorization: `Bearer ${master}`, ...json }, body: {} });
    assert.equal(minted.status, 200);
    const redeemed = await request(port, { method: "POST", url: "/v1/pairing/redeem", headers: { ...json, origin, "user-agent": agent }, body: { ticket: minted.json.ticket } });
    assert.equal(redeemed.status, 200);
    return { token: redeemed.json.controlToken, browser: redeemed.json.browser, browserId: minted.json.browserId, origin };
  };
  const as = (client, init) => request(port, { ...init, headers: { authorization: `Bearer ${client.token}`, origin: client.origin, ...(init.headers ?? {}) } });

  before(async () => {
    box = install("openbots-browsers-");
    ensureControlToken(box.paths.controlDir, { now });
    addAllowedOrigins(box.paths.controlDir, [WEB, OTHER_WEB]);
    master = readControlToken(box.paths.controlDir);
    ({ started: server, port } = await start());
  });
  after(() => server?.close());

  it("a pairing link's ticket becomes that browser's own token, never the master token, stored only as a hash", async () => {
    const a = await pairBrowser();
    assert.match(a.token, /^obb_brw_[0-9a-f]{16}\.[A-Za-z0-9_-]{43}$/);
    assert.notEqual(a.token, master);
    assert.ok(!a.token.includes(master));
    assert.equal(a.browser.id, a.browserId, "the ticket named the browser its server pairing is labelled with");
    assert.equal(a.browser.label, "Chrome on Linux");
    assert.equal((await as(a, { url: "/v1/health" })).status, 200);
    const stored = fs.readFileSync(path.join(box.paths.controlDir, BROWSERS_FILE), "utf8");
    assert.ok(!stored.includes(a.token.split(".")[1]), "only the secret's hash is kept");
    assert.equal(fs.statSync(path.join(box.paths.controlDir, BROWSERS_FILE)).mode & 0o777, 0o600);
  });

  it("a browser's token works only from the Origin it was redeemed from, and only on this computer's loopback", async () => {
    const a = await pairBrowser();
    assert.equal((await as(a, { url: "/v1/health", headers: { origin: OTHER_WEB } })).status, 401);
    assert.equal((await request(port, { url: "/v1/health", headers: { authorization: `Bearer ${a.token}` } })).status, 401, "no Origin is another caller");
    assert.equal((await as(a, { url: "/v1/health" })).status, 200);
  });

  it("Settings lists each browser by its device and last use; never a token", async () => {
    const a = await pairBrowser();
    await pairBrowser({ agent: FIREFOX });
    const listed = await as(a, { url: "/v1/browsers" });
    assert.equal(listed.status, 200);
    const mine = listed.json.browsers.find((entry) => entry.id === a.browser.id);
    assert.equal(mine.current, true);
    assert.ok(listed.json.browsers.some((entry) => entry.label === "Firefox on macOS" && entry.current === false));
    assert.ok(listed.json.browsers.every((entry) => typeof entry.lastSeenAt === "string" && !("tokenHash" in entry)));
  });

  it("Sign out others refuses the other browser on every route; this one is unaffected; a restart keeps it", async () => {
    const a = await pairBrowser();
    const b = await pairBrowser({ agent: FIREFOX });
    assert.equal((await as(a, { url: "/v1/bots-provider" })).status, 200, "A works before");
    const out = await as(b, { method: "DELETE", url: "/v1/browsers" });
    assert.equal(out.status, 200);
    assert.ok(out.json.revoked >= 1);
    const walk = async (client) => {
      const answers = [];
      for (const key of server.routeKeys()) {
        const { method, url } = sample(key);
        const answer = await as(client, { method, url, headers: method === "GET" || method === "DELETE" ? {} : json, ...(method === "GET" || method === "DELETE" ? {} : { body: {} }) });
        answers.push([key, answer.status]);
      }
      return answers;
    };
    const refused = await walk(a);
    assert.ok(refused.length > 100, `the route table has ${refused.length} routes`);
    assert.deepEqual(refused.filter(([, status]) => status !== 401), [], "every route refuses the signed-out browser");
    // The other browser is unaffected.
    for (const url of ["/v1/health", "/v1/bots-provider", "/v1/browsers", "/v1/devices/self"]) assert.equal((await as(b, { url })).status, 200, url);
    const listed = await as(b, { url: "/v1/browsers" });
    assert.deepEqual(listed.json.browsers.map((entry) => entry.id), [b.browser.id]);
    // The computer's own token (the CLI) still works.
    assert.equal((await request(port, { url: "/v1/health", headers: { authorization: `Bearer ${master}` } })).status, 200);
    // A restart reads the same file: A stays out, B stays in.
    server.close();
    ({ started: server, port } = await start());
    assert.equal((await as(a, { url: "/v1/health" })).status, 401);
    assert.equal((await as(b, { url: "/v1/health" })).status, 200);
  });

  it("one browser's Sign out ends that one alone; this browser can sign itself out", async () => {
    const a = await pairBrowser();
    const b = await pairBrowser();
    const c = await pairBrowser();
    assert.equal((await as(a, { method: "DELETE", url: `/v1/browsers/${b.browser.id}` })).status, 200);
    assert.equal((await as(b, { url: "/v1/health" })).status, 401);
    assert.equal((await as(c, { url: "/v1/health" })).status, 200);
    assert.equal((await as(a, { method: "DELETE", url: `/v1/browsers/${b.browser.id}` })).status, 404);
    assert.equal((await as(c, { method: "DELETE", url: "/v1/browsers/self" })).status, 200);
    assert.equal((await as(c, { url: "/v1/health" })).status, 401);
    assert.equal((await as(a, { url: "/v1/health" })).status, 200);
  });

  it("Sign out others voids a link nobody used yet: it signs no browser in afterwards", async () => {
    const mint = () => request(port, { method: "POST", url: "/v1/pairing/tickets", headers: { authorization: `Bearer ${master}`, ...json }, body: {} });
    const redeem = (ticket) => request(port, { method: "POST", url: "/v1/pairing/redeem", headers: { ...json, origin: WEB, "user-agent": CHROME }, body: { ticket } });
    const a = await pairBrowser();
    const before = await mint();
    assert.equal((await as(a, { method: "DELETE", url: "/v1/browsers" })).status, 200);
    const late = await redeem(before.json.ticket);
    assert.equal(late.status, 410);
    assert.equal(late.json.code, "ticket_expired");
    assert.equal((await redeem((await mint()).json.ticket)).status, 200, "a link made afterwards works");
  });

  it("a signed-out browser's open stream ends", async () => {
    const a = await pairBrowser();
    const b = await pairBrowser();
    const ended = new Promise((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port, method: "GET", path: "/v1/stream?topic=/v1/health", headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${a.token}`, origin: WEB } }, (res) => {
        assert.equal(res.statusCode, 200);
        res.once("data", () => void as(b, { method: "DELETE", url: `/v1/browsers/${a.browser.id}` }));
        res.on("end", resolve);
        res.resume();
      });
      req.on("error", reject);
      req.end();
    });
    await ended;
  });

  it("a browser whose dates can't be read opens nothing, the same as one unseen for 60 days (fails closed)", async () => {
    const odd = await pairBrowser({ agent: FIREFOX });
    assert.equal((await as(odd, { url: "/v1/health" })).status, 200);
    const file = path.join(box.paths.controlDir, BROWSERS_FILE);
    const edit = (change) => {
      const stored = JSON.parse(fs.readFileSync(file, "utf8"));
      assert.ok(stored.browsers.some((entry) => entry.id === odd.browser.id), "its record is in the file");
      fs.writeFileSync(file, JSON.stringify({ ...stored, browsers: stored.browsers.map((entry) => (entry.id === odd.browser.id ? change(entry) : entry)) }), { mode: 0o600 });
    };
    edit((entry) => ({ ...entry, lastSeenAt: "garbage", createdAt: "also garbage" }));
    assert.equal((await as(odd, { url: "/v1/health" })).status, 401, "an unreadable last-seen date is never seen");
    edit(({ lastSeenAt: _gone, ...entry }) => ({ ...entry, createdAt: "garbage" }));
    assert.equal((await as(odd, { url: "/v1/health" })).status, 401, "an unreadable creation date with no last-seen");
    const listed = await as(await pairBrowser(), { url: "/v1/browsers" });
    assert.ok(!listed.json.browsers.some((entry) => entry.id === odd.browser.id), "and it is not listed");
  });

  // Last in this block: it moves the shared clock two months on.
  it("a key lasts while its browser is used; one unseen for 60 days opens nothing, though no write has dropped it yet", async () => {
    const DAY = 24 * 3_600_000;
    const used = await pairBrowser();
    const idleShort = await pairBrowser({ agent: FIREFOX });
    const idleLong = await pairBrowser({ agent: FIREFOX });
    clock += 29 * DAY;
    assert.equal((await as(used, { url: "/v1/health" })).status, 200, "29 days old");
    clock += 2 * DAY;
    assert.equal((await as(used, { url: "/v1/health" })).status, 200, "31 days old: the server's 30-day session is not this key's");
    clock += 28 * DAY;
    assert.equal((await as(idleShort, { url: "/v1/health" })).status, 200, "59 days unseen still opens");
    clock += UNSEEN_DROP_MS - 59 * DAY + 60_000;
    assert.equal((await as(used, { url: "/v1/health" })).status, 200, "used on day 31: still in");
    assert.equal((await as(idleLong, { url: "/v1/health" })).status, 401, "60 days unseen: refused");
    assert.equal((await as(idleLong, { url: "/v1/browsers" })).status, 401, "on every route");
    const listed = await as(used, { url: "/v1/browsers" });
    assert.ok(!listed.json.browsers.some((entry) => entry.id === idleLong.browser.id), "and no longer listed");
    clock += 90 * DAY;
    assert.equal((await as(idleShort, { url: "/v1/health" })).status, 401, "a year on, the same");
  });
});

describe("the old shared token after an upgrade", () => {
  let box;
  let server;
  let port;
  let clock = Date.parse("2026-12-13T10:00:00Z");
  const now = () => clock;
  const OLD = "o".repeat(43);

  before(async () => {
    box = install("openbots-browsers-up-", { oldToken: OLD });
    ensureControlToken(box.paths.controlDir, { now });
    addAllowedOrigins(box.paths.controlDir, [WEB, OTHER_WEB]);
    server = await startControlServer({ port: 0, paths: box.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, browsers: createBrowsers({ controlDir: box.paths.controlDir, now }), bearerLimiter: createBearerLimiter({ now }) });
    port = server.address().port;
  });
  after(() => server?.close());

  const upgrade = (token, origin = WEB) => request(port, { method: "POST", url: "/v1/browsers/upgrade", headers: { ...json, origin, authorization: `Bearer ${token}`, "user-agent": CHROME }, body: {} });

  it("the first start replaces the master token; the old one opens no route", async () => {
    const fresh = readControlToken(box.paths.controlDir);
    assert.notEqual(fresh, OLD, "the master token was replaced");
    ensureControlToken(box.paths.controlDir, { now });
    assert.equal(readControlToken(box.paths.controlDir), fresh, "only once");
    const refused = await request(port, { url: "/v1/bots-provider", headers: { authorization: `Bearer ${OLD}`, origin: WEB } });
    assert.equal(refused.status, 401);
    assert.equal(refused.json.code, "token_replaced");
    assert.equal((await request(port, { url: "/v1/health", headers: { authorization: `Bearer ${OLD}` } })).status, 401, "nor from the command line");
  });

  it("keeps the current browser signed in with its own token, and after Sign out others nothing else", async () => {
    const current = await upgrade(OLD);
    assert.equal(current.status, 200);
    assert.match(current.json.controlToken, /^obb_/);
    const mine = { token: current.json.controlToken, origin: WEB };
    const call = (url, init = {}) => request(port, { url, ...init, headers: { authorization: `Bearer ${mine.token}`, origin: mine.origin, ...(init.headers ?? {}) } });
    assert.equal((await call("/v1/bots-provider")).status, 200);
    // The owner signs the others out: the old token is ended for good.
    const out = await call("/v1/browsers", { method: "DELETE" });
    assert.equal(out.status, 200);
    assert.equal(out.json.legacyEnded, true);
    const late = await upgrade(OLD, OTHER_WEB);
    assert.equal(late.status, 401, "another browser still holding the old token can't swap it any more");
    assert.equal(late.json.code, "upgrade_refused");
    assert.equal((await call("/v1/bots-provider")).status, 200, "the current browser stays signed in");
    // A signed-out tab that keeps trying its ended old token locks only the swap, never the computer's own token.
    for (let index = 0; index < 12; index += 1) await upgrade(OLD, OTHER_WEB);
    assert.equal((await upgrade(OLD, OTHER_WEB)).status, 429);
    assert.equal((await request(port, { url: "/v1/health", headers: { authorization: `Bearer ${readControlToken(box.paths.controlDir)}` } })).status, 200);
    const listed = await call("/v1/browsers");
    assert.equal(listed.json.browsers.length, 1);
    assert.equal(listed.json.legacyUntil, null);
  });

  it("the old token stops swapping by itself after its time, and a wrong one never swaps", async () => {
    const other = install("openbots-browsers-late-", { oldToken: OLD });
    ensureControlToken(other.paths.controlDir, { now });
    const registry = createBrowsers({ controlDir: other.paths.controlDir, now });
    assert.ok(registry.legacyUntil());
    assert.equal(registry.upgrade("x".repeat(43), { agent: CHROME, origin: WEB }), null);
    clock += LEGACY_MS;
    assert.equal(registry.upgrade(OLD, { agent: CHROME, origin: WEB }), null);
    assert.equal(registry.legacyUntil(), null);
  });

  it("a fresh install has no old token to carry over", () => {
    const fresh = install("openbots-browsers-fresh-");
    ensureControlToken(fresh.paths.controlDir, { now });
    assert.equal(createBrowsers({ controlDir: fresh.paths.controlDir, now }).legacyUntil(), null);
  });
});

describe("a guess at a credential is slowed", () => {
  it("a tab that keeps calling with the ended old shared token never locks out the computer's own token", async () => {
    const old = "o".repeat(43);
    const box = install("openbots-browsers-ended-", { oldToken: old });
    let clock = Date.parse("2026-12-13T10:00:00Z");
    const now = () => clock;
    ensureControlToken(box.paths.controlDir, { now });
    addAllowedOrigins(box.paths.controlDir, [WEB]);
    const master = readControlToken(box.paths.controlDir);
    const server = await startControlServer({ port: 0, paths: box.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, tickets: createTickets({ now }), browsers: createBrowsers({ controlDir: box.paths.controlDir, now }), bearerLimiter: createBearerLimiter({ now }) });
    const port = server.address().port;
    try {
      const stale = () => request(port, { url: "/v1/health", headers: { authorization: `Bearer ${old}`, origin: WEB } });
      const own = () => request(port, { url: "/v1/health", headers: { authorization: `Bearer ${master}` } });
      assert.equal((await request(port, { method: "DELETE", url: "/v1/browsers", headers: { authorization: `Bearer ${master}` } })).status, 200);
      const seen = [];
      for (let index = 0; index < 30; index += 1) seen.push((await stale()).status);
      assert.ok(seen.every((status) => status === 401 || status === 429), `the ended token is refused every time (${seen.join(",")})`);
      assert.equal(seen.at(-1), 429, "and unchecked once it has used up its tries");
      assert.equal((await own()).status, 200, "the computer's own token still works at once, not a minute later");
    } finally {
      server.close();
    }
  });

  it("after the limit, a browser's bucket refuses even its right token unchecked until the window moves on; others are unaffected", async () => {
    const box = install("openbots-browsers-limit-");
    let clock = Date.parse("2026-12-13T10:00:00Z");
    const now = () => clock;
    ensureControlToken(box.paths.controlDir, { now });
    addAllowedOrigins(box.paths.controlDir, [WEB]);
    const master = readControlToken(box.paths.controlDir);
    const server = await startControlServer({ port: 0, paths: box.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, tickets: createTickets({ now }), browsers: createBrowsers({ controlDir: box.paths.controlDir, now }), bearerLimiter: createBearerLimiter({ limit: 3, windowMs: 60_000, now }) });
    const port = server.address().port;
    try {
      const pair = async () => {
        const minted = await request(port, { method: "POST", url: "/v1/pairing/tickets", headers: { authorization: `Bearer ${master}`, ...json }, body: {} });
        return (await request(port, { method: "POST", url: "/v1/pairing/redeem", headers: { ...json, origin: WEB, "user-agent": CHROME }, body: { ticket: minted.json.ticket } })).json.controlToken;
      };
      const a = await pair();
      const b = await pair();
      const call = (token) => request(port, { url: "/v1/health", headers: { authorization: `Bearer ${token}`, origin: WEB } });
      const guess = `${a.split(".")[0]}.${"A".repeat(43)}`;
      assert.deepEqual([(await call(guess)).status, (await call(guess)).status, (await call(guess)).status], [401, 401, 401]);
      const limited = await call(guess);
      assert.equal(limited.status, 429);
      assert.equal(limited.json.code, "rate_limited");
      assert.ok(Number(limited.headers["retry-after"]) > 0);
      assert.equal((await call(a)).status, 429, "unchecked: a guess can't tell a right secret from a wrong one now");
      assert.equal((await call(b)).status, 200, "another browser is unaffected");
      assert.equal((await request(port, { url: "/v1/health", headers: { authorization: `Bearer ${master}` } })).status, 200, "and so is the computer's own token");
      clock += 60_001;
      assert.equal((await call(a)).status, 200, "the window moved on");
      // A signed-out browser that keeps calling with its old token locks nothing (e2e: its page polls on).
      assert.equal((await request(port, { method: "DELETE", url: `/v1/browsers/${b.split(".")[0].slice(4)}`, headers: { authorization: `Bearer ${master}` } })).status, 200);
      for (let index = 0; index < 20; index += 1) assert.equal((await call(b)).status, 401, "a gone browser's token is a plain 401, never a 429");
      assert.equal((await request(port, { url: "/v1/health", headers: { authorization: `Bearer ${master}` } })).status, 200, "and the computer's own token still works");
      // Guesses at the master token (or anything else) share one bucket; a request without a bearer never counts.
      for (let index = 0; index < 5; index += 1) assert.equal((await request(port, { url: "/v1/health" })).status, 401);
      assert.equal((await request(port, { url: "/v1/health", headers: { authorization: `Bearer ${master}` } })).status, 200);
      const junk = () => request(port, { url: "/v1/health", headers: { authorization: `Bearer ${"m".repeat(43)}` } });
      for (let index = 0; index < 3; index += 1) assert.equal((await junk()).status, 401);
      assert.equal((await junk()).status, 429, "a wrong one is refused unchecked once the shared bucket is full");
      // The computer's own token and the guard's are never locked out by someone else's wrong tries:
      // the CLI keeps working, and the guard's hook (which fails closed) keeps answering Bots' tool calls.
      assert.equal((await request(port, { url: "/v1/health", headers: { authorization: `Bearer ${master}` } })).status, 200, "the right master token is taken while the shared bucket is full");
      const guard = await request(port, { url: "/v1/health", headers: { authorization: `Bearer ${guardBearer(readGuardToken(box.paths.controlDir))}` } });
      assert.equal(guard.status, 403, "the guard's token is taken too (and health is outside its one scope)");
    } finally {
      server.close();
    }
  });

  it("names a browser by its browser and system", () => {
    assert.equal(browserLabel(CHROME), "Chrome on Linux");
    assert.equal(browserLabel(FIREFOX), "Firefox on macOS");
    assert.equal(browserLabel("Mozilla/5.0 (Macintosh) AppleWebKit Electron/40.0 Chrome/140 Safari/537.36"), "OpenBots app on macOS");
    assert.equal(browserLabel(undefined), "Browser");
  });
});
