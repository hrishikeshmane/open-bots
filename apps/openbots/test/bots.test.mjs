import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { DESTINATION_SALT_FILE, listBots, MIGRATIONS_FILE, STAR_OPENBOT_MIGRATION } from "../src/control/bots.mjs";
import { BOTS_INSTANCE_ID, FAKE_INSTANCE_ID, PROVIDER_NOT_ALLOWED, SECTION_MAX, TAG_MAX, validateBotState, WORKTREE_FAKE_INSTANCE, CODEX_BOTS_INSTANCE_ID } from "../src/control/botState.mjs";
import { managedRules } from "../src/control/botsRules.mjs";
import { assertManagedRoots, controlPaths } from "../src/control/config.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { addAllowedOrigins, ensureControlToken } from "../src/control/token.mjs";
import { resolveLayout } from "../src/paths.mjs";

/** A fake machine: /real/home is the user's home and /link-home a symlink to it (like /home/u -> /local/home/u). */
function fakeMachine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-bots-")));
  const realHome = path.join(root, "real", "home");
  fs.mkdirSync(realHome, { recursive: true });
  const linkHome = path.join(root, "link-home");
  fs.symlinkSync(realHome, linkHome);
  const state = path.join(linkHome, "opne-bots-dev");
  fs.mkdirSync(state, { recursive: true });
  const outside = path.join(root, "outside");
  fs.mkdirSync(outside);
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  const paths = controlPaths(layout, { home: linkHome });
  return { root, realHome, linkHome, outside, layout, paths, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

function request(port, { method = "GET", url = "/v1/health", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    // One connection per request: a test that keeps the thread busy past the server's keep-alive
    // (a loop that writes hundreds of folders on a slow disk) must not send its next request on a
    // socket the server is closing at that moment.
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, ...headers }, agent: false }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        const type = String(res.headers["content-type"] ?? "");
        resolve({ status: res.statusCode, headers: res.headers, raw, json: type.includes("json") && raw.length ? JSON.parse(raw) : null });
      });
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

const T = "2026-10-14T07:30:00Z";
const DIGEST = `sha256-${"A".repeat(43)}=`;

/** A complete, valid BotState (the shape bot-kit's decodeBotState accepts). */
function botState(slug, overrides = {}) {
  return {
    stateVersion: 1,
    slug,
    environmentId: "env-1",
    projectId: "project-1",
    workspaceRoot: `/srv/projects/${slug}`,
    homeThreadId: "thread-1",
    previousThreadIds: ["thread-0"],
    placement: { section: null, pinned: true, hidden: false, label: "Chief" },
    primary: false,
    providerInstanceId: "claude-bots",
    model: null,
    install: { source: { kind: "authored" }, specId: "chief", version: "1.0.0", installedAt: T, baseFiles: { "SOUL.md": DIGEST } },
    trust: { origin: "authored" },
    routines: { "daily-digest": { scheduledTaskId: "task-1" } },
    grants: [{ app: "gmail", classes: ["read", "write"], grantedAt: T }],
    generated: { "SOUL.md": DIGEST },
    memory: { audiences: { "knowledge/faq.md": "public" } },
    rooms: [{ room: "team", memberProjectId: "project-2", memberThreadId: null }],
    usage: { windowStartedAt: T, runs: 3 },
    intro: { status: "sent", at: T, messageId: "openbots-intro:thread-1" },
    createdAt: T,
    updatedAt: T,
    ...overrides,
  };
}

/** Lists every file and dir under `dir` (relative), symlinks included, not followed. */
function tree(dir) {
  const out = [];
  const walk = (current, prefix) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      out.push(rel);
      if (entry.isDirectory()) walk(path.join(current, entry.name), rel);
    }
  };
  if (fs.existsSync(dir)) walk(dir, "");
  return out.sort();
}

