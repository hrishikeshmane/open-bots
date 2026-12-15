// Computer use wiring (docs/hld/computer-use.md phase 1 item 5): the BotState switch, the Bot
// folder's `.mcp.json` `computer` entry, the bots settings (pin, allowlist, allow/ask rules,
// enabledMcpjsonServers, the hand-added allow strip, denies on <state>/computer for every Bot) and
// codex-bots' config.toml (the `computer` table, its approvals, the read deny), the delete hook.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

import { COMPUTER_MCP_FILE, computerEntry, computerRoot, computerSocket, setComputerEnabled } from "../src/computer/enable.mjs";
import { ACT, claudeToolRule, READ } from "../src/computer/tools.mjs";
import { createBotFolder, getBotState, MANAGED_MCP_KEYS, putBotState, readBotMcpJson, removeBotFolder, setBotComputer, writeBotMcpConnectors } from "../src/control/bots.mjs";
import { ensureBotsSettings } from "../src/control/botsSettings.mjs";
import { validateOptions, DEFAULT_OPTIONS } from "../src/control/botsSettingsState.mjs";
import { managedRules } from "../src/control/botsRules.mjs";
import { ensureCodexBotsConfig, managedCodexConfig } from "../src/control/codexBotsConfig.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";

const T = "2026-10-21T07:30:00Z";
const ENV = { PATH: "/usr/bin:/bin" };

function fakeMachine({ deny = "" } = {}) {
  const root = fs.realpathSync(scratchDir("openbots-computer-wiring-"));
  const realHome = path.join(root, "real", "home");
  fs.mkdirSync(realHome, { recursive: true });
  const linkHome = path.join(root, "link-home");
  fs.symlinkSync(realHome, linkHome);
  const state = path.join(linkHome, "opne-bots-dev");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  const paths = controlPaths(layout, { home: linkHome, env: { ...ENV, ...(deny ? { OPEN_BOTS_DENY_MCP: deny } : {}) } });
  return { root, realHome, linkHome, layout, paths };
}

function botState(slug, overrides = {}) {
  return {
    stateVersion: 1,
    slug,
    environmentId: "env-1",
    projectId: `project-${slug}`,
    workspaceRoot: `/srv/projects/${slug}`,
    homeThreadId: "thread-1",
    previousThreadIds: [],
    placement: { section: null, pinned: false, hidden: false },
    primary: false,
    providerInstanceId: "claude-bots",
    model: null,
    install: { source: { kind: "authored" }, specId: slug, version: "1.0.0", installedAt: T, baseFiles: {} },
    trust: { origin: "authored" },
    routines: {},
    grants: [],
    generated: {},
    memory: { audiences: {} },
    rooms: [],
    createdAt: T,
    updatedAt: T,
    ...overrides,
  };
}

function addBot(m, slug, overrides) {
  createBotFolder(m.paths, slug);
  fs.writeFileSync(path.join(m.paths.projectsDir, slug, "bot.json"), "{}");
  putBotState(m.paths, slug, botState(slug, overrides));
}

const settingsOf = (m) => JSON.parse(fs.readFileSync(path.join(m.paths.claudeBotsDir, "settings.json"), "utf8"));
const ensureClaude = (m) => ensureBotsSettings(m.paths, { env: ENV });
const computerAllows = [...READ, ...ACT].map(claudeToolRule);
const CONFIRM_RULE = claudeToolRule("preview_confirm");

function fakeHost() {
  const calls = [];
  return {
    calls,
    listen: async (botId) => calls.push(`listen ${botId}`),
    unlisten: async (botId) => calls.push(`unlisten ${botId}`),
    remove: async (botId) => calls.push(`remove ${botId}`),
  };
}

/** Every spelling of the computer root (typed through the symlinked home, and resolved). */
const computerSpellings = (m) => [computerRoot(m.paths), path.join(m.realHome, "opne-bots-dev", "computer")];

