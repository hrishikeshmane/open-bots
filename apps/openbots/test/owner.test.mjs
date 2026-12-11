import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { markOpenBotMade, MAX_OWNER_NAME, normalizeOwnerName, OPENBOT_MADE_FILE, OWNER_FILE, OWNER_ROUTE_SCOPES, readOwner } from "../src/control/ownerApi.mjs";
import { ROUTE_SCOPES } from "../src/control/scopes.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { resolveLayout } from "../src/paths.mjs";

function tempState() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-owner-")));
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "state") } });
  fs.mkdirSync(layout.root, { recursive: true });
  return { paths: controlPaths(layout, { home: root }), cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

function request(port, { method = "GET", url, token, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = http.request(
      { host: "127.0.0.1", port, method, path: url, headers: { Host: `127.0.0.1:${port}`, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(data ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } : {}) } },
      (res) => {
        let text = "";
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode, body: text ? JSON.parse(text) : null }));
      },
    );
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

describe("the owner's name", () => {
  it("trims, collapses whitespace, makes blank null, and refuses what isn't a name", () => {
    assert.equal(normalizeOwnerName("  Ada   Lovelace "), "Ada Lovelace");
    assert.equal(normalizeOwnerName("Ada\tLovelace\n"), "Ada Lovelace");
    assert.equal(normalizeOwnerName("   "), null);
    assert.equal(normalizeOwnerName(""), null);
    assert.equal(normalizeOwnerName(null), null);
    assert.equal(normalizeOwnerName("李明"), "李明");
    assert.equal(normalizeOwnerName("é".repeat(MAX_OWNER_NAME)), "é".repeat(MAX_OWNER_NAME));
    assert.equal(normalizeOwnerName("😀".repeat(MAX_OWNER_NAME)), "😀".repeat(MAX_OWNER_NAME));
    for (const bad of ["x".repeat(MAX_OWNER_NAME + 1), "Ada\u0000", "Ada\u001b[31m", 42, true, {}, []]) {
      assert.throws(() => normalizeOwnerName(bad), (error) => error.status === 400, JSON.stringify(bad));
    }
  });

  it("strips every invisible format character (bidi marks, overrides, zero-width, tags) but keeps ZWJ and ZWNJ", () => {
    // The reviewer's probes: RLM, ALM, a zero-width space, tag characters; and the overrides and isolates.
    assert.equal(normalizeOwnerName("Ada\u200F Lovelace"), "Ada Lovelace");
    assert.equal(normalizeOwnerName("\u061CAda"), "Ada");
    assert.equal(normalizeOwnerName("A\u200Bda"), "Ada");
    assert.equal(normalizeOwnerName("Ada\u{E0041}\u{E007F}"), "Ada");
    assert.equal(normalizeOwnerName("Ada\u202Eecalevol"), "Adaecalevol");
    assert.equal(normalizeOwnerName("\u2066Ada\u2069"), "Ada");
    assert.equal(normalizeOwnerName("\uFEFFAda\u2060"), "Ada");
    assert.equal(normalizeOwnerName("\u200F\u200B "), null);
    // ZWJ (emoji sequences) and ZWNJ (Persian, Indic scripts) stay.
    assert.equal(normalizeOwnerName("Ada \u{1F469}\u200D\u{1F4BB}"), "Ada \u{1F469}\u200D\u{1F4BB}");
    assert.equal(normalizeOwnerName("\u0645\u06CC\u200C\u062E\u0648\u0627\u0645"), "\u0645\u06CC\u200C\u062E\u0648\u0627\u0645");
    assert.equal(normalizeOwnerName("\u0915\u094D\u200D\u0937"), "\u0915\u094D\u200D\u0937");
    // The limit counts what is kept.
    assert.equal(normalizeOwnerName(`${"x".repeat(MAX_OWNER_NAME)}\u200B\u200B`), "x".repeat(MAX_OWNER_NAME));
  });

  it("says the first Bot was made, once it was, and keeps when", () => {
    const state = tempState();
    try {
      assert.deepEqual(readOwner(state.paths), { name: null });
      markOpenBotMade(state.paths, () => "2026-12-11T10:00:00.000Z");
      assert.deepEqual(readOwner(state.paths), { name: null, openBotMade: true });
      markOpenBotMade(state.paths, () => "2026-12-12T10:00:00.000Z");
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(state.paths.controlDir, OPENBOT_MADE_FILE), "utf8")), { version: 1, at: "2026-12-11T10:00:00.000Z" });
    } finally {
      state.cleanup();
    }
  });

  it("reads null without a file, or with one that isn't a name", () => {
    const state = tempState();
    try {
      fs.mkdirSync(state.paths.controlDir, { recursive: true });
      assert.deepEqual(readOwner(state.paths), { name: null });
      fs.writeFileSync(path.join(state.paths.controlDir, OWNER_FILE), "not json");
      assert.deepEqual(readOwner(state.paths), { name: null });
      fs.writeFileSync(path.join(state.paths.controlDir, OWNER_FILE), JSON.stringify({ version: 1, name: "a\u0000b" }));
      assert.deepEqual(readOwner(state.paths), { name: null });
    } finally {
      state.cleanup();
    }
  });

  it("phones read it; changing it is the computer's", () => {
    assert.deepEqual(OWNER_ROUTE_SCOPES, { "GET /v1/owner": "read", "PUT /v1/owner": "admin" });
    assert.equal(ROUTE_SCOPES["GET /v1/owner"], "read");
    assert.equal(ROUTE_SCOPES["PUT /v1/owner"], "admin");
  });
});