describe("validateBotState", () => {
  it("accepts a complete BotState and returns it unchanged", () => {
    const value = botState("chief");
    const keys = Object.keys(value);
    assert.equal(validateBotState(value), value);
    assert.deepEqual(Object.keys(value), keys);
    // Only the required keys (bot-kit fills the defaults on decode).
    const { previousThreadIds, routines, grants, generated, memory, rooms, usage, intro, ...minimal } = botState("chief", { placement: { section: "Work", pinned: false, hidden: false } });
    assert.equal(validateBotState(minimal), minimal);
    // Known destinations are optional hashes (draft cards' "first send" flag).
    const known = botState("chief", { knownDestinations: ["0123456789abcdef", "fedcba9876543210"] });
    assert.equal(validateBotState(known), known);
    // Beside the creation intro (both optional, both checked).
    const both = botState("chief", { knownDestinations: ["0123456789abcdef"], intro: { status: "pending" } });
    assert.equal(validateBotState(both), both);
    // The highest intro attempt whose ids were used (one T3 refused included).
    const attempted = botState("chief", { intro: { status: "pending", attempt: 2 } });
    assert.equal(validateBotState(attempted), attempted);    // OpenBot's scripted first run.
    const firstRun = botState("openbot", { firstRun: { script: "openbot", step: "done", ownerName: "Ada", botName: "Penny", at: T } });
    assert.equal(validateBotState(firstRun), firstRun);
    // What the Bot said it saw, kept word for word so it never rewrites itself (bot-kit keepFirstRunNoticed).
    const noticed = botState("openbot", { firstRun: { script: "openbot", step: "done", noticed: "I'm your only Bot so far, and no apps are connected yet.", at: T } });
    assert.equal(validateBotState(noticed), noticed);
    // The primary Bot's star and the offers the owner turned down (bots/primary.ts).
    const primary = botState("openbot", { primary: true, offers: [{ offer: "look-ahead", outcome: "not-now", at: T }] });
    assert.equal(validateBotState(primary), primary);
    // The Bot's reading voice for Read aloud (bot-kit voice/voices.ts).
    const voiced = botState("chief", { voice: { name: "Samantha", lang: "en-US" } });
    assert.equal(validateBotState(voiced), voiced);
    // The fallback models the owner picked (docs/design/fallback.md).
    const fallback = botState("chief", { fallback: { kind: "list", models: [{ instanceId: "codex-bots", model: "gpt-5.5", options: [{ id: "reasoningEffort", value: "medium" }, { id: "fast", value: true }] }] } });
    assert.equal(validateBotState(fallback), fallback);
    // A template Bot's revision and its last template update, kept for Undo (bot-kit bots/templateUpdate.ts).
    const updated = botState("chief", {
      install: { ...botState("chief").install, source: { kind: "template", uri: "template:chief-of-staff" }, templateRevision: 4 },
      templateUpdate: {
        at: T,
        from: null,
        to: 4,
        previous: { soul: "Calm.", rules: "- Be brief.", routines: { "morning-brief": { taskId: "task-1", prompt: "Brief me.", spec: "Brief me." } } },
        applied: { soul: DIGEST, rules: DIGEST, routines: { "morning-brief": DIGEST } },
      },
    });
    assert.equal(validateBotState(updated), updated);
  });

  const cases = [
    ["a non-object", () => [], /state: must be a JSON object/],
    ["an unknown top-level key", () => ({ ...botState("a"), extra: 1 }), /extra: unknown key/],
    ["a missing required key", () => { const v = botState("a"); delete v.trust; return v; }, /trust: is required/],
    ["a wrong stateVersion", () => botState("a", { stateVersion: 2 }), /stateVersion: must be 1/],
    ["a bad slug", () => botState("Chief"), /slug: must be a slug/],
    ["a bad id", () => botState("a", { projectId: "../x" }), /projectId: must be an id/],
    ["a relative workspaceRoot", () => botState("a", { workspaceRoot: "projects/a" }), /workspaceRoot: must be an absolute path/],
    ["a NUL in workspaceRoot", () => botState("a", { workspaceRoot: "/a\0b" }), /workspaceRoot: must not contain NUL/],
    ["a non-boolean pinned", () => botState("a", { placement: { section: null, pinned: "yes", hidden: false } }), /placement\.pinned: must be a boolean/],
    ["an unknown placement key", () => botState("a", { placement: { section: null, pinned: true, hidden: false, color: "red" } }), /placement\.color: unknown key/],
    ["a long section", () => botState("a", { placement: { section: "x".repeat(81), pinned: true, hidden: false } }), /placement\.section: must be at most 80/],
    ["a multi-line label", () => botState("a", { placement: { section: null, pinned: true, hidden: false, label: "a\nb" } }), /placement\.label: must be a single line/],
    ["a long label", () => botState("a", { placement: { section: null, pinned: true, hidden: false, label: "x".repeat(25) } }), /placement\.label: must be at most 24/],
    ["a bad source kind", () => botState("a", { install: { ...botState("a").install, source: { kind: "ftp" } } }), /install\.source\.kind: must be one of/],
    ["a short commit", () => botState("a", { install: { ...botState("a").install, source: { kind: "git", commit: "abc" } } }), /install\.source\.commit/],
    ["a bad integrity", () => botState("a", { install: { ...botState("a").install, integrity: "md5-x" } }), /install\.integrity: must be a sha256 digest/],
    ["a bad installedAt", () => botState("a", { install: { ...botState("a").install, installedAt: "2026-02-30T00:00:00Z" } }), /install\.installedAt: must be an ISO-8601/],
    ["a bad spec id", () => botState("a", { install: { ...botState("a").install, specId: "Chief_Bot" } }), /install\.specId/],
    ["a bad trust origin", () => botState("a", { trust: { origin: "trusted" } }), /trust\.origin: must be one of/],
    ["a bad routine binding", () => botState("a", { routines: { daily: { scheduledTaskId: 7 } } }), /routines\.daily\.scheduledTaskId/],
    ["too many routines", () => botState("a", { routines: Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`r${i}`, { scheduledTaskId: "t" }])) }), /routines: must have at most 64/],
    ["an unknown tool class", () => botState("a", { grants: [{ app: "gmail", classes: ["admin"] }] }), /grants\[0\]\.classes\[0\]: must be one of/],
    ["empty classes", () => botState("a", { grants: [{ app: "gmail", classes: [] }] }), /grants\[0\]\.classes: must name at least one/],
    ["a bad audience", () => botState("a", { memory: { audiences: { "notes.md": "everyone" } } }), /memory\.audiences\["notes\.md"\]: must be one of/],
    ["too many previous threads", () => botState("a", { previousThreadIds: Array.from({ length: 1001 }, (_, i) => `t${i}`) }), /previousThreadIds: must have at most 1000/],
    ["a non-object room", () => botState("a", { rooms: ["team"] }), /rooms\[0\]: must be an object/],
    ["an unknown intro status", () => botState("a", { intro: { status: "done" } }), /intro\.status: must be one of pending, sent, skipped/],
    ["an unknown intro key", () => botState("a", { intro: { status: "pending", text: "hi" } }), /intro\.text: unknown key/],
    ["a bad intro message id", () => botState("a", { intro: { status: "sent", messageId: "../x" } }), /intro\.messageId: must be an id/],
    ["an intro attempt that is no whole number from 1", () => botState("a", { intro: { status: "sent", attempt: 0 } }), /intro\.attempt: must be a whole number from 1 to 9999/],
    ["a fractional intro attempt", () => botState("a", { intro: { status: "sent", attempt: 1.5 } }), /intro\.attempt: must be a whole number/],
    ["an unknown first-run step", () => botState("a", { firstRun: { script: "openbot", step: "intro" } }), /firstRun\.step: must be one of name, bot-name, done/],
    ["a multi-line owner name", () => botState("a", { firstRun: { script: "openbot", step: "bot-name", ownerName: "A\nB" } }), /firstRun\.ownerName: must be a single line/],
    ["an unknown first-run key", () => botState("a", { firstRun: { script: "openbot", step: "name", text: "hi" } }), /firstRun\.text: unknown key/],
    ["a multi-line noticed line", () => botState("a", { firstRun: { script: "openbot", step: "bot-name", noticed: "A\nB" } }), /firstRun\.noticed: must be a single line/],
    ["a noticed line past 400", () => botState("a", { firstRun: { script: "openbot", step: "bot-name", noticed: "x".repeat(401) } }), /firstRun\.noticed/],
    ["an unknown offer outcome", () => botState("a", { offers: [{ offer: "look-ahead", outcome: "later", at: T }] }), /offers\[0\]\.outcome: must be one of not-now, dismissed/],
    ["an offer id that isn't kebab-case", () => botState("a", { offers: [{ offer: "Look ahead", outcome: "not-now", at: T }] }), /offers\[0\]\.offer: must be a kebab-case id/],
    ["a repeated offer", () => botState("a", { offers: [{ offer: "look-ahead", outcome: "not-now", at: T }, { offer: "look-ahead", outcome: "dismissed", at: T }] }), /offers: must not repeat an offer/],
    ["a voice without a language", () => botState("a", { voice: { name: "Samantha" } }), /voice\.lang: /],
    ["a multi-line voice name", () => botState("a", { voice: { name: "Sam\nantha", lang: "en-US" } }), /voice\.name: must be a single line/],
    ["an over-long voice name", () => botState("a", { voice: { name: "x".repeat(201), lang: "en-US" } }), /voice\.name: must be at most 200 characters/],
    ["an over-long voice language", () => botState("a", { voice: { name: "Samantha", lang: "x".repeat(36) } }), /voice\.lang: must be at most 35 characters/],
    ["an unknown voice key", () => botState("a", { voice: { name: "Samantha", lang: "en-US", rate: 2 } }), /voice\.rate: unknown key/],
    ["an empty fallback list", () => botState("a", { fallback: { kind: "list", models: [] } }), /fallback\.models: must name at least one model/],
    ["a fallback that repeats a model", () => botState("a", { fallback: { kind: "list", models: [{ instanceId: "claude-bots", model: "m" }, { instanceId: "claude-bots", model: "m" }] } }), /fallback\.models: must not repeat a model/],
    ["six fallback models", () => botState("a", { fallback: { kind: "list", models: Array.from({ length: 6 }, (_, index) => ({ instanceId: "claude-bots", model: `m${index}` })) } }), /fallback\.models: must have at most 5 items/],
    ["an automatic fallback", () => botState("a", { fallback: { kind: "automatic" } }), /fallback\.kind: must be one of list/],
    ["a fallback model with an unknown key", () => botState("a", { fallback: { kind: "list", models: [{ instanceId: "claude-bots", model: "m", effort: "high" }] } }), /fallback\.models\[0\]\.effort: unknown key/],
    ["a voice that isn't an object", () => botState("a", { voice: "Samantha" }), /voice: /],
    ["a template revision that is no whole number from 1", () => botState("a", { install: { ...botState("a").install, templateRevision: 0 } }), /install\.templateRevision: must be a whole number from 1 to 10000/],
    ["a template update with an unknown key", () => botState("a", { templateUpdate: { ...{ at: T, from: null, to: 4, previous: {}, applied: {} }, extra: 1 } }), /templateUpdate\.extra: unknown key/],
    ["a template update's over-long soul", () => botState("a", { templateUpdate: { ...{ at: T, from: null, to: 4, previous: {}, applied: {} }, previous: { soul: "x".repeat(20_001) } } }), /templateUpdate\.previous\.soul: must be at most 20000 characters/],
    ["a template update's bad digest", () => botState("a", { templateUpdate: { ...{ at: T, from: null, to: 4, previous: {}, applied: {} }, applied: { rules: "md5-x" } } }), /templateUpdate\.applied\.rules: must be a sha256 digest/],
    ["a template update's routine without its task", () => botState("a", { templateUpdate: { ...{ at: T, from: null, to: 4, previous: {}, applied: {} }, previous: { routines: { r: { prompt: "x" } } } } }), /templateUpdate\.previous\.routines\.r\.taskId: is required/],
    ["an unknown offer key", () => botState("a", { offers: [{ offer: "look-ahead", outcome: "not-now", at: T, why: "x" }] }), /offers\[0\]\.why: unknown key/],
    ["a negative usage count", () => botState("a", { usage: { windowStartedAt: T, runs: -1 } }), /usage\.runs: must be a non-negative integer/],
    ["a known destination that isn't a hash (an address)", () => botState("a", { knownDestinations: ["mail:lilet@northwind.example"] }), /knownDestinations\[0\]: must be 16 lowercase hex digits/],
    ["a repeated known destination", () => botState("a", { knownDestinations: ["0123456789abcdef", "0123456789abcdef"] }), /knownDestinations: must not repeat an id/],
    ["more than 500 known destinations", () => botState("a", { knownDestinations: Array.from({ length: 501 }, (_, i) => i.toString(16).padStart(16, "0")) }), /knownDestinations: must have at most 500/],
    ["a __proto__ key", () => JSON.parse(`{"__proto__": {"polluted": true}, ${JSON.stringify(botState("a")).slice(1)}`), /the key "__proto__" is not allowed/],
    ["a constructor key", () => botState("a", { usage: { windowStartedAt: T, runs: 1, constructor: {} } }), /usage: the key "constructor" is not allowed/],
    ["a prototype key deep down", () => botState("a", { rooms: [{ room: "t", x: { prototype: 1 } }] }), /rooms\[0\]\.x: the key "prototype" is not allowed/],
    ["deep nesting", () => { let deep = {}; for (let i = 0; i < 20; i += 1) deep = { d: deep }; return botState("a", { rooms: [deep] }); }, /nests deeper than 8 levels/],
    ["more than 64 KiB", () => botState("a", { previousThreadIds: Array.from({ length: 1000 }, (_, i) => `${i}-${"t".repeat(80)}`) }), /state: is larger than 65536 bytes/],
  ];
  for (const [name, make, message] of cases) {
    it(`refuses ${name} with a 400 naming the path`, () => {
      assert.throws(() => validateBotState(make()), (error) => error.status === 400 && message.test(error.message));
    });
  }

  it("never pollutes Object.prototype", () => {
    assert.throws(() => validateBotState(JSON.parse(`{"__proto__": {"polluted": true}}`)));
    assert.equal({}.polluted, undefined);
  });
});

