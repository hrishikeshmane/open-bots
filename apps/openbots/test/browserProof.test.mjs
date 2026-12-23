// A page asks the launcher who holds the server's port before it sends the server anything
// (control/browserProof.mjs). The page's side is bot-kit's own (control/serverProof.ts), run here
// against the real launcher API: the two must agree on every byte that is signed.
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { askServerPort } from "../../../packages/bot-kit/src/control/serverProof.ts";
import { ALL_PROOFS_PER_MINUTE, ANSWERS, answerProof, PROOF_PATH, PROOFS_PER_MINUTE, proofKey, proofOf, serverAnswer, sharedLook } from "../src/control/browserProof.mjs";
import { BROWSERS_FILE, createBrowsers, ENDED_MS } from "../src/control/browsers.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { addAllowedOrigins, ensureControlToken } from "../src/control/token.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { turnRemoteOff, updateRemote } from "../src/remote/config.mjs";
import { createServerGuard } from "../src/serverGuard.mjs";
import { scratchDir } from "./scratch.mjs";

const WEB = "http://127.0.0.1:5174";
const OTHER_WEB = "http://127.0.0.1:5175";
const SERVER_PORT = 4999;
const NONCE = "n".repeat(43);

const root = fs.realpathSync(scratchDir("openbots-browser-proof-"));
const state = path.join(root, "opne-bots-dev");
fs.mkdirSync(state, { recursive: true });
const paths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } }), { home: root });
let clock = Date.now();
let holds = "yes";
let looks = 0;
let run = "run 1";
let server;
let port;
let browsers;
/** Two signed-in browsers: `{ id, token }`. */
let mine;
let other;
before(async () => {
  ensureControlToken(paths.controlDir);
  addAllowedOrigins(paths.controlDir, [WEB, OTHER_WEB]);
  browsers = createBrowsers({ controlDir: paths.controlDir, now: () => clock });
  const issue = (origin) => {
    const issued = browsers.issue({ agent: "Chrome/140 Linux", origin });
    return { id: issued.browser.id, token: issued.token };
  };
  mine = issue(WEB);
  other = issue(OTHER_WEB);
  server = await startControlServer({ port: 0, paths, launcherVersion: "test", t3Version: "test", dev: true, ensureOnStart: false, browsers, serverPort: { port: SERVER_PORT, look: () => ((looks += 1), holds), run: () => run } });
  port = server.address().port;
});
after(() => {
  server?.close();
  server?.closeAllConnections();
  fs.rmSync(root, { recursive: true, force: true });
});

/** One raw request to the launcher. */
const raw = (body, headers = {}, method = "POST") =>
  new Promise((resolve, reject) => {
    const payload = typeof body === "string" ? body : JSON.stringify(body);
    const request = http.request({ host: "127.0.0.1", port, method, path: PROOF_PATH, headers: { host: `127.0.0.1:${port}`, "content-type": "application/json", "content-length": Buffer.byteLength(payload), origin: WEB, ...headers } }, (response) => {
      let text = "";
      response.on("data", (chunk) => (text += chunk)).on("end", () => resolve({ status: response.statusCode, body: JSON.parse(text || "null"), headers: response.headers }));
    });
    request.on("error", reject);
    request.end(payload);
  });
/** The page's own question, its Origin put on as a browser does. `seen`: what went out. */
const ask = async (token, options) => (await askFully(token, options)).answer;
const askFully = (token, { origin = WEB, serverPort = SERVER_PORT, launcherPort = port, answer, seen, since } = {}) =>
  askServerPort({ launcherUrl: `http://127.0.0.1:${launcherPort}`, token, origin, serverPort, since }, async (url, init) => {
    seen?.push({ url: String(url), init });
    return answer ? answer(url, init) : fetch(url, { ...init, headers: { ...init.headers, origin } });
  });

