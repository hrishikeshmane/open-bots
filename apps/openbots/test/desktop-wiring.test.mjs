// Apps on this computer, the first slice (docs/design/desktop-apps.md "First slice"): a Bot's grant
// becomes its driver manifest and its `.mcp.json` `desktop` entry; the bots settings pin it, allow
// its tools by name and deny the rest; codex-bots gets one table; and, end to end through the
// fake agent's MCP client and a fake driver, a Bot with the feature on sees its tools, a Bot with
// it off sees none, and a tool no Bot gets is refused before the driver sees it.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { createBotFolder, putBotState, readBotMcpJson } from "../src/control/bots.mjs";
import { DEFAULT_OPTIONS, ensureBotsSettings, managedRules, validateOptions } from "../src/control/botsSettings.mjs";
import { managedCodexConfig } from "../src/control/codexBotsConfig.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { claudeDesktopRules, codexDesktopServer, DESKTOP_MCP_FILE, desktopEntry, desktopRoot, setDesktopGrant } from "../src/desktop/enable.mjs";
import { driverEnv, OFF_TEXT, resolveBot } from "../src/desktop/mcp.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";

import { callBotMcpTool, listBotMcpTools } from "../../../packages/fake-agent/src/bot-mcp.ts";
import { REACHED_FORBIDDEN } from "../../../packages/fake-agent/src/desktop-driver.ts";

const FAKE_DRIVER = fileURLToPath(new URL("../../../packages/fake-agent/src/desktop-driver.ts", import.meta.url));
const T = "2026-12-11T07:30:00Z";
const ENV = { PATH: "/usr/bin:/bin" };
const EDITOR = { platform: "linux", name: "Text Editor", executable: "/usr/bin/gnome-text-editor" };
const GRANT = { apps: [EDITOR], wholeScreen: false, clipboard: false };

function fakeMachine() {
  const root = fs.realpathSync(scratchDir("openbots-desktop-wiring-"));
  const home = path.join(root, "home");
  const state = path.join(home, "opne-bots-dev");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  return { root, paths: controlPaths(layout, { home, env: ENV }) };
}

function addBot(m, slug, providerInstanceId = "claude-bots") {
  createBotFolder(m.paths, slug);
  fs.writeFileSync(path.join(m.paths.projectsDir, slug, "bot.json"), "{}");
  putBotState(m.paths, slug, {
    stateVersion: 1,
    slug,
    environmentId: "env-1",
    projectId: `project-${slug}`,
    workspaceRoot: `/srv/projects/${slug}`,
    homeThreadId: "thread-1",
    previousThreadIds: [],
    placement: { section: null, pinned: false, hidden: false },
    primary: false,
    providerInstanceId,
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
  });
  return path.join(m.paths.projectsDir, slug);
}