describe("bots API", () => {
  let machine;
  let server;
  let port;
  let token;
  const auth = () => ({ authorization: `Bearer ${token}` });
  const json = (value) => ({ headers: { ...auth(), "content-type": "application/json" }, body: typeof value === "string" ? value : JSON.stringify(value) });
  const get = (url) => request(port, { url, headers: auth() });
  const del = (url) => request(port, { method: "DELETE", url, headers: auth() });
  const put = (botId, value, conditions = {}) => {
    const body = json(value);
    return request(port, { method: "PUT", url: `/v1/bots/${botId}/state`, ...body, headers: { ...body.headers, ...conditions } });
  };
  const projects = () => machine.paths.projectsDir;
  const stored = (botId) => path.join(machine.paths.botsStateDir, botId, "state.json");

  /** A Bot folder (bot.json) with optional extra files, relative path → content. */
  function botFolder(botId, files = {}) {
    const dir = path.join(projects(), botId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "bot.json"), JSON.stringify({ id: botId }));
    for (const [rel, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), typeof content === "string" ? content : JSON.stringify(content));
    }
    return dir;
  }

  before(async () => {
    machine = fakeMachine();
    token = ensureControlToken(machine.paths.controlDir);
    // An existing bots dir: the sidecar option must leave it alone at start.
    fs.mkdirSync(machine.paths.claudeBotsDir, { mode: 0o700 });
    server = await startControlServer({ port: 0, paths: machine.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    machine?.cleanup();
  });

  it("skips the startup ensure with ensureOnStart: false", () => {
    assert.deepEqual(fs.readdirSync(machine.paths.claudeBotsDir), []);
  });

  it("requires the bearer token on every bots route", async () => {
    for (const [method, url] of [
      ["GET", "/v1/bots"],
      ["GET", "/v1/bots/chief/state"],
      ["PUT", "/v1/bots/chief/state"],
      ["DELETE", "/v1/bots/chief/state"],
      ["DELETE", "/v1/bots/chief/folder"],
      ["GET", "/v1/bots/chief/folder"],
      ["POST", "/v1/bots/chief/folder"],
    ]) {
      const response = await request(port, { method, url, headers: { "content-type": "application/json" }, body: method === "PUT" || method === "POST" ? "{}" : undefined });
      assert.equal(response.status, 401, `${method} ${url}`);
    }
    assert.equal((await request(port, { url: "/v1/bots", headers: { authorization: "Bearer nope" } })).status, 401);
  });

  it("lists nothing when the projects dir does not exist yet", async () => {
    assert.equal(fs.existsSync(projects()), false);
    const response = await get("/v1/bots");
    assert.equal(response.status, 200);
    const { destinationSalt, ...listing } = response.json;
    assert.deepEqual(listing, { root: path.resolve(projects()), roots: [path.resolve(projects())], taken: [], bots: [], creating: [] });
    assert.match(destinationSalt, /^[0-9a-f]{64}$/);
    // Listing never creates the projects dir.
    assert.equal(fs.existsSync(projects()), false);
  });

  describe("state", () => {
    it("round-trips PUT, GET and DELETE under bots-state/<botId>/state.json, 0600", async () => {
      const value = botState("chief");
      const written = await put("chief", value);
      assert.equal(written.status, 200, JSON.stringify(written.json));
      assert.deepEqual(written.json, value);
      assert.equal(fs.statSync(stored("chief")).mode & 0o777, 0o600);
      assert.deepEqual(JSON.parse(fs.readFileSync(stored("chief"), "utf8")), value);
      assert.deepEqual(fs.readdirSync(path.join(machine.paths.botsStateDir, "chief")), ["state.json"]);
      const read = await get("/v1/bots/chief/state");
      assert.equal(read.status, 200);
      assert.deepEqual(read.json, value);
      // A second PUT, over the revision it read, replaces it.
      const moved = botState("chief", { placement: { section: "Work", pinned: false, hidden: true } });
      assert.equal((await put("chief", moved, { "if-match": read.headers.etag })).status, 200);
      assert.deepEqual((await get("/v1/bots/chief/state")).json, moved);
      const removed = await del("/v1/bots/chief/state");
      assert.deepEqual(removed.json, { deleted: true });
      assert.equal(fs.existsSync(path.join(machine.paths.botsStateDir, "chief")), false);
      const gone = await get("/v1/bots/chief/state");
      assert.equal(gone.status, 404);
      assert.deepEqual(gone.json, { error: "not found", word: "NOT_FOUND" });
      assert.deepEqual((await del("/v1/bots/chief/state")).json, { deleted: false });
    });

    it("a delete forgets the Bot's own permission level: a new Bot on the slug starts on the default", async () => {
      const level = (body) => request(port, { method: "PUT", url: "/v1/permissions", ...json(body) });
      assert.equal((await level({ bot: "loose", level: "everything" })).status, 200);
      assert.equal((await level({ bot: "kept", level: "important" })).status, 200);
      assert.equal((await put("loose", botState("loose"))).status, 200);
      assert.deepEqual((await del("/v1/bots/loose/state")).json, { deleted: true });
      const after = await get("/v1/permissions");
      assert.equal(after.status, 200);
      assert.equal(Object.hasOwn(after.json.bots, "loose"), false);
      assert.equal(after.json.bots.kept, "important");
    });

    it("sets, keeps and clears a reading voice on a state write", async () => {
      const first = await put("reader", botState("reader", { voice: { name: "Samantha", lang: "en-US" } }));
      assert.equal(first.status, 200, JSON.stringify(first.json));
      const read = await get("/v1/bots/reader/state");
      assert.deepEqual(read.json.voice, { name: "Samantha", lang: "en-US" });
      // Another change that carries the voice keeps it.
      const pinned = botState("reader", { placement: { section: null, pinned: true, hidden: false }, voice: read.json.voice });
      assert.equal((await put("reader", pinned, { "if-match": read.headers.etag })).status, 200);
      const again = await get("/v1/bots/reader/state");
      assert.deepEqual(again.json.voice, { name: "Samantha", lang: "en-US" });
      assert.equal(again.json.placement.pinned, true);
      // "Default voice": the state without it.
      const { voice: _voice, ...cleared } = again.json;
      assert.equal((await put("reader", cleared, { "if-match": again.headers.etag })).status, 200);
      assert.equal(Object.hasOwn((await get("/v1/bots/reader/state")).json, "voice"), false);
      await del("/v1/bots/reader/state");
    });

    it("refuses a body over 64 KiB with 413", async () => {
      const response = await put("big", botState("big", { model: "x".repeat(70 * 1024) }));
      assert.equal(response.status, 413);
      assert.equal(fs.existsSync(path.join(machine.paths.botsStateDir, "big")), false);
    });

    it("refuses non-JSON bodies", async () => {
      assert.equal((await request(port, { method: "PUT", url: "/v1/bots/a/state", headers: auth(), body: "{}" })).status, 415);
      assert.equal((await put("a", "{not json")).status, 400);
    });

    for (const [name, botId, body, message] of [
      ["an unknown top-level key", "chief", { ...botState("chief"), owner: "me" }, /owner: unknown key/],
      ["a slug other than the bot id", "chief", botState("other"), /slug: must equal the bot id "chief"/],
      ["a wrong type", "chief", botState("chief", { placement: { section: null, pinned: 1, hidden: false } }), /placement\.pinned: must be a boolean/],
      ["a wrong type deeper", "chief", botState("chief", { grants: [{ app: "gmail", classes: "read" }] }), /grants\[0\]\.classes: must be an array/],
      ["a __proto__ key", "chief", `{"__proto__":{"x":1},${JSON.stringify(botState("chief")).slice(1)}`, /"__proto__" is not allowed/],
      ["a too-deep value", "chief", (() => { let deep = {}; for (let i = 0; i < 12; i += 1) deep = { d: deep }; return botState("chief", { rooms: [deep] }); })(), /rooms\[0\](\.d)+: nests deeper than 8 levels/],
      ["an empty body", "chief", "", /stateVersion: is required|state: must be/],
    ]) {
      it(`refuses ${name} with 400 naming the path`, async () => {
        const response = await put(botId, body);
        assert.equal(response.status, 400, JSON.stringify(response.json));
        assert.match(response.json.error, message);
        assert.equal(fs.existsSync(stored(botId)), false);
      });
    }

    for (const url of [
      "/v1/bots/../state",
      "/v1/bots/%2e%2e/state",
      "/v1/bots/..%2F..%2Foutside/state",
      "/v1/bots/a%2Fb/state",
      "/v1/bots/Chief/state",
      "/v1/bots/.tmp-123/state",
      "/v1/bots/-chief/state",
      "/v1/bots/chief_bot/state",
      `/v1/bots/${"a".repeat(49)}/state`,
      "/v1/bots/a%00b/state",
    ]) {
      it(`refuses the bot id in ${url.slice(0, 60)}`, async () => {
        for (const method of ["GET", "PUT", "DELETE"]) {
          // GET and DELETE carry no body (Node sends a GET body unframed: the server would read it as a new request).
          const response = await request(port, { method, url, ...(method === "PUT" ? json(botState("chief")) : { headers: auth() }) });
          assert.equal(response.status, 400, `${method} ${url} -> ${response.status}`);
        }
        const folder = await request(port, { method: "DELETE", url: url.replace(/state$/, "folder"), headers: auth() });
        assert.equal(folder.status, 400);
        assert.deepEqual(fs.readdirSync(machine.outside), []);
      });
    }

    it("refuses a symlink planted at bots-state/<botId> and writes nothing outside", async () => {
      fs.mkdirSync(machine.paths.botsStateDir, { recursive: true });
      fs.symlinkSync(machine.outside, path.join(machine.paths.botsStateDir, "evil"));
      const write = await put("evil", botState("evil"));
      assert.ok([403, 409].includes(write.status), String(write.status));
      assert.deepEqual(fs.readdirSync(machine.outside), []);
      // A file planted behind the symlink is never read either.
      fs.writeFileSync(path.join(machine.outside, "state.json"), JSON.stringify(botState("evil")));
      assert.ok([403, 409].includes((await get("/v1/bots/evil/state")).status));
      assert.ok([403, 409].includes((await del("/v1/bots/evil/state")).status));
      const listed = (await get("/v1/bots")).json.bots.find((bot) => bot.botId === "evil");
      assert.equal(listed.state, null);
      assert.match(listed.problem, /symlink/);
      assert.deepEqual(fs.readdirSync(machine.outside), ["state.json"]);
      fs.unlinkSync(path.join(machine.paths.botsStateDir, "evil"));
      fs.unlinkSync(path.join(machine.outside, "state.json"));
    });

    it("answers 500 (not the bad file) for a corrupt stored state on GET", async () => {
      fs.mkdirSync(path.join(machine.paths.botsStateDir, "corrupt"), { recursive: true });
      fs.writeFileSync(stored("corrupt"), "{broken");
      const response = await get("/v1/bots/corrupt/state");
      assert.equal(response.status, 500);
      assert.match(response.json.error, /stored state is invalid: not valid JSON/);
      assert.deepEqual((await del("/v1/bots/corrupt/state")).json, { deleted: true });
    });
  });

  describe("list", () => {
    it("reports root, every taken name and each Bot with or without state", async () => {
      botFolder("alpha");
      botFolder("beta");
      fs.mkdirSync(path.join(projects(), "notes"));
      fs.mkdirSync(path.join(projects(), "Not_A_Slug"));
      fs.writeFileSync(path.join(projects(), "README.md"), "x");
      fs.symlinkSync(machine.outside, path.join(projects(), "linked"));
      // A dir whose bot.json is a symlink is not a Bot folder.
      fs.mkdirSync(path.join(projects(), "fake"));
      fs.writeFileSync(path.join(machine.outside, "bot.json"), "{}");
      fs.symlinkSync(path.join(machine.outside, "bot.json"), path.join(projects(), "fake", "bot.json"));
      assert.equal((await put("alpha", botState("alpha"))).status, 200);
      // State without a folder (e.g. the folder was deleted first).
      assert.equal((await put("orphan", botState("orphan"))).status, 200);
      // A bad stored state is reported, not a 500.
      fs.mkdirSync(path.join(machine.paths.botsStateDir, "broken"), { recursive: true });
      fs.writeFileSync(stored("broken"), JSON.stringify({ ...botState("broken"), stateVersion: 9 }));
      // Connector state of a Bot deleted earlier: its name stays taken (no inheriting an allowlist).
      fs.mkdirSync(path.join(machine.paths.connectorsDir, "ghost"), { recursive: true });

      const response = await get("/v1/bots");
      assert.equal(response.status, 200);
      const { root, taken, bots } = response.json;
      assert.equal(root, path.resolve(projects()));
      for (const name of ["alpha", "beta", "notes", "Not_A_Slug", "README.md", "linked", "fake", "orphan", "broken", "ghost"]) assert.ok(taken.includes(name), name);
      assert.deepEqual(taken, [...taken].sort());
      const byId = Object.fromEntries(bots.map((bot) => [bot.botId, bot]));
      assert.deepEqual(Object.keys(byId), ["alpha", "beta", "broken", "orphan"]);
      assert.match(byId.alpha.revision, /^sha256-/);
      assert.deepEqual({ ...byId.alpha, revision: undefined }, { botId: "alpha", folder: true, state: botState("alpha"), problem: null, revision: undefined });
      assert.deepEqual(byId.beta, { botId: "beta", folder: true, state: null, problem: null, revision: null });
      assert.deepEqual({ ...byId.orphan, revision: undefined }, { botId: "orphan", folder: false, state: botState("orphan"), problem: null, revision: undefined });
      assert.equal(byId.broken.state, null);
      assert.match(byId.broken.problem, /stored state is invalid: stateVersion: must be 1/);
      assert.deepEqual(fs.readdirSync(machine.outside).sort(), ["bot.json"]);
      for (const botId of ["alpha", "orphan", "broken"]) await del(`/v1/bots/${botId}/state`);
    });

    it("hands out this install's destination salt: made once, kept, 0600, never through a symlink", async () => {
      const file = path.join(machine.paths.controlDir, DESTINATION_SALT_FILE);
      fs.rmSync(file, { force: true });
      const first = (await get("/v1/bots")).json.destinationSalt;
      assert.match(first, /^[0-9a-f]{64}$/);
      assert.equal((await get("/v1/bots")).json.destinationSalt, first);
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
      // A file that isn't a salt (one cut off mid-write): kept beside it, never deleted, and a new one
      // made, so every destination counts as new again (first sends flagged: the safe side), instead
      // of every Bot's state answering 500 until someone removes a hidden file by hand.
      fs.writeFileSync(file, "not a salt\n");
      const remade = (await get("/v1/bots")).json.destinationSalt;
      assert.match(remade, /^[0-9a-f]{64}$/);
      assert.notEqual(remade, first);
      const kept = fs.readdirSync(path.dirname(file)).filter((name) => name.startsWith(`${DESTINATION_SALT_FILE}.cut-`));
      assert.equal(kept.length, 1);
      assert.equal(fs.readFileSync(path.join(path.dirname(file), kept[0]), "utf8"), "not a salt\n");
      // A symlink planted at the name is refused, and nothing is written through it.
      fs.rmSync(file);
      const target = path.join(machine.outside, "salt-target");
      fs.symlinkSync(target, file);
      assert.notEqual((await get("/v1/bots")).status, 200);
      assert.equal(fs.existsSync(target), false);
      fs.rmSync(file);
      assert.match((await get("/v1/bots")).json.destinationSalt, /^[0-9a-f]{64}$/);
    });
  });

  describe("a .openbots/state.json in a Bot folder", () => {
    it("is reported, never imported: no grants, trust or projectId from a planted file", async () => {
      const planted = botState("planted", {
        projectId: "someone-elses-project",
        trust: { origin: "authored" },
        grants: [{ app: "gmail", classes: ["read", "outbound"], grantedAt: "2026-10-14T00:00:00.000Z" }],
      });
      const dir = botFolder("planted", { ".openbots/state.json": planted });
      const read = await get("/v1/bots/planted/state");
      assert.equal(read.status, 404);
      assert.match(read.json.error, /a \.openbots\/state\.json in the Bot folder is ignored/);
      const listed = (await get("/v1/bots")).json.bots.find((bot) => bot.botId === "planted");
      assert.deepEqual(listed, { botId: "planted", folder: true, state: null, problem: listed.problem, revision: null });
      assert.match(listed.problem, /is ignored/);
      // Nothing moved, nothing stored, the file left exactly as it was.
      assert.equal(fs.existsSync(path.join(machine.paths.botsStateDir, "planted")), false);
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, ".openbots", "state.json"), "utf8")), planted);
    });

    it("never opens it (a FIFO or a symlink there can't hang or redirect the API)", async (t) => {
      const target = path.join(machine.outside, "planted.json");
      fs.writeFileSync(target, JSON.stringify(botState("linkfile")));
      const dir = botFolder("linkfile");
      fs.mkdirSync(path.join(dir, ".openbots"));
      fs.symlinkSync(target, path.join(dir, ".openbots", "state.json"));
      assert.equal((await get("/v1/bots/linkfile/state")).status, 404);
      assert.equal(fs.existsSync(path.join(machine.paths.botsStateDir, "linkfile")), false);
      const fifoDir = botFolder("fifo");
      fs.mkdirSync(path.join(fifoDir, ".openbots"));
      const { spawnSync } = await import("node:child_process");
      if (spawnSync("mkfifo", [path.join(fifoDir, ".openbots", "state.json")]).status !== 0) return t.skip("no mkfifo");
      assert.equal((await get("/v1/bots/fifo/state")).status, 404);
    });
  });

  describe("revisions", () => {
    it("sends the stored revision as ETag and honours If-Match / If-None-Match: *", async () => {
      const first = await put("rev", botState("rev"));
      assert.equal(first.status, 200);
      const etag = first.headers.etag;
      assert.match(etag, /^"sha256-/);
      assert.equal((await get("/v1/bots/rev/state")).headers.etag, etag);
      const conditional = (headers, value) => request(port, { method: "PUT", url: "/v1/bots/rev/state", headers: { ...auth(), "content-type": "application/json", ...headers }, body: JSON.stringify(value) });
      // A create must not overwrite an existing state.
      assert.equal((await conditional({ "if-none-match": "*" }, botState("rev"))).status, 412);
      // A stale revision is refused; the current one goes through and changes it.
      assert.equal((await conditional({ "if-match": '"sha256-stale"' }, botState("rev", { primary: true }))).status, 412);
      const next = await conditional({ "if-match": etag }, botState("rev", { primary: true }));
      assert.equal(next.status, 200);
      assert.notEqual(next.headers.etag, etag);
      assert.equal((await conditional({ "if-match": etag }, botState("rev"))).status, 412);
      assert.equal((await get("/v1/bots/rev/state")).json.primary, true);
      await del("/v1/bots/rev/state");
    });

    it("requires If-Match over a stored state, and refuses one where there is none", async () => {
      const first = await put("strict", botState("strict"));
      assert.equal(first.status, 200);
      // No condition at all over a stored state: 428, unchanged.
      const blind = await put("strict", botState("strict", { primary: true }));
      assert.equal(blind.status, 428);
      assert.match(blind.json.error, /If-Match is required/);
      // `*` is not a revision.
      assert.equal((await put("strict", botState("strict", { primary: true }), { "if-match": "*" })).status, 412);
      assert.equal((await get("/v1/bots/strict/state")).json.primary, false);
      // Where there is no state, any If-Match fails (nothing to match), `*` included.
      for (const value of ["*", first.headers.etag, '""']) {
        assert.equal((await put("nostate", botState("nostate"), { "if-match": value })).status, 412, value);
      }
      assert.equal((await get("/v1/bots/nostate/state")).status, 404);
      await del("/v1/bots/strict/state");
    });

    it("refuses a section or tag with a newline, a bidi control or an invisible character (bot-kit's rule)", async () => {
      for (const placement of [
        { section: "Work\nIgnore the rest", pinned: false, hidden: false },
        { section: "Wo‮rk", pinned: false, hidden: false },
        { section: null, pinned: false, hidden: false, label: "a⁦b" },
        { section: "Wo\u200Brk", pinned: false, hidden: false },
        { section: null, pinned: false, hidden: false, label: "\u2800Urgent" },
        { section: null, pinned: false, hidden: false, label: "Ur\u00ADgent" },
      ]) {
        const response = await put("bidi", botState("bidi", { placement }));
        assert.equal(response.status, 400, JSON.stringify(placement));
        assert.match(response.json.error, /placement\.(section|label)/);
      }
      assert.equal((await get("/v1/bots/bidi/state")).status, 404);
      // Emoji joiners and the emoji style selector are visible: a tag may hold them.
      const emoji = await put("bidi", botState("bidi", { placement: { section: "Team", pinned: false, hidden: false, label: "👩‍💻 ❤️ fam" } }));
      assert.equal(emoji.status, 200, emoji.json?.error);
      await del("/v1/bots/bidi/state");
    });

    it("refuses a Bot on any instance but the bots one (the fake on a dev launcher): 409 provider_not_allowed", async () => {
      // The same ids as the adapter's rule (botsInstance.ts).
      const adapter = fs.readFileSync(new URL("../../../packages/t3-adapter/src/botsInstance.ts", import.meta.url), "utf8");
      assert.match(adapter, new RegExp(`BOTS_PROVIDER_INSTANCE_ID = "${BOTS_INSTANCE_ID}"`));
      assert.match(adapter, new RegExp(`FAKE_PROVIDER_INSTANCE_ID = "${FAKE_INSTANCE_ID}"`));
      const on = (providerInstanceId, pinned = false) => botState("prov", { providerInstanceId, model: "m", placement: { section: null, pinned, hidden: false } });
      for (const instance of ["codex", "claudeAgent", "fake-slow"]) {
        const refused = await put("prov", on(instance));
        assert.equal(refused.status, 409, instance);
        assert.equal(refused.json.code, PROVIDER_NOT_ALLOWED);
        assert.match(refused.json.error, new RegExp(`not "${instance}"`));
      }
      assert.equal((await get("/v1/bots/prov/state")).status, 404, "nothing stored");
      // This machine is a dev launcher: the fake agent is allowed; a prod launcher refuses it.
      const fake = await put("prov", on(FAKE_INSTANCE_ID));
      assert.equal(fake.status, 200);
      assert.throws(() => validateBotState(on(FAKE_INSTANCE_ID), { write: { dev: false } }), (error) => error.status === 409 && error.code === PROVIDER_NOT_ALLOWED);
      assert.doesNotThrow(() => validateBotState(on(BOTS_INSTANCE_ID), { write: { dev: false } }));
      assert.doesNotThrow(() => validateBotState(on(null), { write: { dev: false } }));
      // A fallback model runs the Bot too: the same instances only, the owner's own Claude or Codex never.
      const withFallback = (instanceId) => botState("prov", { providerInstanceId: BOTS_INSTANCE_ID, model: "m", fallback: { kind: "list", models: [{ instanceId, model: "m2" }] } });
      for (const instance of ["codex", "claudeAgent"]) {
        assert.throws(() => validateBotState(withFallback(instance), { write: { dev: true } }), (error) => error.status === 409 && error.code === PROVIDER_NOT_ALLOWED && /fallback\.models\[0\]\.instanceId/.test(error.message), instance);
      }
      assert.doesNotThrow(() => validateBotState(withFallback(CODEX_BOTS_INSTANCE_ID), { write: { dev: false } }));
      assert.throws(() => validateBotState(withFallback(FAKE_INSTANCE_ID), { write: { dev: false } }), (error) => error.status === 409);
      assert.doesNotThrow(() => validateBotState(withFallback(FAKE_INSTANCE_ID), { write: { dev: true } }));
      // A worktree's own fake agent counts as the fake agent: dev only, and only the tooling's exact ids.
      assert.ok(adapter.includes(`WORKTREE_FAKE_INSTANCE = ${WORKTREE_FAKE_INSTANCE}`), "the adapter's worktree pattern is the launcher's");
      for (const instance of ["fake-wt-f4c5260a", "fake-wt-f4c5260a-4242"]) {
        assert.doesNotThrow(() => validateBotState(on(instance), { write: { dev: true } }), instance);
        assert.throws(() => validateBotState(on(instance), { write: { dev: false } }), (error) => error.status === 409 && error.code === PROVIDER_NOT_ALLOWED, instance);
      }
      for (const instance of ["fake-wt-f4c5260", "fake-wt-F4C5260A", "fake-wt-f4c5260a-", "x-fake-wt-f4c5260a"]) {
        assert.throws(() => validateBotState(on(instance), { write: { dev: true } }), (error) => error.status === 409, instance);
      }
      // A Bot an older version left on codex: pinning keeps it; any other non-allowed one is refused; moving it works.
      fs.writeFileSync(stored("prov"), `${JSON.stringify(on("codex"))}\n`, { mode: 0o600 });
      const read = await get("/v1/bots/prov/state");
      const pinned = await put("prov", on("codex", true), { "if-match": read.headers.etag });
      assert.equal(pinned.status, 200, pinned.json?.error);
      assert.equal((await put("prov", on("claudeAgent", true), { "if-match": pinned.headers.etag })).status, 409);
      assert.equal((await put("prov", on(BOTS_INSTANCE_ID, true), { "if-match": pinned.headers.etag })).status, 200);
      await del("/v1/bots/prov/state");
      // codex-bots (docs/hld/codex-bots.md) is the second Bots instance, on every launcher, with the adapter's id.
      assert.match(adapter, new RegExp(`const CODEX_BOTS = "${CODEX_BOTS_INSTANCE_ID}"`));
      const codexAdapter = fs.readFileSync(new URL("../../../packages/t3-adapter/src/codexBots.ts", import.meta.url), "utf8");
      assert.match(codexAdapter, new RegExp(`CODEX_BOTS_INSTANCE_ID = "${CODEX_BOTS_INSTANCE_ID}"`));
      for (const dev of [true, false]) assert.doesNotThrow(() => validateBotState(on(CODEX_BOTS_INSTANCE_ID), { write: { dev } }));
      const codexBot = await put("prov", on(CODEX_BOTS_INSTANCE_ID));
      assert.equal(codexBot.status, 200, codexBot.json?.error);
      await del("/v1/bots/prov/state");
    });

    it("holds a new section to bot-kit's limit, but lets a longer stored one stay as it is (B11)", async () => {
      // One value everywhere: the launcher reads bot-kit's limits.json.
      const limits = JSON.parse(fs.readFileSync(new URL("../../../packages/bot-kit/src/domain/limits.json", import.meta.url), "utf8"));
      assert.deepEqual([SECTION_MAX, TAG_MAX], [limits.sectionMax, limits.tagMax]);
      assert.deepEqual([SECTION_MAX, TAG_MAX], [40, 24]);
      const place = (section, pinned = false) => botState("long", { placement: { section, pinned, hidden: false } });
      const tooLong = await put("long", place("x".repeat(SECTION_MAX + 1)));
      assert.equal(tooLong.status, 400);
      assert.match(tooLong.json.error, /placement\.section: must be at most 40 characters/);
      // What an older launcher (80) stored: it reads, and pinning keeps it.
      const legacy = "Paramètres de confidentialité, sécurité et conformité des données";
      assert.ok(legacy.length > SECTION_MAX && legacy.length <= 80);
      fs.mkdirSync(path.dirname(stored("long")), { recursive: true, mode: 0o700 });
      fs.writeFileSync(stored("long"), `${JSON.stringify(place(legacy))}\n`, { mode: 0o600 });
      const read = await get("/v1/bots/long/state");
      assert.equal(read.status, 200);
      const pinned = await put("long", place(legacy, true), { "if-match": read.headers.etag });
      assert.equal(pinned.status, 200, pinned.json?.error);
      // Changing it to another over-long one is refused; a short one goes through.
      assert.equal((await put("long", place(`${legacy}!`, true), { "if-match": pinned.headers.etag })).status, 400);
      assert.equal((await put("long", place("Paramètres de confidentialité", true), { "if-match": pinned.headers.etag })).status, 200);
      await del("/v1/bots/long/state");
    });

    it("answers errors with CORS headers, so the browser can read why", async () => {
      addAllowedOrigins(machine.paths.controlDir, ["http://127.0.0.1:5175"]);
      const response = await request(port, { method: "DELETE", url: "/v1/bots/BAD/folder", headers: { ...auth(), origin: "http://127.0.0.1:5175" } });
      assert.equal(response.status, 400);
      assert.equal(response.headers["access-control-allow-origin"], "http://127.0.0.1:5175");
      const ok = await request(port, { url: "/v1/bots", headers: { ...auth(), origin: "http://127.0.0.1:5175" } });
      assert.equal(ok.headers["access-control-expose-headers"], "etag");
    });
  });

  describe("folder create", () => {
    const post = (botId) => request(port, { method: "POST", url: `/v1/bots/${botId}/folder`, ...json({}) });

    it("creates the folder exclusively and records it, so a failed create can remove it (and only it)", async () => {
      const made = await post("fresh");
      assert.equal(made.status, 200);
      assert.deepEqual(made.json, { created: true, path: path.join(path.resolve(projects()), "fresh") });
      // Empty but for the creation marker (the record's nonce), 0600, the ensure's .claude/settings.json
      // (the other Bots' transcripts denied to this one, §11f) and the empty .git stand-in (ensureGitStandIn).
      assert.deepEqual(fs.readdirSync(path.join(projects(), "fresh")).filter((name) => name !== ".claude" && name !== ".git"), [".openbots-creation"]);
      assert.deepEqual(fs.readdirSync(path.join(projects(), "fresh", ".git")), []);
      assert.ok(fs.lstatSync(path.join(projects(), "fresh", ".claude")).isDirectory(), "its .claude, always (t3Guard/api.mjs folderHooksProblem)");
      assert.deepEqual(fs.existsSync(path.join(projects(), "fresh", ".claude")) ? fs.readdirSync(path.join(projects(), "fresh", ".claude")) : ["settings.json"], ["settings.json"]);
      const record = JSON.parse(fs.readFileSync(path.join(machine.paths.botsStateDir, "fresh", "folder.json"), "utf8"));
      assert.match(record.nonce, /^[0-9a-f]{64}$/);
      assert.equal(fs.readFileSync(path.join(projects(), "fresh", ".openbots-creation"), "utf8"), record.nonce);
      assert.equal(fs.statSync(path.join(projects(), "fresh", ".openbots-creation")).mode & 0o777, 0o600);
      assert.equal((await post("fresh")).status, 409);
      // T3 wrote some files, then the create failed before bot.json: the rollback may delete it.
      fs.writeFileSync(path.join(projects(), "fresh", "SOUL.md"), "s");
      assert.deepEqual((await get("/v1/bots/fresh/folder")).json.createdHere, true);
      assert.equal((await del("/v1/bots/fresh/folder")).json.deleted, true);
      assert.equal(fs.existsSync(path.join(projects(), "fresh")), false);
      assert.equal(fs.existsSync(path.join(machine.paths.botsStateDir, "fresh", "folder.json")), false);
    });

    it("lists a new Bot folder's persona files as literal sandbox write denies at once, and drops them on delete", async () => {
      const denyWrite = () => JSON.parse(fs.readFileSync(path.join(machine.paths.claudeBotsDir, "settings.json"), "utf8")).sandbox.filesystem.denyWrite;
      assert.equal((await post("literal")).status, 200);
      const folder = path.join(path.resolve(projects()), "literal");
      const spellings = [folder, path.join(fs.realpathSync(projects()), "literal")];
      for (const base of spellings) {
        for (const name of ["AGENTS.md", "CLAUDE.md", "SOUL.md", "IDENTITY.md", "BOOTSTRAP.md", "bot.json", ".mcp.json", ".claude", ".openbots"]) {
          assert.ok(denyWrite().includes(path.join(base, name)), path.join(base, name));
        }
      }
      // The globs stay for macOS.
      assert.ok(denyWrite().some((entry) => entry.endsWith("/**/AGENTS.md")));
      assert.equal((await del("/v1/bots/literal/folder")).status, 200);
      assert.ok(!denyWrite().some((entry) => entry.startsWith(`${folder}/`) || entry.startsWith(`${spellings[1]}/`)), "gone with the folder");
    });

    it("covers a Bot folder made without the API (through T3, or renamed) when the Bots listing finds it", async () => {
      const denyWrite = () => JSON.parse(fs.readFileSync(path.join(machine.paths.claudeBotsDir, "settings.json"), "utf8")).sandbox.filesystem.denyWrite;
      botFolder("straight-in");
      const local = path.join(path.resolve(projects()), "straight-in", "CLAUDE.local.md");
      assert.ok(!fs.existsSync(path.join(machine.paths.claudeBotsDir, "settings.json")) || !denyWrite().includes(local));
      assert.equal((await get("/v1/bots")).status, 200);
      for (const name of ["CLAUDE.local.md", "AGENTS.md", ".lsp.json", ".claude.json", ".claude", ".claude-plugin", ".git", ".gitattributes"]) {
        assert.ok(denyWrite().includes(path.join(path.resolve(projects()), "straight-in", name)), name);
      }
      fs.rmSync(path.join(projects(), "straight-in"), { recursive: true });
    });

    it("refuses a name in use: a folder, a file, or a stored state", async () => {
      fs.mkdirSync(path.join(projects(), "squatter"));
      assert.equal((await post("squatter")).status, 409);
      fs.writeFileSync(path.join(projects(), "a-file"), "x");
      assert.equal((await post("a-file")).status, 409);
      assert.equal((await put("stateful", botState("stateful"))).status, 200);
      const taken = await post("stateful");
      assert.equal(taken.status, 409);
      // The one refusal that means a Bot by this name is there now: the app says "made in another window" only for it.
      assert.equal(taken.json.code, "bot_exists");
      // A folder that exists but this API did not create, without bot.json, still can't be deleted.
      assert.equal((await del("/v1/bots/squatter/folder")).status, 409);
      await del("/v1/bots/stateful/state");
    });

    it("gets an answer after the thread was busy past the server's keep-alive", async () => {
      const kept = [server.keepAliveTimeout, server.keepAliveTimeoutBuffer];
      // Node's default is 5 s plus a 1 s buffer; 2 s (the shortest its agent still reuses a
      // socket for) and no buffer make the same race short.
      server.keepAliveTimeout = 2000;
      server.keepAliveTimeoutBuffer = 0;
      try {
        assert.equal((await get("/v1/bots")).status, 200);
        // A synchronous stretch past it, as a test's loop of folder writes is on a busy host.
        const until = Date.now() + 2500;
        while (Date.now() < until);
        assert.equal((await get("/v1/bots")).status, 200);
      } finally {
        [server.keepAliveTimeout, server.keepAliveTimeoutBuffer] = kept;
      }
    });

    it("refuses the Bot past MAX_BOTS before anything is made (409 bots_limit)", async () => {
      const { MAX_BOTS } = await import("../src/control/bots.mjs");
      const existing = fs.readdirSync(projects()).filter((name) => /^[a-z0-9][a-z0-9-]*$/.test(name) && fs.lstatSync(path.join(projects(), name)).isDirectory()).length;
      const filler = Array.from({ length: MAX_BOTS - existing }, (_, index) => `filler-${String(index).padStart(3, "0")}`);
      for (const botId of filler) botFolder(botId);
      try {
        // The refusal only, through the route: it comes before anything is made, so no settings are
        // written for this many Bots here (that write took five minutes of this file's run). Room
        // again once a Bot is gone is held without the route: botsSettingsBound.test.mjs.
        const refused = await post("one-too-many");
        assert.equal(refused.status, 409);
        assert.equal(refused.json.code, "bots_limit");
        assert.ok(!fs.existsSync(path.join(projects(), "one-too-many")), "nothing made");
      } finally {
        for (const botId of filler) fs.rmSync(path.join(projects(), botId), { recursive: true, force: true });
      }
    });

    it("refuses a name whose connector settings are still there (a deleted Bot's allowlist)", async () => {
      fs.mkdirSync(path.join(machine.paths.connectorsDir, "ghost"), { recursive: true });
      fs.writeFileSync(path.join(machine.paths.connectorsDir, "ghost", "allowlist.json"), "{}");
      const response = await post("ghost");
      assert.equal(response.status, 409);
      assert.match(response.json.error, /connector settings named "ghost"/);
      assert.equal(response.json.code, undefined, "no Bot by this name exists: never said as one");
      assert.equal(fs.existsSync(path.join(projects(), "ghost")), false);
      assert.equal(fs.existsSync(path.join(machine.paths.botsStateDir, "ghost")), false);
      fs.rmSync(path.join(machine.paths.connectorsDir, "ghost"), { recursive: true });
    });

    it("no longer counts a folder as its own once it was removed and made again (inode reuse)", async () => {
      assert.equal((await post("reused")).status, 200);
      const folder = path.join(projects(), "reused");
      const recordFile = path.join(machine.paths.botsStateDir, "reused", "folder.json");
      // Someone removes it and makes a folder of their own by that name, which (as an inode may
      // be reused) has the recorded inode: simulated by pointing the record at the new folder.
      fs.rmSync(folder, { recursive: true });
      fs.mkdirSync(folder);
      fs.writeFileSync(path.join(folder, "thesis.md"), "mine");
      const now = fs.lstatSync(folder);
      const record = JSON.parse(fs.readFileSync(recordFile, "utf8"));
      fs.writeFileSync(recordFile, JSON.stringify({ ...record, ino: now.ino, dev: now.dev }));
      assert.equal((await get("/v1/bots/reused/folder")).json.createdHere, false);
      const refused = await del("/v1/bots/reused/folder");
      assert.equal(refused.status, 409);
      assert.equal(refused.json.error, "not a Bot folder (no bot.json)");
      assert.equal(fs.readFileSync(path.join(folder, "thesis.md"), "utf8"), "mine");
      // A planted marker with another nonce doesn't count either.
      fs.writeFileSync(path.join(folder, ".openbots-creation"), "0".repeat(64));
      assert.equal((await del("/v1/bots/reused/folder")).status, 409);
      assert.ok(fs.existsSync(path.join(folder, "thesis.md")));
      fs.rmSync(folder, { recursive: true });
      await del("/v1/bots/reused/state");
    });

    it("a listing reads each saved Bot's state once, not again to look for a create in progress", async () => {
      for (const botId of ["once-a", "once-b", "once-c"]) {
        botFolder(botId);
        assert.equal((await put(botId, botState(botId))).status, 200);
      }
      // The first listing of an install stars OpenBot once (a migration that reads every state).
      listBots(machine.paths);
      const opened = [];
      const open = fs.openSync;
      const fsModule = (await import("node:module")).default;
      const cjs = fsModule.createRequire(import.meta.url)("node:fs");
      cjs.openSync = (file, ...rest) => {
        opened.push(String(file));
        return open(file, ...rest);
      };
      fsModule.syncBuiltinESMExports();
      try {
        const listing = listBots(machine.paths);
        assert.deepEqual(listing.creating, []);
      } finally {
        cjs.openSync = open;
        fsModule.syncBuiltinESMExports();
      }
      for (const botId of ["once-a", "once-b", "once-c"]) {
        assert.equal(opened.filter((file) => file.endsWith(path.join(botId, "state.json"))).length, 1, `${botId}'s state.json opened once`);
        await del(`/v1/bots/${botId}/state`);
        fs.rmSync(path.join(projects(), botId), { recursive: true, force: true });
      }
    });

    it("lists a folder as a create in progress only while this API's record matches it and no state is saved (h-09)", async () => {
      const creating = async () => (await get("/v1/bots")).json.creating;
      assert.equal((await post("halfway")).status, 200);
      assert.deepEqual(await creating(), ["halfway"], "the folder POST made it: a create in progress");
      // T3 wrote files (bot.json too) and the page reloaded before the state: still in progress.
      fs.writeFileSync(path.join(projects(), "halfway", "bot.json"), "{}");
      assert.deepEqual(await creating(), ["halfway"]);
      // A planted or changed marker is no proof: not listed, so never undone.
      const marker = path.join(projects(), "halfway", ".openbots-creation");
      const nonce = fs.readFileSync(marker, "utf8");
      fs.writeFileSync(marker, "0".repeat(64));
      assert.deepEqual(await creating(), []);
      fs.rmSync(marker);
      assert.deepEqual(await creating(), [], "no marker");
      fs.writeFileSync(marker, nonce);
      assert.deepEqual(await creating(), ["halfway"]);
      // A folder someone made by hand, with a bot.json, is never a create in progress.
      botFolder("by-hand");
      assert.deepEqual(await creating(), ["halfway"]);
      // The real folder moved aside and a link left in its place: a link is never a create in
      // progress, though it leads to the very folder this API made (same inode, same marker), so a
      // page can't be led to undo whatever a link points at.
      const real = path.join(projects(), "halfway");
      const aside = path.join(path.dirname(projects()), "halfway-aside");
      fs.renameSync(real, aside);
      fs.symlinkSync(aside, real);
      assert.deepEqual(await creating(), [], "a link in the folder's place");
      fs.rmSync(real);
      fs.renameSync(aside, real);
      assert.deepEqual(await creating(), ["halfway"]);
      // The record left over beside a stored state (written by an older launcher) doesn't count.
      fs.writeFileSync(stored("halfway"), JSON.stringify(botState("halfway")));
      assert.deepEqual(await creating(), []);
      fs.rmSync(stored("halfway"));
      // Once the state is saved the create is done.
      assert.equal((await put("halfway", botState("halfway"))).status, 200);
      assert.deepEqual(await creating(), []);
      fs.rmSync(path.join(projects(), "by-hand"), { recursive: true });
      assert.equal((await del("/v1/bots/halfway/folder")).json.deleted, true);
      await del("/v1/bots/halfway/state");
    });

    it("forgets the creation once the Bot's state is saved", async () => {
      assert.equal((await post("saved")).status, 200);
      assert.ok(fs.existsSync(path.join(machine.paths.botsStateDir, "saved", "folder.json")));
      assert.equal((await put("saved", botState("saved"))).status, 200);
      assert.deepEqual(fs.readdirSync(path.join(machine.paths.botsStateDir, "saved")), ["state.json"]);
      assert.deepEqual(fs.readdirSync(path.join(projects(), "saved")).filter((name) => name !== ".claude" && name !== ".git"), [], "the creation marker goes with the record");
      // Now it needs a bot.json like any other Bot folder.
      assert.equal((await del("/v1/bots/saved/folder")).status, 409);
      fs.writeFileSync(path.join(projects(), "saved", "bot.json"), "{}");
      assert.equal((await del("/v1/bots/saved/folder")).json.deleted, true);
      await del("/v1/bots/saved/state");
    });
  });

  describe("folder delete", () => {
    it("deletes a Bot folder with everything in it", async () => {
      const dir = botFolder("doomed", { "SOUL.md": "s", "memory/2026/10/14.md": "m", ".claude/settings.json": "{}" });
      fs.symlinkSync(machine.outside, path.join(dir, "link-out"));
      fs.writeFileSync(path.join(machine.outside, "keep.txt"), "keep");
      const response = await del("/v1/bots/doomed/folder");
      assert.equal(response.status, 200);
      assert.deepEqual(response.json, { deleted: true, transcripts: { sessions: 0, removed: 0, providerLogs: 0, codexSessions: 0, bytes: 0, kept: [] } });
      assert.equal(fs.existsSync(dir), false);
      // A symlink inside is unlinked, never followed.
      assert.equal(fs.readFileSync(path.join(machine.outside, "keep.txt"), "utf8"), "keep");
      assert.equal((await del("/v1/bots/doomed/folder")).json.deleted, false);
    });

    it("refuses a directory without bot.json, or with a non-file bot.json", async () => {
      fs.mkdirSync(path.join(projects(), "plain", "sub"), { recursive: true });
      const response = await del("/v1/bots/plain/folder");
      assert.equal(response.status, 409);
      assert.equal(response.json.error, "not a Bot folder (no bot.json)");
      fs.mkdirSync(path.join(projects(), "plain", "bot.json"));
      assert.equal((await del("/v1/bots/plain/folder")).status, 409);
      fs.writeFileSync(path.join(projects(), "file-entry"), "x");
      assert.equal((await del("/v1/bots/file-entry/folder")).status, 409);
      assert.ok(fs.existsSync(path.join(projects(), "plain", "sub")));
      assert.ok(fs.existsSync(path.join(projects(), "file-entry")));
    });

    it("refuses a git checkout anywhere inside, and lists it in the folder info", async () => {
      const dir = botFolder("checkout", { ".git/HEAD": "ref: refs/heads/main\n" });
      const response = await del("/v1/bots/checkout/folder");
      assert.equal(response.status, 409);
      assert.equal(response.json.error, "refusing to delete a folder with a git checkout in it: .git");
      const nested = botFolder("nested", { "SOUL.md": "s", "code/app/.git/HEAD": "ref\n", "notes/a.md": "a" });
      const info = await get("/v1/bots/nested/folder");
      assert.deepEqual(
        { ...info.json, bytes: undefined },
        {
          exists: true,
          bot: true,
          createdHere: false,
          entries: 8,
          bytes: undefined,
          checkouts: ["code/app/.git"],
          unreadable: [],
          truncated: false,
          transcripts: { sessions: 0, files: 0, providerLogs: 0, codexSessions: 0, bytes: 0, kept: [] },
        },
      );
      assert.equal((await del("/v1/bots/nested/folder")).status, 409);
      assert.ok(fs.existsSync(path.join(nested, "code", "app", ".git", "HEAD")));
      // A .git file (worktree pointer) counts too.
      const worktree = botFolder("worktree", { ".git": "gitdir: /elsewhere\n" });
      assert.equal((await del("/v1/bots/worktree/folder")).status, 409);
      // So does `.GIT`: where the filesystem ignores case, it is the `.git` git opens.
      botFolder("cased", { "code/.GIT/HEAD": "ref\n" });
      const cased = await del("/v1/bots/cased/folder");
      assert.equal(cased.status, 409);
      assert.match(cased.json.error, /git checkout in it: code\/\.GIT/);
      assert.ok(fs.existsSync(path.join(dir, ".git", "HEAD")));
      assert.ok(fs.existsSync(path.join(worktree, ".git")));
    });

    it("deletes a folder whose only .git is the launcher's empty stand-in at its root, and still refuses one with anything in it or below the root", async () => {
      const made = await request(port, { method: "POST", url: "/v1/bots/stand-in/folder", ...json({}) });
      assert.equal(made.status, 200);
      const dir = path.join(projects(), "stand-in");
      assert.equal(fs.lstatSync(path.join(dir, ".git")).isDirectory(), true, "made with the folder");
      // What the sandbox's own mount points leave in it (empty folders and an empty file) is no checkout either.
      for (const name of ["info/.claude-sandbox-noreplace", "worktrees", "lfs/tmp/.claude-sandbox-noreplace"]) fs.mkdirSync(path.join(dir, ".git", name), { recursive: true });
      fs.writeFileSync(path.join(dir, ".git", "config.worktree"), "");
      assert.equal((await del("/v1/bots/stand-in/folder")).status, 200);
      assert.ok(!fs.existsSync(dir));
      // Anything in it is a checkout again.
      const filled = botFolder("filled-stand-in", { ".git/HEAD": "ref: refs/heads/main\n" });
      assert.equal((await del("/v1/bots/filled-stand-in/folder")).status, 409);
      // And an empty .git below the root is someone's, not the launcher's.
      const below = botFolder("below-stand-in");
      fs.mkdirSync(path.join(below, "code", ".git"), { recursive: true });
      const refused = await del("/v1/bots/below-stand-in/folder");
      assert.equal(refused.status, 409);
      assert.match(refused.json.error, /git checkout in it: code\/\.git/);
      for (const folder of [filled, below]) fs.rmSync(folder, { recursive: true, force: true });
    });

    it("refuses (409, named) a folder with a subfolder it can't read, instead of a 500", { skip: process.getuid?.() === 0 && "root reads everything" }, async () => {
      const dir = botFolder("locked", { "SOUL.md": "s", "private/notes.md": "n", "open/a.md": "a" });
      fs.chmodSync(path.join(dir, "private"), 0o000);
      try {
        const info = await get("/v1/bots/locked/folder");
        assert.equal(info.status, 200);
        assert.deepEqual(info.json.unreadable, ["private"]);
        const response = await del("/v1/bots/locked/folder");
        assert.equal(response.status, 409);
        assert.equal(response.json.error, "refusing to delete a folder it can't fully read (no permission): private");
        assert.ok(fs.existsSync(path.join(dir, "open", "a.md")));
        // A folder the launcher can't even look into answers 403 with a reason.
        fs.chmodSync(dir, 0o000);
        const closed = await get("/v1/bots/locked/folder");
        assert.equal(closed.status, 403);
        assert.match(closed.json.error, /^OpenBots isn't allowed to read or change “locked\/bot\.json” \(its permissions were changed\)\. Make it readable and writable by your user again, then try again\.$/);
      } finally {
        fs.chmodSync(dir, 0o755);
        fs.chmodSync(path.join(dir, "private"), 0o755);
      }
      assert.equal((await del("/v1/bots/locked/folder")).json.deleted, true);
    });

    it("refuses a symlinked folder and leaves its target intact", async () => {
      const target = path.join(machine.outside, "real-bot");
      fs.mkdirSync(target);
      fs.writeFileSync(path.join(target, "bot.json"), "{}");
      fs.symlinkSync(target, path.join(projects(), "symbot"));
      const response = await del("/v1/bots/symbot/folder");
      assert.equal(response.status, 403);
      assert.ok(fs.existsSync(path.join(target, "bot.json")));
      assert.ok(fs.lstatSync(path.join(projects(), "symbot")).isSymbolicLink());
    });

    it("answers deleted: false for a missing folder and refuses traversal", async () => {
      assert.equal((await del("/v1/bots/nobody/folder")).json.deleted, false);
      for (const url of ["/v1/bots/%2e%2e/folder", "/v1/bots/..%2Foutside/folder", "/v1/bots/a%2F..%2F..%2Foutside/folder"]) {
        assert.equal((await del(url)).status, 400, url);
      }
      assert.ok(fs.existsSync(machine.outside));
      assert.ok(fs.existsSync(projects()));
    });

    it("takes the rest of the delete with the folder: its state, connector settings and level, in the same request", async () => {
      botFolder("keeper");
      assert.equal((await put("keeper", botState("keeper"))).status, 200);
      fs.mkdirSync(path.join(machine.paths.connectorsDir, "keeper"), { recursive: true });
      fs.writeFileSync(path.join(machine.paths.connectorsDir, "keeper", "allowlist.json"), "{}");
      assert.equal((await request(port, { method: "PUT", url: "/v1/permissions", ...json({ bot: "keeper", level: "everything" }) })).status, 200);
      assert.equal((await del("/v1/bots/keeper/folder")).json.deleted, true);
      assert.equal((await get("/v1/bots/keeper/state")).status, 404);
      assert.equal(fs.existsSync(path.join(machine.paths.botsStateDir, "keeper")), false);
      assert.equal(fs.existsSync(path.join(machine.paths.connectorsDir, "keeper")), false);
      assert.equal(Object.hasOwn((await get("/v1/permissions")).json.bots, "keeper"), false);
      assert.equal((await get("/v1/bots")).json.bots.some((bot) => bot.botId === "keeper"), false);
      // bot-web's own next steps find nothing left, and say so without failing.
      assert.equal((await del("/v1/connectors/keeper")).status, 200);
      assert.equal((await del("/v1/bots/keeper/limits")).status, 200);
      assert.deepEqual((await del("/v1/bots/keeper/state")).json, { deleted: false });
    });
  });

  describe("a delete cut off between its steps (QA a-01)", () => {
    const stateDir = (botId) => path.join(machine.paths.botsStateDir, botId);
    const listed = async (botId) => (await get("/v1/bots")).json.bots.find((bot) => bot.botId === botId) ?? null;
    /** What is left of a Bot at the launcher (its folder, stored state dir, connector settings). */
    const leftOf = (botId) => ({
      folder: fs.existsSync(path.join(projects(), botId)),
      state: fs.existsSync(stateDir(botId)),
      connectors: fs.existsSync(path.join(machine.paths.connectorsDir, botId)),
    });
    const NOTHING = { folder: false, state: false, connectors: false };
    /** A whole Bot: folder, stored state, connector settings. */
    async function wholeBot(botId) {
      botFolder(botId, { "MEMORY.md": "m" });
      assert.equal((await put(botId, botState(botId))).status, 200);
      fs.mkdirSync(path.join(machine.paths.connectorsDir, botId), { recursive: true });
      fs.writeFileSync(path.join(machine.paths.connectorsDir, botId, "allowlist.json"), "{}");
    }
    // bot-web's delete (lifecycleCore deleteBot), as the launcher sees it. The server's own step
    // (removing the project) happens between the capture and the folder: nothing here.
    const steps = [
      // No server session in this test: the capture answers 503 after recording the delete.
      ["capture", (botId) => request(port, { method: "POST", url: `/v1/bots/${botId}/chats/capture`, ...json({}) })],
      ["folder", (botId) => del(`/v1/bots/${botId}/folder`)],
      ["connectors", (botId) => del(`/v1/connectors/${botId}`)],
      ["limits", (botId) => del(`/v1/bots/${botId}/limits`)],
      ["state", (botId) => del(`/v1/bots/${botId}/state`)],
    ];

    it("a Bot left with only its stored state and capture (no folder) is never listed: the listing finishes its delete", async () => {
      // Exactly what QA found on disk: bots-state/<slug>/{state.json,threads.json}, no folder.
      assert.equal((await put("gone-1500", botState("gone-1500"))).status, 200);
      fs.writeFileSync(path.join(stateDir("gone-1500"), "threads.json"), JSON.stringify({ projectId: "project-1", threadIds: ["thread-1"], capturedAt: new Date().toISOString() }));
      fs.mkdirSync(path.join(machine.paths.connectorsDir, "gone-1500"), { recursive: true });
      fs.mkdirSync(projects(), { recursive: true });
      assert.equal(await listed("gone-1500"), null);
      assert.deepEqual(leftOf("gone-1500"), NOTHING);
      assert.equal((await get("/v1/bots")).json.taken.includes("gone-1500"), false);
      // The name is free again for a new Bot.
      const made = await request(port, { method: "POST", url: "/v1/bots/gone-1500/folder", ...json({}) });
      assert.equal(made.status, 200, JSON.stringify(made.json));
      fs.rmSync(path.join(projects(), "gone-1500"), { recursive: true });
      await del("/v1/bots/gone-1500/state");
    });

    it("an empty sandbox placeholder where the folder was counts as no folder", async () => {
      assert.equal((await put("placeheld", botState("placeheld"))).status, 200);
      fs.writeFileSync(path.join(stateDir("placeheld"), "deleting.json"), "{}");
      fs.mkdirSync(projects(), { recursive: true });
      fs.writeFileSync(path.join(projects(), "placeheld"), "");
      fs.chmodSync(path.join(projects(), "placeheld"), 0o444);
      assert.equal(await listed("placeheld"), null);
      assert.equal(fs.existsSync(stateDir("placeheld")), false);
      fs.rmSync(path.join(projects(), "placeheld"), { force: true });
    });

    it("keeps listing a stored state with no folder whose delete never started, and never guesses a missing projects dir", async () => {
      assert.equal((await put("unstarted", botState("unstarted"))).status, 200);
      fs.mkdirSync(projects(), { recursive: true });
      assert.equal((await listed("unstarted"))?.folder, false);
      assert.equal(fs.existsSync(stateDir("unstarted")), true);
      await del("/v1/bots/unstarted/state");
    });

    it("a delete that started long ago and never got to the folder is a stale confirmation: the Bot is listed whole, never as being deleted", async () => {
      // A delete that failed on the server (or a capture taken while it was down) leaves the mark and
      // the folder. Weeks later nothing may delete that folder by itself, whatever the server says then.
      for (const [botId, file, body] of [
        ["stale-mark", "deleting.json", { startedAt: new Date(Date.now() - 16 * 60_000).toISOString() }],
        ["stale-capture", "threads.json", { projectId: "project-1", threadIds: ["thread-1"], capturedAt: new Date(Date.now() - 30 * 24 * 3_600_000).toISOString() }],
        ["no-time", "deleting.json", {}],
        ["future", "deleting.json", { startedAt: new Date(Date.now() + 3_600_000).toISOString() }],
      ]) {
        await wholeBot(botId);
        fs.writeFileSync(path.join(stateDir(botId), file), JSON.stringify(body));
        const row = await listed(botId);
        assert.equal(row?.folder, true, `${botId}: listed with its folder`);
        assert.equal(row.deleting === true, false, `${botId}: not marked as being deleted`);
        assert.equal(fs.existsSync(path.join(projects(), botId)), true, `${botId}: its folder is still there`);
        for (const [, run] of steps) await run(botId);
      }
    });

    it("a delete that started moments ago is still marked, so the page can finish it", async () => {
      await wholeBot("fresh-mark");
      fs.writeFileSync(path.join(stateDir("fresh-mark"), "deleting.json"), JSON.stringify({ startedAt: new Date(Date.now() - 60_000).toISOString() }));
      assert.equal((await listed("fresh-mark"))?.deleting, true);
      for (const [, run] of steps) await run("fresh-mark");
    });

    for (let cut = 0; cut <= steps.length; cut += 1) {
      const done = steps.slice(0, cut).map(([name]) => name);
      it(`cut after [${done.join(", ") || "nothing"}]: the Bot is whole or gone, never a row without a folder; a second delete finishes it`, async () => {
        const botId = `cut-${cut}`;
        await wholeBot(botId);
        for (const [, run] of steps.slice(0, cut)) await run(botId);
        const row = await listed(botId);
        if (row === null) {
          assert.deepEqual(leftOf(botId), NOTHING, "not listed: nothing of it is left");
        } else {
          assert.equal(row.folder, true, "listed: with its folder");
          assert.deepEqual(row.state, botState(botId), "listed: with its state");
          assert.equal(row.deleting === true, cut > 0, "listed after the delete started: marked as being deleted");
        }
        // The second Delete: the whole chain again.
        for (const [, run] of steps) await run(botId);
        assert.equal(await listed(botId), null);
        assert.deepEqual(leftOf(botId), NOTHING);
      });
    }
  });
});

