// The bots settings never pass what Claude reads (botsSettingsState.mjs CLAUDE_SETTINGS_MAX_BYTES):
// Claude ignores a larger file whole, and with it the sandbox, every deny and the tool guard
// (measured on 2.1.345: at 700 Bots a Bot's shell ran unsandboxed and read other Bots' memory).
// Past it the launcher writes the lock-down; a new Bot past the bound is refused with a code.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { MAX_BOTS, botFolderScan } from "../src/control/bots.mjs";
import { folderLockdown } from "../src/control/botFolderSettings.mjs";
import { markSettings } from "../src/control/botsGate.mjs";
import { assertRoomForBot, ensureBotsSettings } from "../src/control/botsSettings.mjs";
import { CWD_MOVING_TOOLS, LOCKDOWN_TOOLS, SELF_DRIVING_TOOLS } from "../src/control/botsPolicy.mjs";
import { botRootDenyWrites, denyWriteBytes, LAST_RESORT_MAX_BYTES, LAST_RESORT_MEMORY_EXCLUDES } from "../src/control/botsRules.mjs";
import { MEMORY_DIRS, MEMORY_FILES } from "../src/control/hostContext.mjs";
import { BOTS_SETTINGS_CREATE_LIMIT, CLAUDE_SETTINGS_MAX_BYTES, readState, STATE_FILE } from "../src/control/botsSettingsState.mjs";
import { botsProviderInfo } from "../src/control/botsProviderInfo.mjs";
import { MAX_DENIED_TEMP_DIRS } from "../src/control/botFolderSettings.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { resolveLayout } from "../src/paths.mjs";

const ENV = { PATH: "/usr/bin:/bin" };

