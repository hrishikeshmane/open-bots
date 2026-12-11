// Bring in from Claude Code and Codex (docs/design/import.md), the launcher's half: where the
// agent homes are (importHomes), the bounded read-only reader (readImportFiles) on fixture homes
// (scripts/lib/importFixtures.mjs: never a real home), and the control API routes (importApi.mjs).
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { FAKE, HOSTILE_CASES, makeImportHomes } from "../../../scripts/lib/importFixtures.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { IMPORT_LEDGER_FILE, IMPORT_ROUTE_SCOPES, importRoutes } from "../src/control/importApi.mjs";
import { importHomes, readImportFiles, TEST_IMPORT_HOME_ENV } from "../src/control/importReader.mjs";
import { ROUTE_SCOPES } from "../src/control/scopes.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { addAllowedOrigins, ensureControlToken } from "../src/control/token.mjs";
import { importKit } from "../src/kit.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { updateRemote } from "../src/remote/config.mjs";
import { scratchDir } from "./scratch.mjs";

const { IMPORT_LIMITS } = await importKit("bot-kit/importer/types");

const fixtures = makeImportHomes(path.join(fs.realpathSync(scratchDir("openbots-import-")), "homes"));
const stateDir = path.join(fs.realpathSync(scratchDir("openbots-import-state-")), "state");

/** Every entry under `dir` by lstat: type, size, mtime and (files) a digest. Never follows a link or opens a FIFO. */
function snapshot(dir) {
  const out = {};
  const walk = (p) => {
    const stat = fs.lstatSync(p);
    const rel = path.relative(dir, p) || ".";
    if (stat.isSymbolicLink()) out[rel] = `link ${fs.readlinkSync(p)} ${stat.mtimeMs}`;
    else if (stat.isDirectory()) {
      out[rel] = `dir ${stat.mtimeMs}`;
      for (const name of fs.readdirSync(p).sort()) walk(path.join(p, name));
    } else if (stat.isFile()) out[rel] = `file ${stat.size} ${stat.mtimeMs} ${crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex")}`;
    else out[rel] = `other ${stat.mtimeMs}`;
  };
  walk(dir);
  return out;
}

const homesOf = (home, env = {}) => importHomes({ env, home, stateDir, liveDirs: [] });
const countBy = (files) => files.reduce((counts, file) => ({ ...counts, [file.place]: (counts[file.place] ?? 0) + 1 }), {});