describe("a page asks who holds the server's port, and gets an answer only its own launcher can give", () => {
  it("reads yes, no, taken as the launcher sees them now", async () => {
    for (const answer of ["yes", "no", "taken"]) {
      holds = answer;
      assert.equal(await ask(mine.token), answer);
    }
    holds = "yes";
  });

  it("the question carries the browser's id and a fresh nonce, never its key", async () => {
    const seen = [];
    await ask(mine.token, { seen });
    await ask(mine.token, { seen });
    const secret = mine.token.split(".")[1];
    for (const { url, init } of seen) {
      const sent = `${url} ${JSON.stringify(init)}`;
      assert.ok(!sent.includes(secret) && !sent.includes(crypto.createHash("sha256").update(secret).digest("hex")), sent);
      assert.ok(!/authorization/i.test(sent), sent);
      assert.deepEqual(Object.keys(JSON.parse(init.body)).sort(), ["id", "nonce"]);
    }
    assert.notEqual(JSON.parse(seen[0].init.body).nonce, JSON.parse(seen[1].init.body).nonce);
  });

  it("asked again with an earlier answer's mark: still only while the same server process runs", async () => {
    holds = "yes";
    const first = await askFully(mine.token);
    assert.equal(first.answer, "yes");
    const again = await askFully(mine.token, { since: first.since });
    assert.equal(again.answer, "still");
    // Later too, from either answer.
    assert.equal(await ask(mine.token, { since: again.since }), "still");
    // Another process now: a yes, and not still. Its own mark is good from then on.
    run = "run 2";
    const other2 = await askFully(mine.token, { since: first.since });
    assert.equal(other2.answer, "yes");
    assert.equal(await ask(mine.token, { since: other2.since }), "still");
    // Nobody runs: whatever the look says, no still.
    run = null;
    const none = await askFully(mine.token, { since: other2.since });
    assert.equal(none.answer, "yes");
    assert.equal(await ask(mine.token, { since: none.since }), "yes");
    run = "run 1";
    for (const answer of ["no", "taken"]) {
      holds = answer;
      assert.equal(await ask(mine.token, { since: first.since }), answer);
    }
    holds = "yes";
    // A mark is good only with its nonce, its browser and its Origin; a made-up one never is.
    const { nonce, mark } = first.since;
    assert.equal(await ask(mine.token, { since: { nonce: NONCE, mark } }), "yes");
    assert.equal(await ask(mine.token, { since: { nonce, mark: crypto.randomBytes(32).toString("base64url") } }), "yes");
    assert.equal(await ask(other.token, { origin: OTHER_WEB, since: first.since }), "yes");
    assert.equal(await ask(browsers.issue({ agent: "Firefox/140 Linux", origin: WEB }).token, { since: first.since }), "yes");
    for (const since of [{ nonce }, { nonce, mark: "short" }, null, "x"]) assert.equal((await raw({ id: mine.id, nonce: NONCE, since })).status, 400, JSON.stringify(since));
  });

  it("a program on the launcher's port can't answer yes: made up, an old proof, another browser's, another port's, or none", async () => {
    holds = "yes";
    const json = (body, status = 200) => async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    assert.equal(await ask(mine.token, { answer: json({ proof: crypto.randomBytes(32).toString("base64url") }) }), "unproved");
    assert.equal(await ask(mine.token, { answer: json({ answer: "yes" }) }), "unproved");
    assert.equal(await ask(mine.token, { answer: json({}, 404) }), "unproved");
    // Kept from an earlier question: its nonce is another one.
    const old = (await raw({ id: mine.id, nonce: NONCE })).body;
    assert.equal(await ask(mine.token, { answer: json(old) }), "unproved");
    // Asked of the real launcher with this question's own nonce, but as another browser.
    assert.equal(await ask(mine.token, { answer: async (_url, init) => new Response(JSON.stringify((await raw({ id: other.id, nonce: JSON.parse(init.body).nonce }, { origin: OTHER_WEB })).body)) }), "unproved");
    // Relayed to the real launcher from another port: the proof names the port it was given on.
    assert.equal(await ask(mine.token, { launcherPort: 4998, answer: async (_url, init) => new Response(JSON.stringify((await raw(JSON.parse(init.body))).body)) }), "unproved");
    // The real launcher, about another server's port.
    assert.equal(await ask(mine.token, { serverPort: SERVER_PORT + 1 }), "unproved");
    assert.equal(await ask(mine.token, { answer: async () => Promise.reject(new TypeError("Failed to fetch")) }), "silent");
  });

  it("the stored hash is not itself the key, and each answer has a proof of its own", async () => {
    holds = "no";
    const { proof } = (await raw({ id: mine.id, nonce: NONCE })).body;
    holds = "yes";
    const hash = crypto.createHash("sha256").update(mine.token.split(".")[1]).digest();
    const fields = { origin: WEB, id: mine.id, launcherPort: port, serverPort: SERVER_PORT, nonce: NONCE };
    assert.equal(proof, proofOf(proofKey(hash), { ...fields, answer: "no" }));
    for (const answer of ANSWERS.filter((entry) => entry !== "no")) assert.notEqual(proof, proofOf(proofKey(hash), { ...fields, answer }));
    for (const answer of ANSWERS) assert.notEqual(proof, proofOf(hash, { ...fields, answer }));
  });

  it("an id nobody has, and one asked about from another Origin, look the same as a known one", async () => {
    const unknown = `brw_${"0".repeat(16)}`;
    const shape = async (id, origin) => {
      const { status, body, headers } = await raw({ id, nonce: NONCE }, { origin });
      assert.match(body.proof, /^[A-Za-z0-9_-]{43}$/);
      assert.match(body.mark, /^[A-Za-z0-9_-]{43}$/);
      return { status, keys: Object.keys(body), length: headers["content-length"], proof: body.proof };
    };
    const known = await shape(mine.id, WEB);
    for (const [id, origin] of [[unknown, WEB], [mine.id, OTHER_WEB]]) {
      const got = await shape(id, origin);
      assert.deepEqual({ ...got, proof: "" }, { ...known, proof: "" });
      assert.notEqual(got.proof, known.proof);
      // Asked twice with one nonce it answers the same, as a known one does.
      assert.equal((await shape(id, origin)).proof, got.proof);
    }
    // Asked about from another Origin, the answer can't be read even with that browser's own secret.
    assert.equal(await ask(mine.token, { origin: OTHER_WEB }), "unproved");
    // And the port is looked at for every one of them.
    const from = looks;
    await shape(unknown, WEB);
    assert.equal(looks, from + 1);
  });

  it("an unknown id's answer still changes with the port: nobody can read it, and it takes the same path", async () => {
    const id = `brw_${"1".repeat(16)}`;
    const answers = [];
    for (const answer of ["yes", "no"]) {
      holds = answer;
      answers.push((await raw({ id, nonce: NONCE })).body.proof);
    }
    holds = "yes";
    assert.notEqual(answers[0], answers[1]);
  });

  it("an unknown id's proof is made with this launcher's own token, so nobody else can work it out", () => {
    const made = (token) => answerProof({ id: mine.id, origin: WEB, nonce: NONCE, launcherPort: 1, serverPort: 2, token, known: () => null, seen: "yes", run: "run 1" }).proof;
    assert.equal(made("one"), made("one"));
    assert.notEqual(made("one"), made("two"));
  });

  it("a browser signed out is told so, whatever the port, for 30 days; its key opens nothing meanwhile", async () => {
    const issued = browsers.issue({ agent: "Firefox/140 Linux", origin: WEB });
    assert.equal(await ask(issued.token), "yes");
    browsers.revoke(issued.browser.id);
    for (const answer of ["yes", "no", "taken"]) {
      holds = answer;
      assert.equal(await ask(issued.token), "ended");
    }
    holds = "yes";
    assert.equal(browsers.authenticate(issued.token), null);
    assert.equal(browsers.knows(issued.browser.id), false);
    // Sign out others: the same, and the one that stays still gets yes.
    const away = browsers.issue({ agent: "Firefox/140 Linux", origin: WEB });
    browsers.revokeOthers(mine.id);
    assert.equal(await ask(away.token), "ended");
    assert.equal(await ask(mine.token), "yes");
    clock += ENDED_MS + 1_000;
    const last = browsers.issue({ agent: "Chrome/140 Linux", origin: WEB });
    browsers.revoke(last.browser.id);
    assert.equal(await ask(away.token), "unproved", "past 30 days its record is gone");
    assert.ok(!fs.readFileSync(path.join(paths.controlDir, BROWSERS_FILE), "utf8").includes(away.token.split(".")[1]));
  });

  it("refuses what its neighbours refuse: another site's page, no Origin, a wrong Host, GET, and a body that isn't a question", async () => {
    assert.equal((await raw({ id: mine.id, nonce: NONCE }, { origin: "https://evil.example" })).status, 403);
    const { origin: _none, ...bare } = { origin: undefined };
    const noOrigin = await new Promise((resolve, reject) => {
      const payload = JSON.stringify({ id: mine.id, nonce: NONCE });
      const request = http.request({ host: "127.0.0.1", port, method: "POST", path: PROOF_PATH, headers: { ...bare, host: `127.0.0.1:${port}`, "content-type": "application/json", "content-length": payload.length } }, (response) => (response.resume(), resolve(response.statusCode)));
      request.on("error", reject);
      request.end(payload);
    });
    assert.equal(noOrigin, 403);
    assert.equal((await raw({ id: mine.id, nonce: NONCE }, { host: "evil.example" })).status, 421);
    assert.equal((await raw("", {}, "GET")).status, 405);
    for (const body of [{}, { id: mine.id }, { id: "brw_x", nonce: NONCE }, { id: mine.id, nonce: "short" }, { id: mine.id, nonce: `${"n".repeat(42)}\n` }]) assert.equal((await raw(body)).status, 400, JSON.stringify(body));
  });

  it("a phone's page, through remote access, gets no proof and starts no look", async () => {
    const host = "box.tail1234.ts.net";
    const now = new Date().toISOString();
    updateRemote(paths.controlDir, () => ({ version: 1, state: "on", provider: "tailscale-serve", host, ports: { web: 443, server: 8443, launcher: 9443 }, targets: { web: 5174, server: SERVER_PORT, launcher: port }, owner: { login: "me@example.com" }, hostHeader: "preserved", enabledAt: now, verifiedAt: now }));
    try {
      const from = looks;
      const phone = await raw({ id: mine.id, nonce: NONCE }, { host: `${host}:9443`, origin: `https://${host}`, "tailscale-user-login": "me@example.com" });
      assert.deepEqual([phone.status, phone.body.code], [403, "local_only"]);
      assert.equal(looks, from);
    } finally {
      turnRemoteOff(paths.controlDir, "test");
    }
  });

  it("questions about one id are limited, known or not, and no other id's are", async () => {
    const statuses = async (id) => {
      const seen = new Set();
      for (let asked = 0; asked < PROOFS_PER_MINUTE + 5; asked += 1) seen.add((await raw({ id, nonce: NONCE })).status);
      return [...seen];
    };
    const [known, unknown] = [browsers.issue({ agent: "Chrome/140 Linux", origin: WEB }).browser.id, `brw_${"2".repeat(16)}`];
    assert.deepEqual(await statuses(known), [200, 429]);
    assert.deepEqual(await statuses(unknown), [200, 429]);
    assert.equal(await ask(browsers.issue({ agent: "Chrome/140 Linux", origin: WEB }).token), "yes");
  });
});

