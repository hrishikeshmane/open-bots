// The control API's memory files (F3's memory panel): only memory paths, never through a symlink,
// atomic, If-Match on the content revision. Includes the swap race the review reproduced over T3
// (MEMORY.md replaced by a link to AGENTS.md mid-edit, then "Keep mine").
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import { syncBuiltinESMExports } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { fdChecksAvailable } from "../src/control/fsguard.mjs";
import { MAX_MEMORY_BYTES, memorySegments } from "../src/control/memory.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { resolveLayout } from "../src/paths.mjs";

function request(port, { method = "GET", url, headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        const type = String(res.headers["content-type"] ?? "");
        resolve({ status: res.statusCode, headers: res.headers, json: type.includes("json") && raw.length ? JSON.parse(raw) : null });
      });
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

const revisionOf = (text) => `sha256-${crypto.createHash("sha256").update(Buffer.from(text, "utf8")).digest("base64")}`;

describe("memory API", () => {
  let root;
  let paths;
  let server;
  let port;
  let token;
  let bot;
  const auth = () => ({ authorization: `Bearer ${token}` });
  const get = (file) => request(port, { url: `/v1/bots/chief/memory/${file}`, headers: auth() });
  const put = (file, contents, conditions = {}) =>
    request(port, { method: "PUT", url: `/v1/bots/chief/memory/${file}`, headers: { ...auth(), "content-type": "application/json", ...conditions }, body: JSON.stringify({ contents }) });
  const read = (rel) => fs.readFileSync(path.join(bot, rel), "utf8");

  before(async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-memory-")));
    const state = path.join(root, "opne-bots-dev");
    fs.mkdirSync(state, { recursive: true });
    paths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } }), { home: root });
    token = ensureControlToken(paths.controlDir);
    server = await startControlServer({ port: 0, paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  beforeEach(() => {
    bot = path.join(paths.projectsDir, "chief");
    fs.rmSync(bot, { recursive: true, force: true });
    fs.mkdirSync(path.join(bot, "memory"), { recursive: true });
    fs.writeFileSync(path.join(bot, "bot.json"), "{}");
    fs.writeFileSync(path.join(bot, "AGENTS.md"), "# persona\n");
    fs.writeFileSync(path.join(bot, "MEMORY.md"), "# Memory\n\n- one\n");
  });

  it("needs the bearer token", async () => {
    assert.equal((await request(port, { url: "/v1/bots/chief/memory/MEMORY.md" })).status, 401);
    assert.equal((await request(port, { method: "PUT", url: "/v1/bots/chief/memory/MEMORY.md", headers: { "content-type": "application/json" }, body: "{}" })).status, 401);
  });

  it("reads a memory file with its revision, and writes over that revision only", async () => {
    const first = await get("MEMORY.md");
    assert.equal(first.status, 200);
    assert.deepEqual(first.json, { path: "MEMORY.md", contents: "# Memory\n\n- one\n", size: 16, revision: revisionOf("# Memory\n\n- one\n") });
    assert.equal(first.headers.etag, `"${first.json.revision}"`);
    assert.equal((await put("MEMORY.md", "mine")).status, 428, "an existing file needs If-Match");
    assert.equal((await put("MEMORY.md", "mine", { "if-match": `"${revisionOf("other")}"` })).status, 412, "a stale revision");
    assert.equal((await put("MEMORY.md", "mine", { "if-none-match": "*" })).status, 412, "a create over a file");
    const saved = await put("MEMORY.md", "# Memory\n\n- two\n", { "if-match": first.headers.etag });
    assert.equal(saved.status, 200);
    assert.equal(saved.json.revision, revisionOf("# Memory\n\n- two\n"));
    assert.equal(read("MEMORY.md"), "# Memory\n\n- two\n");
    assert.equal((await get("MEMORY.md")).json.revision, saved.json.revision);
  });

  it("creates a new note (and its folders) without If-Match, keeping file modes", async () => {
    const missing = await get("memory/projects/q4.md");
    assert.equal(missing.status, 404);
    // Not the router's "not found", so a client can tell a missing file from an older launcher.
    assert.equal(missing.json.error, "no such memory file");
    assert.equal((await put("memory/projects/q4.md", "- x\n", { "if-match": `"${revisionOf("x")}"` })).status, 412, "nothing to match");
    const created = await put("memory/projects/q4.md", "- Northwind first\n");
    assert.equal(created.status, 200);
    assert.equal(read("memory/projects/q4.md"), "- Northwind first\n");
    assert.equal(fs.statSync(path.join(bot, "memory/projects/q4.md")).mode & 0o777, 0o644);
    fs.chmodSync(path.join(bot, "MEMORY.md"), 0o640);
    const current = await get("MEMORY.md");
    await put("MEMORY.md", "kept mode\n", { "if-match": current.headers.etag });
    assert.equal(fs.statSync(path.join(bot, "MEMORY.md")).mode & 0o777, 0o640);
  });

  it("only serves memory paths: never persona, harness, dotfiles, other types or deep paths", async () => {
    for (const file of [
      "AGENTS.md",
      "CLAUDE.md",
      "SOUL.md",
      "user.md",
      "USER.md/x",
      "memory/USER.md/x",
      "bot.json",
      "memory.md",
      "Memory/x.md",
      ".mcp.json",
      "memory/.hidden.md",
      "memory/notes.txt",
      "memory/AGENTS.md",
      "memory/sub/claude.MD",
      "memory/sub/CLAUDE.local.md",
      "memory/a/b/c/d.md",
      "memory/%2e%2e/AGENTS.md",
      "memory/..%2FAGENTS.md",
      "MEMORY.md/x",
    ]) {
      const response = await get(file);
      assert.ok([400, 404].includes(response.status), `${file}: ${response.status}`);
      assert.notEqual(response.status, 200, file);
      const write = await put(file, "pwned");
      assert.ok(write.status >= 400, `${file} write: ${write.status}`);
    }
    assert.equal(read("AGENTS.md"), "# persona\n");
    assert.throws(() => memorySegments(["memory", "AGENTS.md"]), /not a memory file/);
    assert.deepEqual(memorySegments(["memory", "a", "b", "c.md"]), ["memory", "a", "b", "c.md"]);
  });

  it("serves USER.md like MEMORY.md (QA-020): If-Match on its revision, never through a link, never hard-linked", async () => {
    // The owner fills in "About you"; the Bot keeps it too, so every write is over a revision.
    assert.equal((await get("USER.md")).status, 404, "missing: 404");
    assert.equal((await get("USER.md")).json.error, "no such memory file");
    assert.equal((await put("USER.md", "x", { "if-match": `"${revisionOf("x")}"` })).status, 412, "no file to match");
    const created = await put("USER.md", "# About you\n\n- Name:\n");
    assert.equal(created.status, 200);
    assert.deepEqual(memorySegments(["USER.md"]), ["USER.md"]);
    const loaded = await get("USER.md");
    assert.equal(loaded.json.contents, "# About you\n\n- Name:\n");
    assert.equal((await put("USER.md", "mine")).status, 428, "an existing file needs If-Match");
    assert.equal((await put("USER.md", "mine", { "if-match": `"${revisionOf("stale")}"` })).status, 412, "a stale revision");
    const saved = await put("USER.md", "# About you\n\n- Name: Ana\n", { "if-match": loaded.headers.etag });
    assert.equal(saved.status, 200);
    assert.equal(read("USER.md"), "# About you\n\n- Name: Ana\n");
    assert.equal(fs.lstatSync(path.join(bot, "USER.md")).mode & 0o777, 0o644);

    // Swapped for a link to a persona file after the read: refused, the target untouched.
    const current = await get("USER.md");
    fs.rmSync(path.join(bot, "USER.md"));
    fs.symlinkSync(path.join(bot, "AGENTS.md"), path.join(bot, "USER.md"));
    assert.equal((await put("USER.md", "pwned", { "if-match": current.headers.etag })).status, 403);
    assert.equal((await put("USER.md", "pwned")).status, 403);
    assert.equal((await get("USER.md")).status, 403);
    assert.equal(read("AGENTS.md"), "# persona\n");
    fs.rmSync(path.join(bot, "USER.md"));

    // A hard link: its other name may be outside the Bot folder.
    const outside = fs.mkdtempSync(path.join(root, "outside-"));
    fs.writeFileSync(path.join(outside, "secret.md"), "OUTSIDE-SECRET\n");
    fs.linkSync(path.join(outside, "secret.md"), path.join(bot, "USER.md"));
    const got = await get("USER.md");
    assert.equal(got.status, 409);
    assert.ok(!JSON.stringify(got.json).includes("OUTSIDE-SECRET"));
    assert.equal((await put("USER.md", "overwritten", { "if-match": `"${revisionOf("OUTSIDE-SECRET\n")}"` })).status, 409);
    assert.equal(fs.readFileSync(path.join(outside, "secret.md"), "utf8"), "OUTSIDE-SECRET\n");
  });

  it("refuses a Bot without a regular bot.json, and a symlinked Bot folder", async () => {
    fs.rmSync(path.join(bot, "bot.json"));
    assert.equal((await get("MEMORY.md")).status, 404);
    fs.writeFileSync(path.join(root, "elsewhere.json"), "{}");
    fs.symlinkSync(path.join(root, "elsewhere.json"), path.join(bot, "bot.json"));
    assert.equal((await get("MEMORY.md")).status, 404);
    fs.rmSync(path.join(bot, "bot.json"));
    fs.writeFileSync(path.join(bot, "bot.json"), "{}");
    const real = path.join(root, "real-bot");
    fs.renameSync(bot, real);
    fs.symlinkSync(real, bot);
    assert.equal((await get("MEMORY.md")).status, 404);
    assert.equal((await put("MEMORY.md", "x")).status, 404);
    fs.rmSync(bot);
    fs.renameSync(real, bot);
  });

  it("the swap race: MEMORY.md becomes a link to AGENTS.md after it was read; the write never reaches AGENTS.md", async () => {
    const loaded = await get("MEMORY.md");
    fs.rmSync(path.join(bot, "MEMORY.md"));
    fs.symlinkSync(path.join(bot, "AGENTS.md"), path.join(bot, "MEMORY.md"));
    assert.equal((await put("MEMORY.md", "overwritten", { "if-match": loaded.headers.etag })).status, 403);
    assert.equal((await put("MEMORY.md", "overwritten")).status, 403, "no If-Match (a forced save) either");
    assert.equal((await get("MEMORY.md")).status, 403, "and never read through it");
    assert.equal(read("AGENTS.md"), "# persona\n");
    assert.ok(fs.lstatSync(path.join(bot, "MEMORY.md")).isSymbolicLink());
  });

  it("never writes through a linked folder on the way (memory/ → the Bot folder or outside)", async () => {
    fs.rmSync(path.join(bot, "memory"), { recursive: true });
    fs.symlinkSync(bot, path.join(bot, "memory"));
    assert.equal((await put("memory/AGENTS2.md", "x")).status, 403);
    assert.equal((await get("memory/MEMORY.md")).status, 403, "a valid note name, but through a linked folder: refused");
    fs.rmSync(path.join(bot, "memory"));
    const outside = fs.mkdtempSync(path.join(root, "outside-"));
    fs.symlinkSync(outside, path.join(bot, "memory"));
    assert.equal((await put("memory/notes.md", "x")).status, 403);
    assert.deepEqual(fs.readdirSync(outside), []);
  });

  it("refuses a hard-linked memory file both ways: its other name may be outside the Bot folder", async () => {
    const outside = fs.mkdtempSync(path.join(root, "outside-"));
    fs.writeFileSync(path.join(outside, "secret.md"), "OUTSIDE-SECRET\n");
    fs.linkSync(path.join(outside, "secret.md"), path.join(bot, "memory", "x.md"));
    const got = await get("memory/x.md");
    assert.equal(got.status, 409);
    assert.ok(!JSON.stringify(got.json).includes("OUTSIDE-SECRET"));
    assert.equal((await put("memory/x.md", "overwritten")).status, 409);
    assert.equal((await put("memory/x.md", "overwritten", { "if-match": `"${revisionOf("OUTSIDE-SECRET\n")}"` })).status, 409);
    assert.equal(fs.readFileSync(path.join(outside, "secret.md"), "utf8"), "OUTSIDE-SECRET\n");
  });

  it("a file removed between the save's read and its write answers 409, not 500", async () => {
    const loaded = await get("MEMORY.md");
    // Remove MEMORY.md right after the save has read it (fsguard reads with readSync).
    const original = fs.readSync;
    let removed = false;
    const fsDefault = (await import("node:fs")).default;
    fsDefault.readSync = (...args) => {
      const read = original(...args);
      if (!removed) {
        removed = true;
        fs.rmSync(path.join(bot, "MEMORY.md"));
      }
      return read;
    };
    syncBuiltinESMExports();
    try {
      const saved = await put("MEMORY.md", "mine", { "if-match": loaded.headers.etag });
      assert.equal(saved.status, 409);
      assert.equal(saved.json.error, "the file changed while saving; refusing");
    } finally {
      fsDefault.readSync = original;
      syncBuiltinESMExports();
    }
    assert.ok(removed);
    assert.equal(fs.existsSync(path.join(bot, "MEMORY.md")), false, "nothing written in its place");
  });

  it("refuses a FIFO (no hang), a too-large body, and a missing contents", async () => {
    fs.rmSync(path.join(bot, "MEMORY.md"));
    execFileSync("mkfifo", [path.join(bot, "MEMORY.md")]);
    assert.equal((await get("MEMORY.md")).status, 409);
    fs.rmSync(path.join(bot, "MEMORY.md"));
    fs.writeFileSync(path.join(bot, "MEMORY.md"), "x");
    const current = await get("MEMORY.md");
    assert.equal((await put("MEMORY.md", "y".repeat(MAX_MEMORY_BYTES + 1), { "if-match": current.headers.etag })).status, 413);
    const bad = await request(port, { method: "PUT", url: "/v1/bots/chief/memory/MEMORY.md", headers: { ...auth(), "content-type": "application/json", "if-match": current.headers.etag }, body: "{}" });
    assert.equal(bad.status, 400);
    assert.equal(read("MEMORY.md"), "x");
  });
});