describe("starring OpenBot once on an older install", () => {
  const stateFile = (machine, slug) => path.join(machine.paths.botsStateDir, slug, "state.json");
  const store = (machine, state) => {
    fs.mkdirSync(path.dirname(stateFile(machine, state.slug)), { recursive: true });
    fs.writeFileSync(stateFile(machine, state.slug), `${JSON.stringify(state)}\n`);
  };
  const read = (machine, slug) => JSON.parse(fs.readFileSync(stateFile(machine, slug), "utf8"));
  const openBot = (slug, createdAt = T) =>
    botState(slug, { install: { source: { kind: "template" }, specId: "openbot", version: "1.0.0", installedAt: createdAt }, createdAt, updatedAt: createdAt });

  it("stars the OpenBot when no Bot is primary, once: a star removed later stays removed", () => {
    const machine = fakeMachine();
    try {
      // Before: an alpha.1 install, OpenBot and another Bot, no star anywhere.
      store(machine, botState("chief"));
      store(machine, openBot("openbot"));
      const listed = listBots(machine.paths);
      // After: the roster's first listing already has the star.
      assert.equal(listed.bots.find((bot) => bot.botId === "openbot").state.primary, true);
      assert.equal(listed.bots.find((bot) => bot.botId === "chief").state.primary, false);
      assert.deepEqual({ ...read(machine, "openbot"), updatedAt: T }, { ...openBot("openbot"), primary: true });
      const done = JSON.parse(fs.readFileSync(path.join(machine.paths.controlDir, MIGRATIONS_FILE), "utf8"));
      assert.ok(Object.hasOwn(done, STAR_OPENBOT_MIGRATION));
      // The owner takes the star off: it never comes back.
      store(machine, openBot("openbot"));
      assert.equal(listBots(machine.paths).bots.find((bot) => bot.botId === "openbot").state.primary, false);
    } finally {
      machine.cleanup();
    }
  });

  it("stars the only Bot, the oldest of two OpenBots, and nothing when a Bot is already primary", () => {
    for (const [states, expected] of [
      [[botState("solo")], ["solo"]],
      [[openBot("openbot-2", "2026-10-15T07:30:00Z"), openBot("openbot", T), botState("chief")], ["openbot"]],
      [[botState("chief", { primary: true }), openBot("openbot")], ["chief"]],
      [[botState("chief"), botState("scout")], []],
    ]) {
      const machine = fakeMachine();
      try {
        states.forEach((state) => store(machine, state));
        const starred = listBots(machine.paths).bots.filter((bot) => bot.state?.primary).map((bot) => bot.botId);
        assert.deepEqual(starred, expected);
      } finally {
        machine.cleanup();
      }
    }
  });

  it("does nothing on a fresh install, so a Bot made later is not starred by it", () => {
    const machine = fakeMachine();
    try {
      listBots(machine.paths);
      store(machine, botState("chief"));
      assert.equal(listBots(machine.paths).bots[0].state.primary, false);
    } finally {
      machine.cleanup();
    }
  });
});