describe("a page asks the same about the launcher itself, before it sends its key there", () => {
  const about = (token, options = {}) => askFully(token, { serverPort: "launcher", ...options });
  it("yes from its own launcher, whatever the server's port holds, with no look and no key in the question", async () => {
    const before = looks;
    const seen = [];
    for (const answer of ["taken", "no", "yes"]) {
      holds = answer;
      assert.equal((await about(mine.token, { seen })).answer, "yes");
    }
    assert.equal(looks, before);
    const sent = JSON.stringify(seen);
    assert.ok(!sent.includes(mine.token.split(".")[1]) && !/authorization/i.test(sent), sent);
    assert.deepEqual(JSON.parse(seen[0].init.body).about, "launcher");
  });

  it("still only from the same launcher process", async () => {
    const first = await about(mine.token);
    assert.equal((await about(mine.token, { since: first.since })).answer, "still");
    // The next launcher of this install, with the same keys.
    const next = await startControlServer({ port: 0, paths, launcherVersion: "test", t3Version: "test", dev: true, ensureOnStart: false, browsers });
    try {
      const at = { launcherPort: next.address().port };
      const fresh = await about(mine.token, at);
      assert.equal(fresh.answer, "yes");
      assert.equal((await about(mine.token, { ...at, since: first.since })).answer, "yes");
    } finally {
      next.close();
      next.closeAllConnections();
    }
  });

  it("no proof or mark about the one is good for the other", async () => {
    holds = "yes";
    const [server, launcher] = [await askFully(mine.token), await about(mine.token)];
    assert.equal((await about(mine.token, { since: server.since })).answer, "yes");
    assert.equal((await askFully(mine.token, { since: launcher.since })).answer, "yes");
    const swapped = (url, init) => fetch(url, { ...init, headers: { ...init.headers, origin: WEB }, body: JSON.stringify({ ...JSON.parse(init.body), about: undefined }) });
    assert.equal((await about(mine.token, { answer: swapped })).answer, "unproved");
  });

  it("another program there can't say yes; a signed-out browser is told so; a made-up subject is refused", async () => {
    const json = (body) => () => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    assert.equal((await about(mine.token, { answer: json({ proof: "A".repeat(43), mark: "A".repeat(43) }) })).answer, "unproved");
    assert.equal((await about(`obb_brw_${"3".repeat(16)}.${"s".repeat(43)}`)).answer, "unproved");
    assert.equal((await raw({ id: mine.id, nonce: NONCE, about: "server" })).status, 400);
  });

  it("is counted apart, so a page that asks about the server too often still reaches its launcher", async () => {
    const issued = browsers.issue({ agent: "Chrome/140 Linux", origin: WEB });
    for (let asked = 0; asked < PROOFS_PER_MINUTE; asked += 1) await raw({ id: issued.browser.id, nonce: NONCE });
    assert.equal(await ask(issued.token), "busy");
    assert.equal((await about(issued.token)).answer, "yes");
  });
});