describe("the memory list's work is bounded across the walk (security review of phase C, round 3)", () => {
  it("empty folders take from the budget too: a folder of folders answers fast, truncated", async () => {
    const { listMemory, MEMORY_LIST_WORK } = await import("../src/control/memory.mjs");
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-memlist-")));
    try {
      const state = path.join(root, "state");
      fs.mkdirSync(state);
      const paths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } }), { home: root });
      const bot = path.join(paths.projectsDir, "scout");
      fs.mkdirSync(path.join(bot, "memory"), { recursive: true });
      fs.writeFileSync(path.join(bot, "bot.json"), "{}");
      fs.writeFileSync(path.join(bot, "MEMORY.md"), "m");
      for (let outer = 0; outer < 120; outer += 1) {
        for (let inner = 0; inner < 50; inner += 1) fs.mkdirSync(path.join(bot, "memory", `o${outer}`, `i${inner}`), { recursive: true });
      }
      const started = Date.now();
      // A strict (phone's) list walks folders only where fd paths can be checked (fsguard.mjs); elsewhere the computer's own list walks.
      const listed = listMemory(paths, "scout", { strict: fdChecksAvailable() });
      assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`);
      assert.equal(listed.truncated, true, `6000 folders exceed the ${MEMORY_LIST_WORK} budget`);
      assert.deepEqual(listed.files.map((file) => file.path), ["MEMORY.md"]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("a memory folder cut at the cap says so (round 4)", () => {
  it("truncated when one folder holds more than MAX_MEMORY_LIST entries", async () => {
    const { listMemory, MAX_MEMORY_LIST } = await import("../src/control/memory.mjs");
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-memcap-")));
    try {
      const state = path.join(root, "state");
      fs.mkdirSync(state);
      const paths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } }), { home: root });
      const bot = path.join(paths.projectsDir, "scout");
      fs.mkdirSync(path.join(bot, "memory"), { recursive: true });
      fs.writeFileSync(path.join(bot, "bot.json"), "{}");
      for (let index = 0; index <= MAX_MEMORY_LIST; index += 1) fs.writeFileSync(path.join(bot, "memory", `n${index}.txt`), "");
      assert.equal(listMemory(paths, "scout").truncated, true);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