describe("importHomes", () => {
  it("resolves the default homes, spelled from the home", () => {
    const home = fixtures.claude;
    const homes = homesOf(home);
    assert.equal(homes.home, home);
    assert.equal(homes.claudeDir, path.join(home, ".claude"));
    assert.equal(homes.claudeJson, path.join(home, ".claude.json"));
    assert.equal(homes.mcpJson, path.join(home, ".mcp.json"));
    assert.equal(homes.codexDir, path.join(home, ".codex"));
    assert.equal(homes.agentsSkills, path.join(home, ".agents", "skills"));
    assert.deepEqual(homes.spell, { claudeDir: ".claude", claudeJson: ".claude.json", codexDir: ".codex" });
  });

  it("honours CLAUDE_CONFIG_DIR (its .claude.json when it has one) and CODEX_HOME", () => {
    const home = fixtures.empty;
    const config = path.join(fixtures.outside, "claude-config");
    fs.mkdirSync(config, { recursive: true });
    let homes = homesOf(home, { CLAUDE_CONFIG_DIR: config, CODEX_HOME: fixtures.codex + "/.codex" });
    assert.equal(homes.claudeDir, config);
    assert.equal(homes.claudeJson, path.join(home, ".claude.json"), "none in the config dir: the home's");
    assert.equal(homes.codexDir, path.join(fixtures.codex, ".codex"));
    assert.deepEqual(homes.spell, { claudeDir: "$CLAUDE_CONFIG_DIR", claudeJson: ".claude.json", codexDir: "$CODEX_HOME" });
    fs.writeFileSync(path.join(config, ".claude.json"), "{}");
    homes = homesOf(home, { CLAUDE_CONFIG_DIR: config });
    assert.equal(homes.claudeJson, path.join(config, ".claude.json"));
    assert.equal(homes.spell.claudeJson, "$CLAUDE_CONFIG_DIR/.claude.json");
    // Set to the default place: spelled as the default.
    assert.equal(homesOf(home, { CLAUDE_CONFIG_DIR: path.join(home, ".claude") }).spell.claudeDir, ".claude");
  });

  it("refuses a home or a tool dir inside OpenBots' state or a live T3 home (NOT_ISOLATED)", () => {
    const refused = (fn) => assert.throws(fn, (error) => error.status === 409 && error.word === "NOT_ISOLATED");
    refused(() => importHomes({ env: {}, home: path.join(stateDir, "home"), stateDir, liveDirs: [] }));
    refused(() => importHomes({ env: { CODEX_HOME: path.join(stateDir, "codex-bots") }, home: fixtures.empty, stateDir, liveDirs: [] }));
    refused(() => importHomes({ env: { CLAUDE_CONFIG_DIR: path.join(fixtures.empty, ".t3", "x") }, home: fixtures.empty, stateDir, liveDirs: [path.join(fixtures.empty, ".t3")] }));
    // The live dirs from paths.mjs: `~/.t3` of the home given, and OPEN_BOTS_LIVE_T3_DIRS.
    refused(() => importHomes({ env: { CODEX_HOME: path.join(fixtures.empty, ".t3") }, home: fixtures.empty, stateDir }));
    refused(() => importHomes({ env: { OPEN_BOTS_LIVE_T3_DIRS: ".local/state/other", CLAUDE_CONFIG_DIR: path.join(fixtures.empty, ".local/state/other/claude") }, home: fixtures.empty, stateDir }));
    assert.doesNotThrow(() => importHomes({ env: {}, home: fixtures.empty, stateDir }));
  });

  it("takes the test home only on a dev launcher, and then ignores the overrides", () => {
    const env = { [TEST_IMPORT_HOME_ENV]: fixtures.codex, CLAUDE_CONFIG_DIR: "/elsewhere/claude", CODEX_HOME: "/elsewhere/codex" };
    const dev = importHomes({ env, home: fixtures.empty, stateDir, dev: true, liveDirs: [] });
    assert.equal(dev.home, fixtures.codex);
    assert.equal(dev.claudeDir, path.join(fixtures.codex, ".claude"));
    assert.equal(dev.codexDir, path.join(fixtures.codex, ".codex"));
    const prod = importHomes({ env, home: fixtures.empty, stateDir, dev: false, liveDirs: [] });
    assert.equal(prod.home, fixtures.empty);
    assert.equal(prod.claudeDir, "/elsewhere/claude");
    assert.throws(() => importHomes({ env: { [TEST_IMPORT_HOME_ENV]: "relative/home" }, home: fixtures.empty, stateDir, dev: true, liveDirs: [] }), (error) => error.status === 400 && error.word === "BAD_SETTING");
  });
});