describe("ids made up one after the other", () => {
  it("count together: past the cap everyone is told to wait, a known browser too, and never a yes", async () => {
    const dir = path.join(root, "all-ids");
    fs.mkdirSync(path.join(dir, "opne-bots-dev"), { recursive: true });
    const own = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(dir, "opne-bots-dev") } }), { home: dir });
    ensureControlToken(own.controlDir);
    addAllowedOrigins(own.controlDir, [WEB]);
    const registry = createBrowsers({ controlDir: own.controlDir });
    const signedIn = registry.issue({ agent: "Chrome/140 Linux", origin: WEB });
    const one = await startControlServer({ port: 0, paths: own, launcherVersion: "test", t3Version: "test", dev: true, ensureOnStart: false, browsers: registry, serverPort: { port: SERVER_PORT, look: () => "yes", run: () => "run 1" } });
    const at = one.address().port;
    const agent = new http.Agent({ keepAlive: true, maxSockets: 16 });
    const post = (id) =>
      new Promise((resolve, reject) => {
        const payload = JSON.stringify({ id, nonce: NONCE });
        const request = http.request({ agent, host: "127.0.0.1", port: at, method: "POST", path: PROOF_PATH, headers: { "content-type": "application/json", "content-length": payload.length, origin: WEB } }, (response) => (response.resume(), response.on("end", () => resolve(response.statusCode))));
        request.on("error", reject);
        request.end(payload);
      });
    const page = async () => (await askServerPort({ launcherUrl: `http://127.0.0.1:${at}`, token: signedIn.token, origin: WEB, serverPort: SERVER_PORT }, (url, init) => fetch(url, { ...init, headers: { ...init.headers, origin: WEB } }))).answer;
    try {
      assert.equal(await page(), "yes");
      const made = Array.from({ length: ALL_PROOFS_PER_MINUTE - 1 }, (_, index) => `brw_${index.toString(16).padStart(16, "0")}`);
      assert.deepEqual([...new Set(await Promise.all(made.map(post)))], [200]);
      assert.equal(await post(`brw_${"f".repeat(16)}`), 429);
      assert.equal(await page(), "busy");
    } finally {
      agent.destroy();
      one.close();
      one.closeAllConnections();
    }
  });
});