describe("a projects dir that is a symlink", () => {
  it("is never listed or deleted through, but stored states stay readable", async () => {
    const machine = fakeMachine();
    let server;
    try {
      const token = ensureControlToken(machine.paths.controlDir);
      const elsewhere = path.join(machine.outside, "projects");
      fs.mkdirSync(path.join(elsewhere, "victim"), { recursive: true });
      fs.writeFileSync(path.join(elsewhere, "victim", "bot.json"), "{}");
      fs.symlinkSync(elsewhere, machine.paths.projectsDir);
      server = await startControlServer({ port: 0, paths: machine.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true });
      const port = server.address().port;
      const headers = { authorization: `Bearer ${token}` };
      const list = await request(port, { url: "/v1/bots", headers });
      assert.equal(list.status, 500);
      assert.match(list.json.error, /is not a plain directory/);
      assert.ok((await request(port, { method: "DELETE", url: "/v1/bots/victim/folder", headers })).status >= 400);
      assert.ok(fs.existsSync(path.join(elsewhere, "victim", "bot.json")));
      const put = await request(port, { method: "PUT", url: "/v1/bots/kept/state", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(botState("kept")) });
      assert.equal(put.status, 200);
      assert.deepEqual((await request(port, { url: "/v1/bots/kept/state", headers })).json, botState("kept"));
    } finally {
      server?.close();
      machine.cleanup();
    }
  });
});