describe("the owner's name routes", () => {
  let state;
  let server;
  let token;
  before(async () => {
    state = tempState();
    token = ensureControlToken(state.paths.controlDir);
    server = await startControlServer({ port: 0, paths: state.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false });
  });
  after(async () => {
    server?.close();
    state?.cleanup();
  });

  it("is blank by default, saves a name (0600), clears it, and refuses anything off with a status word", async () => {
    const port = server.address().port;
    assert.deepEqual((await request(port, { url: "/v1/owner", token })).body, { name: null });
    assert.equal((await request(port, { url: "/v1/owner" })).status, 401);
    const saved = await request(port, { method: "PUT", url: "/v1/owner", token, body: { name: "  Ada   Lovelace " } });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.deepEqual(saved.body, { name: "Ada Lovelace" });
    assert.deepEqual((await request(port, { url: "/v1/owner", token })).body, { name: "Ada Lovelace" });
    const file = path.join(state.paths.controlDir, OWNER_FILE);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { version: 1, name: "Ada Lovelace" });
    for (const body of [{ name: "x".repeat(61) }, { name: "a\u0007b" }, { name: 3 }, { name: "Ada", extra: 1 }, {}, ["Ada"], "Ada"]) {
      const refused = await request(port, { method: "PUT", url: "/v1/owner", token, body });
      assert.equal(refused.status, 400, JSON.stringify(body));
      assert.equal(typeof refused.body.word, "string", JSON.stringify(refused.body));
    }
    // Refusals leave the saved name alone.
    assert.deepEqual((await request(port, { url: "/v1/owner", token })).body, { name: "Ada Lovelace" });
    assert.deepEqual((await request(port, { method: "PUT", url: "/v1/owner", token, body: { name: "   " } })).body, { name: null });
    assert.deepEqual((await request(port, { method: "PUT", url: "/v1/owner", token, body: { name: "Grace" } })).body, { name: "Grace" });
    assert.deepEqual((await request(port, { method: "PUT", url: "/v1/owner", token, body: { name: null } })).body, { name: null });
    assert.deepEqual((await request(port, { url: "/v1/owner", token })).body, { name: null });
  });
});