describe("many who ask at once", () => {
  it("each is answered by a look that began after it asked, and those who wait share one", async () => {
    const waiting = [];
    let looked = 0;
    const look = sharedLook(() => (looked += 1), { now: () => 0, later: (go) => waiting.push(go) });
    const first = [look(), look(), look()];
    assert.equal(looked, 0);
    waiting.shift()();
    assert.deepEqual(await Promise.all(first), [1, 1, 1]);
    const late = look();
    waiting.shift()();
    assert.equal(await late, 2);
    assert.equal(waiting.length, 0);
  });

  it("a look that fails fails for those who waited, not for the next", async () => {
    let fail = true;
    const look = sharedLook(() => {
      if (fail) throw new Error("no /proc");
      return "yes";
    });
    await assert.rejects(look(), /no \/proc/);
    fail = false;
    assert.equal(await look(), "yes");
  });

  it("looking takes at most a fifth of the thread, however many ask and however long one look takes", async () => {
    for (const each of [15, 300]) {
      let clock = 0;
      const timers = [];
      const look = sharedLook(() => (clock += each), { now: () => clock, later: (go, ms) => timers.push({ go, at: clock + ms }) });
      let looked = 0;
      while (clock < 60_000) {
        const asked = look();
        const { go, at } = timers.shift();
        clock = Math.max(clock, at);
        go();
        await asked;
        looked += 1;
      }
      assert.ok((looked * each) / clock <= 0.22, `${looked} looks of ${each} ms in ${clock} ms`);
      assert.ok((looked * each) / clock > 0.15, `${looked} looks of ${each} ms in ${clock} ms`);
    }
  });

  it("an ordinary page's few questions wait for nothing", async () => {
    let clock = 0;
    const waits = [];
    const look = sharedLook(() => (clock += 15), { now: () => clock, later: (go, ms) => (waits.push(ms), queueMicrotask(go)) });
    for (let asked = 0; asked < 10; asked += 1) await look();
    assert.deepEqual(waits, Array(10).fill(0));
  });
});

describe("what the port's look says to a page", () => {
  const answerOf = (listener) => serverAnswer(createServerGuard({ port: 4999, pids: () => [1], platform: "linux", check: () => listener }));
  it("yes only for this install's own server; taken for another program; no when nobody listens, or nobody can tell", () => {
    assert.equal(answerOf({ supported: true, listening: true, ok: true, reason: null }), "yes");
    assert.equal(answerOf({ supported: true, listening: true, ok: false, reason: "another process" }), "taken");
    assert.equal(answerOf({ supported: true, listening: false, ok: false, reason: "nothing listens" }), "no");
    assert.equal(answerOf({ supported: false, listening: null, ok: null, reason: "no /proc/net here" }), "no");
  });
});