describe("the computer's denies", () => {
  it("deny <state>/computer to every Bot, always: Read, Edit, Write and the sandbox, in both spellings", () => {
    const m = fakeMachine();
    const rules = managedRules(m.paths, {});
    const [typed, real] = computerSpellings(m);
    assert.ok(typed.startsWith(m.linkHome));
    for (const dir of [typed, real]) {
      for (const tool of ["Read", "Edit", "Write"]) assert.ok(rules.deny.includes(`${tool}(/${dir}/**)`), `${tool} ${dir}`);
      assert.ok(rules.sandboxDenyRead.includes(dir), `sandbox read ${dir}`);
      assert.ok(rules.sandboxDenyWrite.includes(dir), `sandbox write ${dir}`);
    }
    // Off everywhere: nothing of the computer is allowed, asked, pinned or enabled.
    assert.ok(!rules.allowedMcpServers.includes("computer"));
    assert.ok(!rules.allow.some((rule) => rule.startsWith("mcp__computer")));
    assert.ok(!rules.ask.includes(CONFIRM_RULE));
    assert.deepEqual(rules.enabledMcpjsonServers, ["connectors"]);
    assert.deepEqual(rules.allowedMcpCommands, []);
  });

  it("a user can't opt in a server of their own named computer", () => {
    assert.throws(() => validateOptions({ userMcpServers: ["computer"] }, DEFAULT_OPTIONS), /own browser/);
  });
});