describe("readImportFiles on the fixture homes", () => {
  let untouched;
  const results = {};
  before(() => {
    untouched = snapshot(path.dirname(fixtures.claude));
  });
  it("reads every place of the Claude Code home, and never a transcript, credentials or settings", async () => {
    const { files, unread, tools } = (results.claude = await readImportFiles(homesOf(fixtures.claude)));
    assert.deepEqual(countBy(files), { "claude-agent": 5, "claude-instructions": 1, "claude-rule": 2, "claude-memory": 12, "claude-skill": 12, "claude-json": 1, "claude-mcp-json": 1 });
    assert.deepEqual(unread, []);
    assert.deepEqual(tools, [{ tool: "claude-code", found: true }, { tool: "codex", found: false }]);
    assert.ok(files.some((file) => file.path === ".claude/agents/ops/release-helper.md"), "a subfolder agent");
    assert.ok(files.every((file) => !file.path.startsWith("/") && !file.path.includes(fixtures.claude)), "home-relative paths only");
    const text = files.map((file) => file.text).join("\n");
    for (const never of ["TRANSCRIPT-MUST-NEVER-BE-READ", "CREDENTIALS-MUST-NEVER-BE-READ", "SETTINGS-MUST-NEVER-BE-READ", "Notes the import line names"]) assert.ok(!text.includes(never), never);
    assert.ok(files.every((file) => !file.path.endsWith(".jsonl")));
    assert.ok(files.find((file) => file.place === "claude-instructions").text.split("\n").length > 250);
  });

  it("reads the Codex home: instructions, config, the role layer it names, prompts and both skill places; never auth.json", async () => {
    const { files, unread, tools } = (results.codex = await readImportFiles(homesOf(fixtures.codex)));
    assert.deepEqual(countBy(files), { "codex-instructions": 1, "codex-config": 1, "codex-role": 1, "codex-prompt": 2, "codex-skill": 2 });
    assert.deepEqual(unread, []);
    assert.deepEqual(tools, [{ tool: "claude-code", found: false }, { tool: "codex", found: true }]);
    assert.deepEqual(files.map((file) => file.path).sort(), [".agents/skills/b/SKILL.md", ".codex/AGENTS.md", ".codex/agents/reviewer.toml", ".codex/config.toml", ".codex/prompts/explain.md", ".codex/prompts/plan.md", ".codex/skills/a/SKILL.md"]);
    const text = files.map((file) => file.text).join("\n");
    assert.ok(!text.includes("AUTH-MUST-NEVER-BE-READ") && !text.includes("HISTORY-MUST-NEVER-BE-READ"));
  });

  it("finds nothing in the empty home", async () => {
    assert.deepEqual(await readImportFiles(homesOf(fixtures.empty)), { files: [], unread: [], tools: [{ tool: "claude-code", found: false }, { tool: "codex", found: false }] });
  });

  it("refuses every hostile case with its reason, and reads the rest", async () => {
    const { files, unread } = (results.hostile = await readImportFiles(homesOf(fixtures.hostile)));
    assert.deepEqual(Object.fromEntries(unread.map((entry) => [entry.path, entry.reason])), HOSTILE_CASES);
    assert.ok(unread.every((entry) => entry.tool === "claude-code"));
    assert.deepEqual(files.map((file) => file.path).sort(), [".claude/agents/leaky.md", ".claude/agents/plain.md", ".claude/agents/smuggler.md"]);
    const text = files.map((file) => file.text).join("\n");
    assert.ok(!text.includes("OUTSIDE-MUST-NEVER-BE-READ") && !text.includes("SSH-KEY-MUST-NEVER-BE-READ"));
    // The token and the hidden text are read: bot-kit's scan redacts and the plan's lint skips (not the reader's).
    assert.ok(text.includes(FAKE.githubToken));
    assert.ok(/[\u{E0000}-\u{E007F}]/u.test(text));
    // The fixture's pipe.md is a real FIFO where mkfifo exists (the reader stats it and never opens it).
    const pipe = fs.lstatSync(path.join(fixtures.hostile, ".claude", "agents", "pipe.md"));
    assert.ok(pipe.isFIFO() || pipe.isDirectory());
  });

  it("changed nothing in any home", () => {
    assert.deepEqual(snapshot(path.dirname(fixtures.claude)), untouched);
  });
});