/** The installer's record, pointing at the fake driver (the real one needs a screen). */
function installFakeDriver(m) {
  fs.mkdirSync(desktopRoot(m.paths), { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(desktopRoot(m.paths), "driver.json"), JSON.stringify({ command: process.execPath, args: [FAKE_DRIVER, "mcp"], version: "fake" }));
}

const settingsOf = (m) => JSON.parse(fs.readFileSync(path.join(m.paths.claudeBotsDir, "settings.json"), "utf8"));
const ensureClaude = (m) => ensureBotsSettings(m.paths, { env: ENV });
const textOf = (answer) => (answer.ok ? (answer.result?.content ?? []).map((block) => block.text).join("\n") : answer.reason);

describe("apps on this computer: the denies", () => {
  it("deny <state>/desktop to every Bot, always, and nothing of the driver is allowed while no Bot has a grant", () => {
    const m = fakeMachine();
    const rules = managedRules(m.paths, {});
    const dir = desktopRoot(m.paths);
    for (const tool of ["Read", "Edit", "Write"]) assert.ok(rules.deny.includes(`${tool}(/${dir}/**)`), tool);
    assert.ok(rules.sandboxDenyRead.includes(dir));
    assert.ok(rules.sandboxDenyWrite.includes(dir));
    assert.ok(!rules.allowedMcpServers.includes("desktop"));
    assert.ok(!rules.allow.some((rule) => rule.startsWith("mcp__desktop")));
    assert.deepEqual(rules.enabledMcpjsonServers, ["connectors"]);
  });

  it("a user can't opt in a server of their own named desktop", () => {
    assert.throws(() => validateOptions({ userMcpServers: ["desktop"] }, DEFAULT_OPTIONS), /given per Bot/);
  });
});

describe("apps on this computer: a Bot's grant", () => {
  it("writes the bounded manifest and the .mcp.json entry for that Bot only", async () => {
    const m = fakeMachine();
    addBot(m, "writer");
    addBot(m, "other");
    const record = await setDesktopGrant({ paths: m.paths, botId: "writer", grant: GRANT, platform: "linux" });
    assert.deepEqual(record.tools.slice(0, 3), ["list_apps", "list_windows", "get_window_state"]);
    assert.ok(record.never.includes("run_script"));
    const manifest = fs.readFileSync(path.join(desktopRoot(m.paths), "writer", "manifest.yaml"), "utf8");
    assert.match(manifest, /^version: 3$/m);
    assert.match(manifest, /executable: "\/usr\/bin\/gnome-text-editor"/);
    assert.match(manifest, /display: false/);
    assert.doesNotMatch(manifest, /clipboard|files:|browser:/);
    assert.deepEqual(readBotMcpJson(m.paths, "writer").doc.mcpServers.desktop, desktopEntry(m.paths, "writer"));
    assert.equal(readBotMcpJson(m.paths, "other").doc?.mcpServers?.desktop, undefined);
    assert.equal(desktopEntry(m.paths, "writer").args[0], DESKTOP_MCP_FILE);
  });

  it("refuses a grant the manifest writer refuses: a terminal, no apps", async () => {
    const m = fakeMachine();
    addBot(m, "writer");
    await assert.rejects(setDesktopGrant({ paths: m.paths, botId: "writer", grant: { ...GRANT, apps: [{ platform: "linux", name: "Terminal", executable: "/usr/bin/gnome-terminal" }] }, platform: "linux" }), /run anything/);
    await assert.rejects(setDesktopGrant({ paths: m.paths, botId: "writer", grant: { ...GRANT, apps: [] }, platform: "linux" }), /at least one app/);
    assert.equal(readBotMcpJson(m.paths, "writer").doc?.mcpServers?.desktop, undefined);
  });

  it("pins the entry, allows the Bot's tools by name, denies the rest, and strips a hand-added allow", async () => {
    const m = fakeMachine();
    addBot(m, "writer");
    await setDesktopGrant({ paths: m.paths, botId: "writer", grant: GRANT, platform: "linux" });
    const rules = claudeDesktopRules(m.paths);
    assert.deepEqual(rules.bots, ["writer"]);
    const entry = desktopEntry(m.paths, "writer");
    assert.deepEqual(rules.pins, [[entry.command, ...entry.args]]);

    ensureClaude(m);
    const settings = settingsOf(m);
    settings.permissions.allow.push("mcp__desktop__run_script", "mcp__desktop__*");
    fs.writeFileSync(path.join(m.paths.claudeBotsDir, "settings.json"), JSON.stringify(settings));
    ensureClaude(m);
    const after = settingsOf(m);
    assert.ok(after.allowedMcpServers.some((item) => item.serverName === "desktop"));
    assert.ok(after.allowedMcpServers.some((item) => JSON.stringify(item.serverCommand) === JSON.stringify([entry.command, ...entry.args])));
    assert.ok(after.enabledMcpjsonServers.includes("desktop"));
    assert.ok(after.permissions.allow.includes("mcp__desktop__click"));
    assert.ok(after.permissions.allow.includes("mcp__desktop__get_window_state"));
    assert.ok(!after.permissions.allow.includes("mcp__desktop__run_script"));
    assert.ok(!after.permissions.allow.includes("mcp__desktop__*"));
    for (const never of ["run_script", "run_steps", "browser_navigate", "page", "set_config", "install_extension", "kill_app"]) {
      assert.ok(after.permissions.deny.includes(`mcp__desktop__${never}`), never);
    }
  });

  it("turned off: the entry, the grant and the manifest go, and the settings no longer name the server", async () => {
    const m = fakeMachine();
    addBot(m, "writer");
    await setDesktopGrant({ paths: m.paths, botId: "writer", grant: GRANT, platform: "linux" });
    assert.equal(await setDesktopGrant({ paths: m.paths, botId: "writer", grant: null }), null);
    assert.equal(readBotMcpJson(m.paths, "writer").doc?.mcpServers?.desktop, undefined);
    assert.ok(!fs.existsSync(path.join(desktopRoot(m.paths), "writer", "manifest.yaml")));
    ensureClaude(m);
    const settings = settingsOf(m);
    assert.ok(!settings.enabledMcpjsonServers.includes("desktop"));
    assert.ok(!(settings.permissions.allow ?? []).some((rule) => rule.startsWith("mcp__desktop")));
  });

  it("gives codex-bots one table: the Bots' tools enabled and on prompt, the rest disabled", async () => {
    const m = fakeMachine();
    addBot(m, "coder", "codex-bots");
    addBot(m, "writer");
    assert.equal(codexDesktopServer(m.paths), null);
    await setDesktopGrant({ paths: m.paths, botId: "writer", grant: GRANT, platform: "linux" });
    assert.equal(codexDesktopServer(m.paths), null, "a Claude Bot's grant adds nothing to Codex");
    await setDesktopGrant({ paths: m.paths, botId: "coder", grant: { ...GRANT, clipboard: true }, platform: "linux" });
    const table = codexDesktopServer(m.paths);
    assert.deepEqual(table.args.slice(1, 3), ["--bots-root", fs.realpathSync(m.paths.projectsDir)]);
    assert.ok(table.enabled_tools.includes("clipboard_read"));
    assert.ok(table.disabled_tools.includes("run_script"));
    assert.ok(!table.disabled_tools.some((tool) => table.enabled_tools.includes(tool)));
    assert.equal(table.default_tools_approval_mode, "prompt");
    assert.ok(Object.values(table.tools).every((tool) => tool.approval_mode === "prompt"));
    const config = managedCodexConfig({ denies: [], zdotdir: "/z", desktop: table });
    assert.equal(config.mcp_servers.desktop, table);
    assert.ok(resolveBot({ argv: table.args.slice(1), cwd: path.join(m.paths.projectsDir, "coder") }).botId === "coder");
  });
});

describe("apps on this computer: end to end through the fake agent and a fake driver", () => {
  it("a Bot with the feature on sees its tools; one with it off sees none; a denied tool never reaches the driver", async () => {
    const m = fakeMachine();
    const writer = addBot(m, "writer");
    const other = addBot(m, "other");
    installFakeDriver(m);
    // The other Bot has servers of its own, but no grant.
    fs.writeFileSync(path.join(other, ".mcp.json"), JSON.stringify({ mcpServers: { notes: { type: "stdio", command: "/bin/false", args: [] } } }));
    await setDesktopGrant({ paths: m.paths, botId: "writer", grant: GRANT, platform: "linux" });
    // The fake driver serves list_windows, get_window_state, click, run_script and browser_navigate.
    assert.deepEqual(await listBotMcpTools(writer, "desktop"), ["list_windows", "get_window_state", "click"]);
    assert.match(String(await listBotMcpTools(other, "desktop")), /no stdio server "desktop"/);

    assert.equal(textOf(await callBotMcpTool(writer, "desktop", "click", { element_token: "e1", target: { kind: "window", pid: 4242, window_id: 7 } })), "clicked e1");
    const script = await callBotMcpTool(writer, "desktop", "run_script", { script: "1" });
    assert.equal(script.ok && script.result.isError, true);
    assert.match(textOf(script), /isn't available to this Bot/);
    const browse = await callBotMcpTool(writer, "desktop", "browser_navigate", { url: "https://example.com" });
    assert.match(textOf(browse), /isn't available/);
    const launch = await callBotMcpTool(writer, "desktop", "launch_app", { path: EDITOR.executable, additional_arguments: ["--exec", "sh"] });
    assert.match(textOf(launch), /without additional_arguments/);
    for (const answer of [script, browse, launch]) assert.ok(!textOf(answer).includes(REACHED_FORBIDDEN));

    const audit = fs.readFileSync(path.join(desktopRoot(m.paths), "writer", "audit.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(audit.map((row) => `${row.tool} ${row.decision}`), ["click sent", "run_script refused", "browser_navigate refused", "launch_app refused"]);
  });

  it("a server still running after its grant went answers off and lists nothing", async () => {
    const m = fakeMachine();
    const writer = addBot(m, "writer");
    installFakeDriver(m);
    await setDesktopGrant({ paths: m.paths, botId: "writer", grant: GRANT, platform: "linux" });
    // Keep the entry, drop the grant, as a session that started while it was on would see it.
    fs.rmSync(path.join(desktopRoot(m.paths), "writer", "grant.json"));
    assert.deepEqual(await listBotMcpTools(writer, "desktop"), []);
    assert.equal(textOf(await callBotMcpTool(writer, "desktop", "click", {})), OFF_TEXT);
  });

  it("starts the driver bounded, approved, scripts and unrestricted off, telemetry and updates off, with nothing else of the env", () => {
    const env = driverEnv({
      state: "/s",
      botId: "writer",
      platform: "linux",
      session: { DISPLAY: ":0", DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1/bus", CUA_DRIVER_PERMISSION_MODE: "unrestricted", CUA_DRIVER_PERCEPTION_CATALOG: "/x", CUA_DRIVER_RS_MCP_HTTP_PORT: "8080", ANTHROPIC_API_KEY: "k" },
    });
    assert.deepEqual(env, {
      PATH: "/usr/bin:/bin",
      HOME: "/s/desktop/writer/home",
      CUA_HOME: "/s/desktop/writer/home/.cua",
      CUA_DRIVER_PERMISSION_MODE: "bounded",
      CUA_DRIVER_CAPABILITY_MANIFEST_FILE: "/s/desktop/writer/manifest.yaml",
      CUA_DRIVER_CAPABILITY_MANIFEST_APPROVED: "1",
      CUA_DRIVER_DISABLE_UNRESTRICTED: "1",
      CUA_DRIVER_DISABLE_RUN_SCRIPT: "1",
      DO_NOT_TRACK: "1",
      CUA_DRIVER_RS_TELEMETRY_ENABLED: "false",
      CUA_TELEMETRY_ENABLED: "false",
      CUA_DRIVER_RS_UPDATE_CHECK: "false",
      DISPLAY: ":0",
      DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1/bus",
    });
  });
});