describe("turning a Bot's Computer on and off (Claude)", () => {
  it("writes the state, the .mcp.json entry, the pin, the allows and the ask, then listens; and undoes it all", async () => {
    const m = fakeMachine();
    addBot(m, "shop-bot");
    addBot(m, "plain-bot");
    ensureClaude(m);
    assert.ok(fs.statSync(computerRoot(m.paths)).isDirectory(), "the root exists so its denies bind");
    const host = fakeHost();
    const ensure = () => ensureClaude(m);

    const on = await setComputerEnabled({ paths: m.paths, botId: "shop-bot", enabled: true, host, ensure });
    assert.equal(on.computer.enabled, true);
    assert.deepEqual(getBotState(m.paths, "shop-bot").body.computer, on.computer);
    const entry = readBotMcpJson(m.paths, "shop-bot").doc.mcpServers.computer;
    assert.deepEqual(entry, { type: "stdio", command: process.execPath, args: [COMPUTER_MCP_FILE, "--socket", computerSocket(m.paths, "shop-bot")] });
    assert.equal(readBotMcpJson(m.paths, "plain-bot").doc, null, "another Bot gets no entry");

    const settings = settingsOf(m);
    assert.ok(settings.allowedMcpServers.some((item) => item.serverName === "computer"));
    assert.ok(settings.allowedMcpServers.some((item) => JSON.stringify(item.serverCommand) === JSON.stringify([entry.command, ...entry.args])), "pinned by its exact command line");
    for (const rule of computerAllows) assert.ok(settings.permissions.allow.includes(rule), rule);
    assert.ok(!settings.permissions.allow.includes(CONFIRM_RULE), "confirm is never allowed");
    assert.ok(settings.permissions.ask.includes(CONFIRM_RULE));
    assert.ok(settings.enabledMcpjsonServers.includes("computer"));
    assert.ok(!settings.deniedMcpServers.some((item) => item.serverName === "computer"));
    // T3's own browser stays denied.
    assert.ok(settings.permissions.deny.includes("mcp__t3-code__preview_open"));
    for (const dir of computerSpellings(m)) assert.ok(settings.permissions.deny.includes(`Read(/${dir}/**)`));
    assert.deepEqual(host.calls, ["listen shop-bot"]);

    // A state PUT never flips the switch: the stored value stays.
    const { etag } = getBotState(m.paths, "shop-bot").headers;
    const put = putBotState(m.paths, "shop-bot", { ...getBotState(m.paths, "shop-bot").body, computer: { enabled: false } }, { ifMatch: etag });
    assert.equal(put.body.computer.enabled, true);
    const sneaky = putBotState(m.paths, "plain-bot", { ...getBotState(m.paths, "plain-bot").body, computer: { enabled: true } }, { ifMatch: getBotState(m.paths, "plain-bot").headers.etag });
    assert.equal(sneaky.body.computer, undefined);

    // A connectors write keeps the computer entry, and back.
    writeBotMcpConnectors(m.paths, "shop-bot", { type: "stdio", command: "/bin/true", args: [] });
    assert.deepEqual(Object.keys(readBotMcpJson(m.paths, "shop-bot").doc.mcpServers).sort(), ["computer", "connectors"]);
    writeBotMcpConnectors(m.paths, "shop-bot", null);
    assert.deepEqual(readBotMcpJson(m.paths, "shop-bot").doc.mcpServers.computer, entry);
    assert.ok(MANAGED_MCP_KEYS.includes("computer"), "the launcher owns the key (exports and imports never carry .mcp.json)");

    const onAt = put.body.computer.changedAt;
    assert.ok(Number.isFinite(Date.parse(onAt)), "On records when it switched");
    assert.equal(setBotComputer(m.paths, "shop-bot", true).computer.changedAt, onAt, "On again keeps its time");
    const off = await setComputerEnabled({ paths: m.paths, botId: "shop-bot", enabled: false, host, ensure });
    assert.equal(off.computer.enabled, false);
    assert.ok(Date.parse(off.computer.changedAt) >= Date.parse(onAt), "Off records when it switched (the chat's offSince)");
    assert.equal(readBotMcpJson(m.paths, "shop-bot").doc, null, "the file goes with its last server");
    const after = settingsOf(m);
    assert.ok(!after.allowedMcpServers.some((item) => item.serverName === "computer"));
    // Turned off: the read and act tools stay allowed (a running session's next call reaches its
    // server and answers "off" instead of asking); nothing pinned, the confirm neither allowed nor asked.
    for (const rule of computerAllows) assert.ok(after.permissions.allow.includes(rule), rule);
    assert.ok(!after.permissions.allow.includes(CONFIRM_RULE));
    assert.ok(!after.permissions.ask.includes(CONFIRM_RULE));
    assert.ok(!after.enabledMcpjsonServers.includes("computer"));
    for (const dir of computerSpellings(m)) assert.ok(after.permissions.deny.includes(`Edit(/${dir}/**)`), "the denies stay");
    assert.deepEqual(host.calls, ["listen shop-bot", "unlisten shop-bot"]);
    // A session that started while it was on keeps its server: the Bot's own folder denies only the
    // confirm (no card for an off computer); a deny of the whole server would drop the tools mid-session.
    const folderDeny = (slug) => JSON.parse(fs.readFileSync(path.join(m.paths.projectsDir, slug, ".claude", "settings.json"), "utf8")).permissions?.deny ?? [];
    const computerDenies = (slug) => folderDeny(slug).filter((rule) => rule.startsWith("mcp__computer"));
    assert.deepEqual(computerDenies("shop-bot"), [CONFIRM_RULE], "turned off: the confirm denied in its folder, nothing else");
    assert.deepEqual(computerDenies("plain-bot"), [], "never on: nothing to deny");
    // A folder still carrying phase 1's deny of every computer tool gets the confirm's instead.
    const folderFile = path.join(m.paths.projectsDir, "shop-bot", ".claude", "settings.json");
    const legacy = JSON.parse(fs.readFileSync(folderFile, "utf8"));
    legacy.permissions.deny = legacy.permissions.deny.map((rule) => (rule === CONFIRM_RULE ? "mcp__computer" : rule));
    fs.writeFileSync(folderFile, JSON.stringify(legacy));
    await ensure();
    assert.deepEqual(computerDenies("shop-bot"), [CONFIRM_RULE], "phase 1's deny replaced");
    await setComputerEnabled({ paths: m.paths, botId: "shop-bot", enabled: true, host, ensure });
    assert.deepEqual(computerDenies("shop-bot"), [], "on again: the deny goes");
  });

  it("strips hand-added mcp__computer__ allows, keeps the user's other allows", async () => {
    const m = fakeMachine();
    addBot(m, "shop-bot");
    ensureClaude(m);
    await setComputerEnabled({ paths: m.paths, botId: "shop-bot", enabled: true, ensure: () => ensureClaude(m) });
    const file = path.join(m.paths.claudeBotsDir, "settings.json");
    const settings = settingsOf(m);
    settings.permissions.allow.push(CONFIRM_RULE, "mcp__computer__*", "mcp__computer", "Bash(ls:*)");
    fs.writeFileSync(file, JSON.stringify(settings));
    ensureClaude(m);
    const allow = settingsOf(m).permissions.allow;
    for (const rule of [CONFIRM_RULE, "mcp__computer__*", "mcp__computer"]) assert.ok(!allow.includes(rule), rule);
    assert.ok(allow.includes("Bash(ls:*)"));
    for (const rule of computerAllows) assert.ok(allow.includes(rule), rule);
    // While off, a hand-added confirm or wildcard allow is dropped too; the read and act tools stay ours.
    await setComputerEnabled({ paths: m.paths, botId: "shop-bot", enabled: false, ensure: () => ensureClaude(m) });
    const later = settingsOf(m);
    later.permissions.allow = [...(later.permissions.allow ?? []), CONFIRM_RULE, "mcp__computer__*"];
    fs.writeFileSync(file, JSON.stringify(later));
    ensureClaude(m);
    const offAllow = (settingsOf(m).permissions.allow ?? []).filter((rule) => rule.startsWith("mcp__computer"));
    assert.deepEqual([...offAllow].sort(), [...computerAllows].sort());
  });

  it("does not pin a changed entry (and says so), and refuses a Bot without a state or folder", async () => {
    const m = fakeMachine();
    addBot(m, "shop-bot");
    await setComputerEnabled({ paths: m.paths, botId: "shop-bot", enabled: true, ensure: () => ensureClaude(m) });
    const mcp = path.join(m.paths.projectsDir, "shop-bot", ".mcp.json");
    const doc = JSON.parse(fs.readFileSync(mcp, "utf8"));
    doc.mcpServers.computer.args.push("--extra");
    fs.writeFileSync(mcp, JSON.stringify(doc));
    const info = ensureClaude(m);
    const settings = settingsOf(m);
    assert.ok(!settings.allowedMcpServers.some((item) => item.serverName === "computer"));
    assert.ok(!(settings.permissions.allow ?? []).some((rule) => rule.startsWith("mcp__computer")));
    assert.deepEqual(info.computerRules.mismatched, ["shop-bot"]);
    assert.ok(info.problems.some((problem) => /computer: the \.mcp\.json entry/.test(problem)));
    await assert.rejects(setComputerEnabled({ paths: m.paths, botId: "nobody", enabled: true }), /no stored state/);
  });

  it("a Bot delete removes its computer state through the host", () => {
    const m = fakeMachine();
    addBot(m, "shop-bot");
    const host = fakeHost();
    removeBotFolder(m.paths, "shop-bot", { computerHost: host });
    assert.deepEqual(host.calls, ["remove shop-bot"]);
    assert.doesNotThrow(() => removeBotFolder(m.paths, "gone-bot", { computerHost: { remove: () => Promise.reject(new Error("boom")) } }));
  });
});