/** A host like this one: $HOME is a symlink, Bot folders under <state>/projects. */
function machine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-bound-")));
  const realHome = path.join(root, "real", "home");
  fs.mkdirSync(realHome, { recursive: true });
  const linkHome = path.join(root, "link-home");
  fs.symlinkSync(realHome, linkHome);
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(linkHome, "opne-bots-dev") } });
  // A new enough bwrap whatever this host has: with an old one of its own (a CI runner's Ubuntu) the
  // full settings rightly deny the shell too (refusedBwrap.test.mjs), and the lock-down could not be told apart.
  const paths = { ...controlPaths(layout, { home: linkHome, env: {} }), sandboxTrials: { versionOf: () => "bubblewrap 0.13.1" } };
  const bot = (slug) => {
    const dir = path.join(layout.projectsDir, slug);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "bot.json"), "{}\n");
    return dir;
  };
  return { root, linkHome, realHome, layout, paths, bot, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

const settingsFile = (paths) => path.join(paths.claudeBotsDir, "settings.json");
const settingsOf = (paths) => JSON.parse(fs.readFileSync(settingsFile(paths), "utf8"));
/** The hooks of settings with none but the Bots' gate's mark. */
const markOnly = (paths) => markSettings(paths, { ...settingsOf(paths), hooks: undefined }).settings.hooks;
const bytesOf = (file) => fs.statSync(file).size;

describe("the bots settings never pass what Claude reads", () => {
  let host;
  let full;
  before(() => {
    host = machine();
    for (let index = 0; index < 12; index += 1) host.bot(`bot-${index}`);
    ensureBotsSettings(host.paths, { env: ENV });
    full = bytesOf(settingsFile(host.paths));
  });
  after(() => host.cleanup());

  it("locks down every tool the policy denies by name, too", () => {
    for (const tool of [...SELF_DRIVING_TOOLS, ...CWD_MOVING_TOOLS]) assert.ok(LOCKDOWN_TOOLS.includes(tool), tool);
  });

  it("uses Claude's limit, and a new Bot's room under it covers every learned MCP name at its cap", () => {
    assert.equal(CLAUDE_SETTINGS_MAX_BYTES, 2_097_152);
    assert.equal(BOTS_SETTINGS_CREATE_LIMIT, CLAUDE_SETTINGS_MAX_BYTES - 256 * 1024);
    // The headroom's measure: 256 admitted and 512 seen names of 64 characters (the caps).
    const name = (prefix, index) => `${prefix}${String(index).padStart(4, "0")}`.padEnd(64, "x");
    const state = readState(host.paths.controlDir);
    const admittedMcpServers = Array.from({ length: 256 }, (_, index) => name("a", index));
    const seenMcpServers = Array.from({ length: 512 }, (_, index) => name("s", index));
    fs.writeFileSync(path.join(host.paths.controlDir, STATE_FILE), `${JSON.stringify({ ...state, admittedMcpServers, seenMcpServers })}\n`, { mode: 0o600 });
    ensureBotsSettings(host.paths, { env: ENV });
    const grown = bytesOf(settingsFile(host.paths)) - full;
    assert.ok(grown > 100_000 && grown < 256 * 1024, `learned names at their caps take ${grown} bytes`);
    fs.writeFileSync(path.join(host.paths.controlDir, STATE_FILE), `${JSON.stringify({ ...readState(host.paths.controlDir), admittedMcpServers: [], seenMcpServers: [] })}\n`, { mode: 0o600 });
    ensureBotsSettings(host.paths, { env: ENV });
    assert.equal(bytesOf(settingsFile(host.paths)), full);
  });

  it("writes the lock-down when the full settings would be larger: every tool denied, no server, the sandbox on and required", () => {
    // The opt-out does not loosen the lock-down.
    ensureBotsSettings(host.paths, { env: ENV, options: { sandbox: "optional" } });
    const fullOptional = bytesOf(settingsFile(host.paths));
    const limit = fullOptional - 1;
    ensureBotsSettings(host.paths, { env: ENV, maxSettingsBytes: limit });
    assert.ok(bytesOf(settingsFile(host.paths)) <= limit, "never larger than the limit");
    const locked = settingsOf(host.paths);
    for (const tool of LOCKDOWN_TOOLS) assert.ok(locked.permissions.deny.includes(tool), tool);
    assert.deepEqual(locked.allowedMcpServers, []);
    assert.equal(locked.sandbox.enabled, true);
    assert.equal(locked.sandbox.failIfUnavailable, true);
    assert.equal(locked.sandbox.allowUnsandboxedCommands, false);
    assert.equal(locked.permissions.disableBypassPermissionsMode, "disable");
    assert.deepEqual(locked.hooks, markOnly(host.paths), "no guard hook (its tools are denied): the gate's mark alone");
    // Every other deny stays: the user's home hidden, the bots dir and launcher state denied.
    for (const dir of [host.linkHome, host.realHome]) assert.ok(locked.sandbox.filesystem.denyRead.includes(dir), dir);
    assert.ok(locked.sandbox.filesystem.denyWrite.includes(host.paths.controlDir));
    // What made it large is gone (only a shell could write those, and Bash is denied).
    const perBot = new Set(botRootDenyWrites(host.paths, [path.join(host.layout.projectsDir, "bot-0")]));
    assert.ok(!locked.sandbox.filesystem.denyWrite.some((entry) => perBot.has(entry)));
    const state = readState(host.paths.controlDir);
    assert.equal(state.settingsSize.locked, true);
    assert.equal(state.settingsSize.bytes, fullOptional);
    assert.ok(state.managed.deny.includes("Bash"), "the state names what the file holds");
    assert.ok(state.lastEnsure.problems.some((problem) => problem.startsWith("Every Bot is stopped from using tools")));
    assert.equal(botsProviderInfo(host.paths, { env: ENV }).settingsLimit.locked, true);
  });

  it("goes back to the full settings once they fit again, with nothing of the lock-down left", () => {
    ensureBotsSettings(host.paths, { env: ENV, options: { sandbox: "required" } });
    const back = settingsOf(host.paths);
    for (const tool of ["Bash", "Read", "Edit", "Write", "ToolSearch", "AskUserQuestion"]) assert.ok(!back.permissions.deny.includes(tool), tool);
    assert.ok(back.allowedMcpServers.length > 0);
    const perBot = botRootDenyWrites(host.paths, [path.join(host.layout.projectsDir, "bot-0")]);
    for (const entry of perBot) assert.ok(back.sandbox.filesystem.denyWrite.includes(entry), entry);
    assert.equal(readState(host.paths.controlDir).settingsSize.locked, false);
    assert.equal(bytesOf(settingsFile(host.paths)), full);
    assert.equal(botsProviderInfo(host.paths, { env: ENV }).settingsLimit.locked, false);
  });

  it("keeps the person's own entries in the lock-down when it fits", () => {
    const own = settingsOf(host.paths);
    own.statusLine = { type: "command", command: "true" };
    fs.writeFileSync(settingsFile(host.paths), `${JSON.stringify(own, null, 2)}\n`, { mode: 0o600 });
    ensureBotsSettings(host.paths, { env: ENV, maxSettingsBytes: full - 1 });
    assert.deepEqual(settingsOf(host.paths).statusLine, { type: "command", command: "true" });
    ensureBotsSettings(host.paths, { env: ENV });
    assert.deepEqual(settingsOf(host.paths).statusLine, { type: "command", command: "true" });
  });

  it("writes the minimal lock-down when the lock-down does not fit, and the full file again after", () => {
    // Without the person's own entries (an earlier test's): a lock-down that drops them can't bring them back.
    const own = settingsOf(host.paths);
    delete own.statusLine;
    fs.writeFileSync(settingsFile(host.paths), `${JSON.stringify(own, null, 2)}\n`, { mode: 0o600 });
    ensureBotsSettings(host.paths, { env: ENV });
    const before = settingsOf(host.paths);
    ensureBotsSettings(host.paths, { env: ENV, maxSettingsBytes: full - 1 });
    const lockdown = bytesOf(settingsFile(host.paths));
    ensureBotsSettings(host.paths, { env: ENV, maxSettingsBytes: lockdown - 1 });
    const minimal = bytesOf(settingsFile(host.paths));
    assert.ok(minimal <= lockdown - 1, `${minimal} under ${lockdown - 1}`);
    const locked = settingsOf(host.paths);
    for (const tool of LOCKDOWN_TOOLS) assert.ok(locked.permissions.deny.includes(tool), tool);
    assert.equal(locked.sandbox.enabled, true);
    assert.equal(locked.sandbox.failIfUnavailable, true);
    // Still the host's denies (the user's home hidden): the minimal one, not the last resort.
    assert.ok(locked.sandbox.filesystem.denyRead.includes(host.linkHome));
    assert.equal(readState(host.paths.controlDir).settingsSize.locked, true);
    ensureBotsSettings(host.paths, { env: ENV });
    // The same settings again (JSON key order aside: the guard's `hooks` key comes back last).
    assert.deepEqual(settingsOf(host.paths), before);
    assert.equal(bytesOf(settingsFile(host.paths)), full);
  });

  it("writes the last resort, a constant with no host list, when even the minimal lock-down does not fit", () => {
    ensureBotsSettings(host.paths, { env: ENV });
    const before = settingsOf(host.paths);
    ensureBotsSettings(host.paths, { env: ENV, maxSettingsBytes: full - 1 });
    ensureBotsSettings(host.paths, { env: ENV, maxSettingsBytes: bytesOf(settingsFile(host.paths)) - 1 });
    const minimal = bytesOf(settingsFile(host.paths));
    const limit = minimal - 1;
    assert.ok(limit >= LAST_RESORT_MAX_BYTES, "this host's minimal lock-down is larger than the last resort may be");
    ensureBotsSettings(host.paths, { env: ENV, maxSettingsBytes: limit });
    const last = bytesOf(settingsFile(host.paths));
    assert.ok(last <= LAST_RESORT_MAX_BYTES && last <= limit, `${last} bytes`);
    const locked = settingsOf(host.paths);
    for (const tool of LOCKDOWN_TOOLS) assert.ok(locked.permissions.deny.includes(tool), tool);
    assert.deepEqual(locked.allowedMcpServers, []);
    assert.equal(locked.permissions.disableBypassPermissionsMode, "disable");
    assert.equal(locked.sandbox.enabled, true);
    assert.equal(locked.sandbox.failIfUnavailable, true);
    assert.equal(locked.sandbox.allowUnsandboxedCommands, false);
    // No host list: nothing in the file names this host.
    assert.deepEqual(locked.hooks, markOnly(host.paths), "no hook of the host's runs: the gate's mark alone");
    assert.ok(!JSON.stringify({ ...locked, hooks: null }).includes(host.root), "no path of the host");
    assert.deepEqual(locked.sandbox.filesystem.denyRead, []);
    // Every memory file excluded by name, anywhere (a locked-down Bot still answers): constants only.
    assert.deepEqual(locked.claudeMdExcludes, [...LAST_RESORT_MEMORY_EXCLUDES]);
    for (const file of MEMORY_FILES) assert.ok(locked.claudeMdExcludes.includes(`**/${file}`), file);
    for (const dir of MEMORY_DIRS) assert.ok(locked.claudeMdExcludes.includes(`**/${dir}/**`), dir);
    const state = readState(host.paths.controlDir);
    assert.equal(state.settingsSize.locked, true);
    assert.equal(state.managed.lastResort, true, "the state names what the file holds");
    assert.ok(state.lastEnsure.problems.some((problem) => problem.startsWith("Every Bot is stopped from using tools")));
    // The next ensure that fits replaces it cleanly.
    ensureBotsSettings(host.paths, { env: ENV });
    assert.deepEqual(settingsOf(host.paths), before);
    assert.equal(bytesOf(settingsFile(host.paths)), full);
    assert.equal(readState(host.paths.controlDir).settingsSize.locked, false);
    // A limit under what the last resort may take is refused: a file under the limit always exists.
    assert.throws(() => ensureBotsSettings(host.paths, { env: ENV, maxSettingsBytes: LAST_RESORT_MAX_BYTES - 1 }), RangeError);
  });

  it("keeps a Bot folder's lock-down under 8 KiB with the longest path its env file can have", () => {
    const text = `${JSON.stringify(folderLockdown({ envFile: `/${"p".repeat(4095)}` }), null, 2)}\n`;
    assert.ok(Buffer.byteLength(text) < 8 * 1024, `${Buffer.byteLength(text)} bytes`);
  });

  it("locks every Bot down when there are more Bot folders than the scan lists", () => {
    assert.equal(botFolderScan(host.paths, { max: 12 }).truncated, false);
    assert.equal(botFolderScan(host.paths, { max: 11 }).truncated, true);
    ensureBotsSettings(host.paths, { env: ENV, maxBotFolders: 11 });
    assert.ok(settingsOf(host.paths).permissions.deny.includes("Bash"));
    ensureBotsSettings(host.paths, { env: ENV });
    assert.ok(!settingsOf(host.paths).permissions.deny.includes("Bash"));
  });
});

describe("a Bot folder's own settings never pass what Claude reads", () => {
  let host;
  before(() => {
    host = machine();
    host.bot("chief");
    host.bot("scout");
    ensureBotsSettings(host.paths, { env: ENV });
  });
  after(() => host.cleanup());
  const folderFile = (slug) => path.join(host.layout.projectsDir, slug, ".claude", "settings.json");

  it("writes the folder's lock-down when its settings would be larger, and its full settings once they fit", () => {
    // The person's own entries make it large: 1.9 MiB of them, readable, and the ensure adds its own.
    const own = JSON.parse(fs.readFileSync(folderFile("scout"), "utf8"));
    // Padding up to 400 bytes under the limit: what one more Bot adds to scout's denies (over 1 KB) passes it.
    const pad = (index) => `Read(/nowhere/${String(index).padStart(6, "0")}/${"x".repeat(40)}/**)`;
    const base = Buffer.byteLength(`${JSON.stringify(own, null, 2)}\n`);
    const each = 6 + JSON.stringify(pad(0)).length + 2;
    own.permissions.deny = [...own.permissions.deny, ...Array.from({ length: Math.floor((CLAUDE_SETTINGS_MAX_BYTES - 400 - base) / each) }, (_, index) => pad(index))];
    fs.writeFileSync(folderFile("scout"), `${JSON.stringify(own, null, 2)}\n`);
    assert.ok(bytesOf(folderFile("scout")) <= CLAUDE_SETTINGS_MAX_BYTES && bytesOf(folderFile("scout")) > CLAUDE_SETTINGS_MAX_BYTES - 500, String(bytesOf(folderFile("scout"))));
    // One more Bot: scout's managed denies grow past the limit.
    host.bot("third");
    ensureBotsSettings(host.paths, { env: ENV });
    assert.ok(bytesOf(folderFile("scout")) <= CLAUDE_SETTINGS_MAX_BYTES);
    const locked = JSON.parse(fs.readFileSync(folderFile("scout"), "utf8"));
    assert.deepEqual(locked, folderLockdown({ envFile: locked.env.CLAUDE_ENV_FILE }));
    for (const tool of LOCKDOWN_TOOLS) assert.ok(locked.permissions.deny.includes(tool), tool);
    const state = readState(host.paths.controlDir);
    assert.deepEqual(state.folderLockdown.folders, [path.join(host.layout.projectsDir, "scout")]);
    assert.ok(state.lastEnsure.problems.some((problem) => problem.startsWith("A Bot is stopped from using tools")));
    assert.equal(botsProviderInfo(host.paths, { env: ENV }).settingsLimit.lockedFolders, 1);
    // The chief's file is untouched by it.
    assert.ok(!JSON.parse(fs.readFileSync(folderFile("chief"), "utf8")).permissions.deny.includes("Bash"));
    // Next ensure: it fits again (the padding went with the lock-down), so nothing of the lock-down stays.
    ensureBotsSettings(host.paths, { env: ENV });
    const back = JSON.parse(fs.readFileSync(folderFile("scout"), "utf8"));
    for (const tool of LOCKDOWN_TOOLS) assert.ok(!back.permissions.deny.includes(tool), tool);
    assert.ok(back.permissions.deny.some((rule) => rule.startsWith("Read(/") && rule.includes("/projects/")));
    assert.deepEqual(readState(host.paths.controlDir).folderLockdown.folders, []);
  });

  it("sets a file Claude would ignore aside and writes it again (it was never rewritten)", () => {
    const own = JSON.parse(fs.readFileSync(folderFile("chief"), "utf8"));
    own.permissions.deny = [...own.permissions.deny, ...Array.from({ length: 40_000 }, (_, index) => `Read(/nowhere/${String(index).padStart(6, "0")}/${"y".repeat(40)}/**)`)];
    fs.writeFileSync(folderFile("chief"), `${JSON.stringify(own, null, 2)}\n`);
    assert.ok(bytesOf(folderFile("chief")) > CLAUDE_SETTINGS_MAX_BYTES);
    ensureBotsSettings(host.paths, { env: ENV });
    assert.ok(bytesOf(folderFile("chief")) <= CLAUDE_SETTINGS_MAX_BYTES);
    const rewritten = JSON.parse(fs.readFileSync(folderFile("chief"), "utf8"));
    assert.ok(rewritten.permissions.deny.some((rule) => rule.startsWith("Read(/") && rule.includes("/projects/")), "its managed denies again");
    assert.ok(typeof rewritten.env?.CLAUDE_ENV_FILE === "string");
    assert.ok(fs.existsSync(`${folderFile("chief")}.too-large`), "kept for the person");
  });
});

describe("a new Bot past the bound is refused before anything is made", () => {
  let host;
  before(() => {
    host = machine();
    host.bot("chief");
    ensureBotsSettings(host.paths, { env: ENV });
  });
  after(() => host.cleanup());

  it("keeps MAX_BOTS under what each Bot is denied of the others' temp dirs", () => {
    assert.ok(MAX_BOTS < MAX_DENIED_TEMP_DIRS, `${MAX_BOTS} < ${MAX_DENIED_TEMP_DIRS}`);
    assert.equal(MAX_BOTS, 400);
  });

  it("refuses with bots_limit at MAX_BOTS Bot folders", () => {
    for (let index = 1; index < MAX_BOTS; index += 1) fs.mkdirSync(path.join(host.layout.projectsDir, `fill-${String(index).padStart(3, "0")}`));
    // Only the count here: whether 400 Bots' denies fit the size bound depends on how long this
    // machine's temp path is (every deny carries it; a Mac's /var/folders/…/T/ is about 50 characters,
    // Linux's /tmp 4), and the next test checks that bound. A larger limit keeps it out of the way.
    ensureBotsSettings(host.paths, { env: ENV, maxSettingsBytes: 64 * 1024 * 1024 });
    // Re-making an existing Bot's folder name is the create's own refusal, not this one.
    assert.doesNotThrow(() => assertRoomForBot(host.paths, "fill-001"));
    assert.throws(() => assertRoomForBot(host.paths, "newcomer"), (error) => error.status === 409 && error.code === "bots_limit");
    // (The ensure gave each folder its own settings: they go with it.)
    fs.rmSync(path.join(host.layout.projectsDir, "fill-001"), { recursive: true });
    assert.doesNotThrow(() => assertRoomForBot(host.paths, "newcomer"));
    for (let index = 2; index < MAX_BOTS; index += 1) fs.rmSync(path.join(host.layout.projectsDir, `fill-${String(index).padStart(3, "0")}`), { recursive: true });
    ensureBotsSettings(host.paths, { env: ENV });
  });

  it("refuses with sandbox_limit when the settings would pass the create limit with the new Bot", () => {
    const full = bytesOf(settingsFile(host.paths));
    const cost = denyWriteBytes(botRootDenyWrites(host.paths, [path.join(path.resolve(host.layout.projectsDir), "newcomer")]));
    assert.ok(cost > 1000, `a Bot's literal denies take ${cost} bytes`);
    // A limit that leaves room for half of it.
    ensureBotsSettings(host.paths, { env: ENV, maxSettingsBytes: full + 256 * 1024 + Math.floor(cost / 2) });
    assert.throws(() => assertRoomForBot(host.paths, "newcomer"), (error) => error.status === 409 && error.code === "sandbox_limit");
    ensureBotsSettings(host.paths, { env: ENV, maxSettingsBytes: full + 256 * 1024 + cost });
    assert.doesNotThrow(() => assertRoomForBot(host.paths, "newcomer"));
    // A folder the last ensure did not list counts too.
    host.bot("unlisted");
    assert.throws(() => assertRoomForBot(host.paths, "newcomer"), (error) => error.code === "sandbox_limit");
    fs.rmSync(path.join(host.layout.projectsDir, "unlisted"), { recursive: true });
    ensureBotsSettings(host.paths, { env: ENV });
    assert.doesNotThrow(() => assertRoomForBot(host.paths, "newcomer"));
  });
});
