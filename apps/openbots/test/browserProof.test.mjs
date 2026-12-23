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
import { ANSWERS, answerProof, PROOF_PATH, PROOFS_PER_MINUTE, proofKey, proofOf, serverAnswer } from "../src/control/browserProof.mjs";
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
  server = await startControlServer({ port: 0, paths, launcherVersion: "test", t3Version: "test", dev: true, ensureOnStart: false, browsers, serverPort: { port: SERVER_PORT, look: () => ((looks += 1), holds) } });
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
const ask = (token, { origin = WEB, serverPort = SERVER_PORT, launcherPort = port, answer, seen } = {}) =>
  askServerPort({ launcherUrl: `http://127.0.0.1:${launcherPort}`, token, origin, serverPort }, async (url, init) => {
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
    const made = (token) => answerProof({ id: mine.id, origin: WEB, nonce: NONCE, launcherPort: 1, serverPort: 2, token, known: () => null, look: () => "yes" });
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

describe("what the port's look says to a page", () => {
  const answerOf = (listener) => serverAnswer(createServerGuard({ port: 4999, pids: () => [1], platform: "linux", check: () => listener }));
  it("yes only for this install's own server; taken for another program; no when nobody listens, or nobody can tell", () => {
    assert.equal(answerOf({ supported: true, listening: true, ok: true, reason: null }), "yes");
    assert.equal(answerOf({ supported: true, listening: true, ok: false, reason: "another process" }), "taken");
    assert.equal(answerOf({ supported: true, listening: false, ok: false, reason: "nothing listens" }), "no");
    assert.equal(answerOf({ supported: false, listening: null, ok: null, reason: "no /proc/net here" }), "no");
  });
});