describe("codex-bots parity", () => {
  it("adds [mcp_servers.computer] only while a Codex Bot has it on, with confirm on prompt and a read deny", async () => {
    const m = fakeMachine({ deny: "computer,agent-mcp" });
    addBot(m, "claude-shop");
    addBot(m, "codex-shop", { providerInstanceId: "codex-bots" });
    const codex = () => ensureCodexBotsConfig(m.paths, { env: ENV, trial: false });
    const toml = () => fs.readFileSync(path.join(m.paths.codexBotsDir, "config.toml"), "utf8");
    codex();
    assert.doesNotMatch(toml(), /\[mcp_servers\.computer\]/);
    assert.match(toml(), /\[mcp_servers\.agent-mcp\]/, "other injected names stay stubbed");
    const realRoot = path.join(m.realHome, "opne-bots-dev", "computer");
    assert.ok(toml().includes(`"${realRoot}" = "deny"`), "the computer root is read-denied (resolved spelling)");

    await setComputerEnabled({ paths: m.paths, botId: "claude-shop", enabled: true, ensure: codex });
    assert.doesNotMatch(toml(), /\[mcp_servers\.computer\]/, "a Claude Bot's Computer gives Codex nothing");
    await setComputerEnabled({ paths: m.paths, botId: "codex-shop", enabled: true, ensure: codex });
    const text = toml();
    assert.match(text, /\[mcp_servers\.computer\]/);
    assert.ok(!/\[mcp_servers\.computer\][^[]*\/bin\/false/.test(text), "never stubbed out by $OPEN_BOTS_DENY_MCP");
    const managed = managedCodexConfig({ denies: [], zdotdir: "/z", injectedMcpServers: ["computer"], computer: { command: "node", args: [] } });
    assert.deepEqual(managed.mcp_servers.computer, { command: "node", args: [] });
    assert.match(text, new RegExp(`args = \\[\\s*"${COMPUTER_MCP_FILE.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}",\\s*"--bots-root"`));
    assert.match(text, /enabled_tools = \[[^\]]*"preview_confirm"/);
    assert.match(text, /\[mcp_servers\.computer\.tools\.preview_confirm\]\s*approval_mode = "prompt"/);
    assert.match(text, /\[mcp_servers\.computer\.tools\.preview_click\]\s*approval_mode = "approve"/);
    const section = text.slice(text.indexOf("[mcp_servers.computer]"), text.indexOf("[projects."));
    assert.doesNotMatch(section, /preview_evaluate|preview_open|preview_upload/);

    await setComputerEnabled({ paths: m.paths, botId: "codex-shop", enabled: false, ensure: codex });
    assert.doesNotMatch(toml(), /\[mcp_servers\.computer\]/);
  });

  it("the control API's switch writes config.toml too, then restarts the Bot's quiet sessions (CP-01)", async () => {
    const m = fakeMachine();
    addBot(m, "codex-shop", { providerInstanceId: "codex-bots", previousThreadIds: ["thread-0"] });
    ensureCodexBotsConfig(m.paths, { env: ENV, trial: false });
    const toml = () => fs.readFileSync(path.join(m.paths.codexBotsDir, "config.toml"), "utf8");
    assert.doesNotMatch(toml(), /\[mcp_servers\.computer\]/);
    const host = { ...fakeHost(), status: async () => ({ enabled: true }), steps: async () => [] };
    const restarts = [];
    const sessionRestarter = { request: async (bot) => (restarts.push({ bot, listened: host.calls.at(-1) }), { restarted: bot.threadIds, later: [] }) };
    const token = ensureControlToken(m.paths.controlDir);
    const server = await startControlServer({ port: 0, paths: m.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, codexEnsureEveryMs: 0, computerHost: host, sessionRestarter });
    const put = (enabled) =>
      fetch(`http://127.0.0.1:${server.address().port}/v1/bots/codex-shop/computer`, { method: "PUT", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ enabled }) });
    try {
      assert.equal((await put(true)).status, 200);
      assert.match(toml(), /\[mcp_servers\.computer\]/, "a running codex-bots finds the server in config.toml");
      assert.deepEqual(restarts, [{ bot: { projectId: "project-codex-shop", threadIds: ["thread-1", "thread-0"] }, listened: "listen codex-shop" }], "after the host listens");
      assert.equal((await put(false)).status, 200);
      assert.doesNotMatch(toml(), /\[mcp_servers\.computer\]/);
      assert.equal(restarts.length, 2);
      assert.equal(restarts[1].listened, "unlisten codex-shop");
    } finally {
      server.close();
    }
  });

  it("the entry the settings pin is the one enable writes, on the host's own socket path", async () => {
    const m = fakeMachine();
    assert.deepEqual(computerEntry(m.paths, "a-bot").args.slice(1), ["--socket", path.join(computerRoot(m.paths), "a-bot", "host.sock")]);
    const hostPaths = new URL("../src/computer/paths.mjs", import.meta.url);
    if (!fs.existsSync(hostPaths)) return; // the host's module (track A) not here yet
    const host = await import(hostPaths.href);
    assert.equal(host.computerRoot(m.paths), computerRoot(m.paths));
    assert.equal(host.computerPaths(m.paths, "a-bot").sock, computerSocket(m.paths, "a-bot"));
  });
});