describe("readImportFiles' bounds", () => {
  const root = fs.realpathSync(scratchDir("openbots-import-bounds-"));
  const home = (name) => {
    const dir = path.join(root, name);
    fs.mkdirSync(path.join(dir, ".claude", "agents"), { recursive: true });
    return dir;
  };
  const agent = (name) => `---\nname: ${name}\ndescription: d\n---\nbody\n`;

  it("caps the agents' count (too-many, once, on the folder)", async () => {
    const dir = home("many");
    for (let index = 0; index < IMPORT_LIMITS.agents + 5; index += 1) fs.writeFileSync(path.join(dir, ".claude", "agents", `a${String(index).padStart(3, "0")}.md`), agent(`a${index}`));
    const { files, unread } = await readImportFiles(homesOf(dir));
    assert.equal(files.length, IMPORT_LIMITS.agents);
    assert.deepEqual(unread, [{ tool: "claude-code", path: ".claude/agents", reason: "too-many" }]);
  });

  it("refuses a file that isn't UTF-8, a link to the credentials file or to .aws, and never descends a linked folder", async () => {
    const dir = home("odd");
    const agents = path.join(dir, ".claude", "agents");
    fs.writeFileSync(path.join(agents, "latin1.md"), Buffer.from([0x6e, 0x61, 0xef, 0x76, 0x65, 0xff]));
    fs.writeFileSync(path.join(dir, ".claude", ".credentials.json"), "{}");
    fs.symlinkSync(path.join(dir, ".claude", ".credentials.json"), path.join(agents, "creds.md"));
    fs.mkdirSync(path.join(dir, ".aws"));
    fs.writeFileSync(path.join(dir, ".aws", "credentials"), "[default]\n");
    fs.symlinkSync(path.join(dir, ".aws", "credentials"), path.join(agents, "aws.md"));
    fs.mkdirSync(path.join(dir, "elsewhere"));
    fs.writeFileSync(path.join(dir, "elsewhere", "inner.md"), agent("inner"));
    fs.symlinkSync(path.join(dir, "elsewhere"), path.join(agents, "linked"));
    fs.writeFileSync(path.join(agents, "ok.md"), agent("ok"));
    // A transcript-looking file in a memory folder is never opened (only *.md there).
    fs.mkdirSync(path.join(dir, ".claude", "projects", "p", "memory"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".claude", "projects", "p", "memory", "log.jsonl"), "x");
    fs.writeFileSync(path.join(dir, ".claude", "projects", "p", "memory", "MEMORY.md"), "- index\n");
    const { files, unread } = await readImportFiles(homesOf(dir));
    assert.deepEqual(files.map((file) => file.path).sort(), [".claude/agents/ok.md", ".claude/projects/p/memory/MEMORY.md"]);
    assert.deepEqual(Object.fromEntries(unread.map((entry) => [entry.path, entry.reason])), {
      ".claude/agents/aws.md": "secret-place",
      ".claude/agents/creds.md": "secret-place",
      ".claude/agents/latin1.md": "unreadable",
      ".claude/agents/linked": "not-a-file",
    });
  });

  it("spells an env-override dir's files from its variable, and keeps them inside it or the home", async () => {
    const dir = home("plain");
    const config = path.join(root, "config-elsewhere");
    fs.mkdirSync(path.join(config, "agents"), { recursive: true });
    fs.writeFileSync(path.join(config, "agents", "x.md"), agent("x"));
    fs.writeFileSync(path.join(root, "outside.md"), agent("outside"));
    fs.symlinkSync(path.join(root, "outside.md"), path.join(config, "agents", "out.md"));
    const { files, unread } = await readImportFiles(homesOf(dir, { CLAUDE_CONFIG_DIR: config }));
    assert.deepEqual(files.map((file) => file.path), ["$CLAUDE_CONFIG_DIR/agents/x.md"]);
    assert.deepEqual(unread, [{ tool: "claude-code", path: "$CLAUDE_CONFIG_DIR/agents/out.md", reason: "symlink-out" }]);
  });
});

// ---- the routes ---------------------------------------------------------------------------------

const HOST = "box.tail1234.ts.net";
const OWNER = "you@example.com";
const WEB = `https://${HOST}`;
const remoteHeaders = () => ({ host: `${HOST}:9443`, "tailscale-user-login": OWNER, origin: WEB, "x-forwarded-for": "100.64.0.7" });