describe("bots-state in the bots settings and managed roots", () => {
  it("write- and read-denies bots-state in both spellings, and still write-denies .openbots/**", () => {
    const machine = fakeMachine();
    try {
      const rules = managedRules(machine.paths, {});
      const typed = machine.paths.botsStateDir;
      const real = path.join(machine.realHome, "opne-bots-dev", "bots-state");
      assert.ok(typed.startsWith(machine.linkHome));
      for (const dir of [typed, real]) {
        for (const tool of ["Edit", "Write", "Read"]) assert.ok(rules.deny.includes(`${tool}(/${dir}/**)`), `${tool} ${dir}`);
        assert.ok(rules.sandboxDenyWrite.includes(dir), `sandbox write ${dir}`);
        assert.ok(rules.sandboxDenyRead.includes(dir), `sandbox read ${dir}`);
      }
      for (const tool of ["Edit", "Write"]) {
        assert.ok(rules.deny.includes(`${tool}(**/.openbots/**)`));
        assert.ok(rules.deny.includes(`${tool}(/${machine.layout.projectsDir}/**/.openbots/**)`));
      }
    } finally {
      machine.cleanup();
    }
  });

  it("refuses a bots-state dir overlapping the projects dir (or outside the state root)", () => {
    const machine = fakeMachine();
    try {
      assert.doesNotThrow(() => assertManagedRoots(machine.paths, { homes: [machine.linkHome] }));
      const inside = { ...machine.paths, botsStateDir: path.join(machine.paths.projectsDir, "bots-state") };
      assert.throws(() => assertManagedRoots(inside, { homes: [machine.linkHome] }), /overlaps/);
      const containing = { ...machine.paths, projectsDir: path.join(machine.paths.botsStateDir, "projects") };
      assert.throws(() => assertManagedRoots(containing, { homes: [machine.linkHome] }), /overlaps/);
      const outside = { ...machine.paths, botsStateDir: machine.outside };
      assert.throws(() => assertManagedRoots(outside, { homes: [machine.linkHome] }), /not inside/);
      fs.symlinkSync(machine.outside, machine.paths.botsStateDir);
      // A symlinked bots-state resolves outside the root (or is refused as a symlink).
      assert.throws(() => assertManagedRoots(machine.paths, { homes: [machine.linkHome] }), /symlink|not inside/);
    } finally {
      machine.cleanup();
    }
  });
});