function request(port, { method = "GET", url, headers = {}, body } = {}) {
  const payload = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const length = payload === undefined ? {} : { "content-type": "application/json", "content-length": Buffer.byteLength(payload) };
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, ...length, ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode, raw, json: raw ? JSON.parse(raw) : null });
      });
    });
    req.on("error", reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

const digest = (text) => `sha256-${crypto.createHash("sha256").update(text).digest("base64")}`;

describe("the import routes", () => {
  let paths;
  let server;
  let port;
  let token;
  let previous;
  before(async () => {
    previous = process.env[TEST_IMPORT_HOME_ENV];
    // A dev launcher reads the fixture home, never this user's.
    process.env[TEST_IMPORT_HOME_ENV] = fixtures.claude;
    const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(path.dirname(stateDir), "routes-state") } });
    fs.mkdirSync(layout.root, { recursive: true });
    paths = controlPaths(layout, { home: path.dirname(stateDir) });
    token = ensureControlToken(paths.controlDir);
    addAllowedOrigins(paths.controlDir, ["http://127.0.0.1:5174"]);
    server = await startControlServer({ port: 0, paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, claimsPerMinute: 1000, deviceSessions: { mintPairing: (id) => ({ credential: `pairing-for-${id}` }), revokeSessions: () => 1 } });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    if (previous === undefined) delete process.env[TEST_IMPORT_HOME_ENV];
    else process.env[TEST_IMPORT_HOME_ENV] = previous;
  });
  const auth = () => ({ authorization: `Bearer ${token}` });

  it("are all admin, the computer's", () => {
    for (const [key, scope] of Object.entries(IMPORT_ROUTE_SCOPES)) {
      assert.equal(scope, "admin");
      assert.equal(ROUTE_SCOPES[key], "admin");
    }
    for (const key of Object.keys(IMPORT_ROUTE_SCOPES)) assert.ok(server.routeKeys().includes(key), key);
  });

  it("refuses no bearer (401), a remote request (403 local_only) and a phone's token (403 local_only)", async () => {
    assert.equal((await request(port, { method: "POST", url: "/v1/import/scan", body: {} })).status, 401);
    assert.equal((await request(port, { url: "/v1/import/ledger" })).status, 401);
    updateRemote(paths.controlDir, () => ({ version: 1, provider: "tailscale-serve", state: "on", host: HOST, ports: { web: 443, server: 8443, launcher: 9443 }, targets: { web: 5174, server: 4776, launcher: 4779 }, owner: { login: OWNER }, hostHeader: "preserved", enabledAt: new Date().toISOString(), verifiedAt: new Date().toISOString() }));
    const remote = await request(port, { method: "POST", url: "/v1/import/scan", headers: { ...remoteHeaders(), ...auth() }, body: {} });
    assert.equal(remote.status, 403);
    assert.equal(remote.json.word, "LOCAL_ONLY");
    const code = await request(port, { method: "POST", url: "/v1/devices/codes", headers: auth(), body: { label: "phone" } });
    assert.equal(code.status, 200, code.raw);
    const claimed = await request(port, { method: "POST", url: "/v1/devices/claim", headers: remoteHeaders(), body: { code: code.json.code, label: "phone" } });
    assert.equal(claimed.status, 200, claimed.raw);
    const phone = { ...remoteHeaders(), authorization: `Bearer ${claimed.json.controlToken}` };
    for (const [method, url, body] of [["POST", "/v1/import/scan", {}], ["GET", "/v1/import/ledger"], ["POST", "/v1/import/runs", { id: "r", at: "2026-12-11T10:00:00Z", made: [] }], ["DELETE", "/v1/import/runs/r"]]) {
      const answer = await request(port, { method, url, headers: phone, body });
      assert.equal(answer.status, 403, `${method} ${url}`);
      assert.equal(answer.json.code, "local_only");
    }
  });

  it("each handler refuses a phone or a remote context too", async () => {
    const routes = importRoutes({ paths, readJson: async () => ({}) });
    for (const context of [{ remote: true, device: null }, { remote: false, device: { id: "p" } }]) {
      for (const [, , handler] of routes) await assert.rejects(handler({}, { id: "r" }, context), (error) => error.status === 403 && error.code === "local_only");
    }
  });

  it("scans the fixture home, and the answer holds no raw .claude.json: no account, no key, no header, no history", async () => {
    const answer = await request(port, { method: "POST", url: "/v1/import/scan", headers: auth(), body: {} });
    assert.equal(answer.status, 200, answer.raw);
    assert.equal(answer.json.scanVersion, 1);
    assert.ok(answer.json.items.some((item) => item.kind === "agent" && item.name));
    assert.ok(answer.json.items.some((item) => item.kind === "mcp"));
    for (const never of [FAKE.oauthEmail, FAKE.oauthUuid, FAKE.anthropicKey, FAKE.bearer, "oauthAccount", "HISTORY-MUST-NOT-LEAVE", "TRANSCRIPT-MUST-NEVER-BE-READ", "numStartups", fixtures.claude]) assert.ok(!answer.raw.includes(never), never);
    assert.equal((await request(port, { method: "POST", url: "/v1/import/scan", headers: auth(), body: { extra: 1 } })).status, 400);
  });

  it("keeps the ledger: append, merge by key+slug, partial undo, undo (0600)", async () => {
    assert.deepEqual((await request(port, { url: "/v1/import/ledger", headers: auth() })).json, { version: 1, runs: [] });
    const bot = { kind: "bot", key: "claude-code:agent:.claude/agents/code-reviewer.md", hash: digest("a"), slug: "code-reviewer" };
    const note = { kind: "note", key: "claude-code:note:memory", hash: digest("n"), slug: "code-reviewer", path: "memory/imported/claude-code-memory.md", integrity: digest("contents"), line: "- [Claude Code memory](memory/imported/claude-code-memory.md)", items: [{ key: "claude-code:memory:.claude/projects/p/memory/user-role.md", hash: digest("m") }] };
    let answer = await request(port, { method: "POST", url: "/v1/import/runs", headers: auth(), body: { id: "run-1", at: "2026-12-11T10:00:00.000Z", made: [bot] } });
    assert.equal(answer.status, 200, answer.raw);
    assert.deepEqual(answer.json.runs, [{ id: "run-1", at: "2026-12-11T10:00:00.000Z", made: [bot] }]);
    const file = path.join(paths.controlDir, IMPORT_LEDGER_FILE);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    answer = await request(port, { method: "POST", url: "/v1/import/runs", headers: auth(), body: { id: "run-1", at: "2026-12-11T10:05:00.000Z", made: [bot, note] } });
    assert.deepEqual(answer.json.runs[0].made, [bot, note], "no duplicate by key+slug");
    assert.equal(answer.json.runs[0].at, "2026-12-11T10:00:00.000Z");
    await request(port, { method: "POST", url: "/v1/import/runs", headers: auth(), body: { id: "run-2", at: "2026-12-11T11:00:00.000Z", made: [] } });
    answer = await request(port, { method: "DELETE", url: "/v1/import/runs/run-1/made", headers: auth(), body: { keys: [bot.key] } });
    assert.equal(answer.status, 200, answer.raw);
    assert.deepEqual(answer.json.runs[0].made, [note]);
    assert.deepEqual((await request(port, { url: "/v1/import/ledger", headers: auth() })).json, answer.json);
    answer = await request(port, { method: "DELETE", url: "/v1/import/runs/run-1", headers: auth() });
    assert.deepEqual(answer.json.runs.map((run) => run.id), ["run-2"]);
    const missing = await request(port, { method: "DELETE", url: "/v1/import/runs/run-1", headers: auth() });
    assert.equal(missing.status, 404);
    assert.equal(missing.json.word, "NOT_FOUND");
  });

  it("writes a memory note into a Bot's folder and its MEMORY.md line, never over a file or through a link; takes it back while unchanged", async () => {
    const bot = path.join(paths.projectsDir, "keeper");
    fs.mkdirSync(bot, { recursive: true });
    fs.writeFileSync(path.join(bot, "bot.json"), "{}");
    fs.writeFileSync(path.join(bot, "MEMORY.md"), "# Memory\n\n- [Old](memory/old.md)\n");
    const line = "- [Claude Code memory](memory/imported/claude-code-memory.md): what I learned about you";
    const note = { slug: "keeper", path: "memory/imported/claude-code-memory.md", contents: "# From Claude Code\n\n- likes short answers\n", line };
    let answer = await request(port, { method: "POST", url: "/v1/import/notes", headers: auth(), body: note });
    assert.equal(answer.status, 200, answer.raw);
    assert.deepEqual(answer.json, { path: note.path, integrity: digest(note.contents) });
    assert.equal(fs.readFileSync(path.join(bot, note.path), "utf8"), note.contents);
    assert.equal(fs.readFileSync(path.join(bot, "MEMORY.md"), "utf8"), `# Memory\n\n${line}\n- [Old](memory/old.md)\n`);
    // Never over a file that is there.
    answer = await request(port, { method: "POST", url: "/v1/import/notes", headers: auth(), body: { ...note, contents: "other" } });
    assert.equal(answer.status, 409);
    assert.equal(fs.readFileSync(path.join(bot, note.path), "utf8"), note.contents);
    // Changed since: kept; the line goes either way.
    fs.writeFileSync(path.join(bot, note.path), `${note.contents}- the owner's own edit\n`);
    answer = await request(port, { method: "POST", url: "/v1/import/notes/remove", headers: auth(), body: { slug: "keeper", path: note.path, integrity: digest(note.contents), line } });
    assert.deepEqual(answer.json, { removed: false, reason: "changed" });
    assert.ok(fs.existsSync(path.join(bot, note.path)));
    assert.equal(fs.readFileSync(path.join(bot, "MEMORY.md"), "utf8"), "# Memory\n\n- [Old](memory/old.md)\n");
    // Unchanged: removed.
    fs.writeFileSync(path.join(bot, note.path), note.contents);
    answer = await request(port, { method: "POST", url: "/v1/import/notes/remove", headers: auth(), body: { slug: "keeper", path: note.path, integrity: digest(note.contents), line } });
    assert.deepEqual(answer.json, { removed: true });
    assert.ok(!fs.existsSync(path.join(bot, note.path)));
    // The folders it was written into go with it while empty (the Bot's folder as it was).
    assert.ok(!fs.existsSync(path.join(bot, "memory")));
    answer = await request(port, { method: "POST", url: "/v1/import/notes/remove", headers: auth(), body: { slug: "keeper", path: note.path, integrity: digest(note.contents), line } });
    assert.deepEqual(answer.json, { removed: false, reason: "missing" });
    // A linked memory/imported/ or memory/: refused, nothing written outside.
    const outside = fs.realpathSync(scratchDir("openbots-import-outside-"));
    fs.mkdirSync(path.join(bot, "memory"), { recursive: true });
    fs.symlinkSync(outside, path.join(bot, "memory", "imported"));
    answer = await request(port, { method: "POST", url: "/v1/import/notes", headers: auth(), body: note });
    assert.equal(answer.status, 403, answer.raw);
    fs.rmSync(path.join(bot, "memory"), { recursive: true, force: true });
    fs.symlinkSync(outside, path.join(bot, "memory"));
    answer = await request(port, { method: "POST", url: "/v1/import/notes", headers: auth(), body: note });
    assert.equal(answer.status, 403, answer.raw);
    assert.deepEqual(fs.readdirSync(outside), []);
    fs.unlinkSync(path.join(bot, "memory"));
    // Bad bodies, and a Bot that isn't there.
    for (const body of [{ ...note, path: "memory/imported/../x.md" }, { ...note, path: "memory/imported/A.md" }, { ...note, path: "MEMORY.md" }, { ...note, line: "@~/.ssh/id_rsa" }, { ...note, line: "a\nb" }, { ...note, contents: "x".repeat(512 * 1024 + 1) }, { ...note, extra: 1 }, { ...note, slug: "Bad Slug" }]) {
      const refused = await request(port, { method: "POST", url: "/v1/import/notes", headers: auth(), body });
      assert.equal(refused.status, 400, JSON.stringify(body).slice(0, 120));
    }
    assert.equal((await request(port, { method: "POST", url: "/v1/import/notes", headers: auth(), body: { ...note, slug: "nobody" } })).status, 404);
  });

  it("refuses a bad run with 400 BAD_REQUEST", async () => {
    const bot = { kind: "bot", key: "k", hash: digest("a"), slug: "scout" };
    const note = { kind: "note", key: "k", hash: digest("a"), slug: "scout", path: "memory/imported/a.md", integrity: digest("b"), line: "- a", items: [] };
    const run = (made, extra = {}) => ({ id: "run-x", at: "2026-12-11T10:00:00Z", made, ...extra });
    const bodies = [
      run([bot], { id: "Run_X" }),
      run([bot], { id: "x".repeat(65) }),
      run([bot], { at: "yesterday" }),
      run([bot], { extra: 1 }),
      { id: "run-x", made: [] },
      run([{ ...bot, kind: "agent" }]),
      run([{ ...bot, key: "k".repeat(601) }]),
      run([{ ...bot, hash: "abc" }]),
      run([{ ...bot, slug: "Not A Slug" }]),
      run([{ ...bot, extra: true }]),
      run([{ ...note, path: "memory/other/a.md" }]),
      run([{ ...note, path: "memory/imported/../../bot.json.md" }]),
      run([{ ...note, path: "memory/imported/a.txt" }]),
      run([{ ...note, line: "x".repeat(2001) }]),
      run([{ ...note, line: "two\nlines" }]),
      run([{ ...note, integrity: "nope" }]),
      run([{ ...note, items: [{ key: "k" }] }]),
      run([{ ...note, items: Array.from({ length: IMPORT_LIMITS.memories + 1 }, () => ({ key: "k", hash: digest("a") })) }]),
      run([{ ...note, items: undefined }]),
      run(Array.from({ length: IMPORT_LIMITS.madePerRun + 1 }, (_, index) => ({ ...bot, key: `k${index}` }))),
      [],
      "run",
    ];
    for (const body of bodies) {
      const answer = await request(port, { method: "POST", url: "/v1/import/runs", headers: auth(), body });
      assert.equal(answer.status, 400, JSON.stringify(body).slice(0, 200));
      assert.equal(answer.json.word, "BAD_REQUEST");
    }
    for (const body of [{}, { keys: [] }, { keys: ["k"], more: 1 }, { keys: [3] }]) {
      assert.equal((await request(port, { method: "DELETE", url: "/v1/import/runs/run-2/made", headers: auth(), body })).status, 400, JSON.stringify(body));
    }
    assert.equal((await request(port, { method: "DELETE", url: "/v1/import/runs/BAD_ID", headers: auth() })).status, 400);
  });
});
