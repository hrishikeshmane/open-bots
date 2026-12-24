// What the desktop app needs from the launcher to work out of the box: free ports when the usual
// ones are taken, a command that follows the app, CLIs found where version managers put them, the
// provider variables the owner's Claude Code settings hold, and no pairing with another install.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { linkRuntime, runtimeNode, shimText, writeShim } from "../src/install.mjs";
import { botsLauncherEnvironment, botsLauncherPlan, CLI_INSTALL_DIRS, cliSearchPath, findOnPath } from "../src/control/sandbox.mjs";
import { isProviderEnvName, MANAGED_BOTS_ENVIRONMENT, ownerProviderEnvironment, withoutStaleProviderEnvironment } from "../src/control/sandboxProviderEnv.mjs";
import { DEFAULT_PORTS, firstStartPorts, otherInstallPorts, resolvePorts, writeRecordedPorts } from "../src/ports.mjs";
import { withManagedEnvironment } from "../src/t3Settings.mjs";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-desktop-ready-"));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));
const BIN = path.resolve(import.meta.dirname, "..", "bin", "openbots.mjs");
/**
 * The executable this Node really is. A version manager may start Node through a wrapper script that
 * finds its binary beside itself (`exec "$(dirname "$0")/node_real"`), which a link or a copy breaks;
 * the kernel's own record of the running image does not (Linux). Elsewhere, execPath.
 */
const NODE_BINARY = (() => {
  try {
    return fs.realpathSync("/proc/self/exe");
  } catch {
    return fs.realpathSync(process.execPath);
  }
})();
/** What such a wrapper gave that binary to start (its own libraries' folder), and nothing else. */
const NODE_BINARY_ENV = NODE_BINARY !== fs.realpathSync(process.execPath) && process.env.LD_LIBRARY_PATH ? { LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH } : {};

describe("a first start on a machine whose usual ports are taken", () => {
  const defaults = () => resolvePorts({ flags: {}, env: {}, recorded: null });

  it("moves each taken default port ten up, skipping browser-blocked ports and other installs' ports", async () => {
    const taken = new Set([4773, 5174, 4779]);
    const chosen = await firstStartPorts(defaults(), { taken: async (port) => taken.has(port), reserved: new Set([4783]) });
    assert.deepEqual(chosen.t3, { port: 4793, source: "free" }, "4783 is another install's, so 4793");
    assert.deepEqual(chosen.web, { port: 5184, source: "free" });
    assert.deepEqual(chosen.control, { port: 4789, source: "free" });
  });

  it("keeps free defaults, and never moves a port a flag or a variable chose", async () => {
    const free = await firstStartPorts(defaults(), { taken: async () => false });
    assert.deepEqual(Object.values(free).map((entry) => entry.port), [DEFAULT_PORTS.t3, DEFAULT_PORTS.web, DEFAULT_PORTS.control]);
    const flagged = resolvePorts({ flags: { port: "4773" }, env: {}, recorded: null });
    const chosen = await firstStartPorts(flagged, { taken: async () => true });
    assert.deepEqual(chosen.t3, { port: 4773, source: "--port" }, "start still says that port is busy");
  });

  it("skips a browser-blocked port on the way up", async () => {
    const resolved = { t3: { port: 6656, source: "default" }, web: { port: 5174, source: "default" }, control: { port: 4779, source: "default" } };
    const chosen = await firstStartPorts(resolved, { taken: async (port) => port === 6656 });
    assert.equal(chosen.t3.port, 6670, "6666 to 6669 are refused by browsers");
  });

  it("reads the ports other installs recorded, never its own", () => {
    const dev = path.join(scratch, "dev");
    const app = path.join(scratch, "app");
    writeRecordedPorts({ runDir: path.join(dev, "run") }, { t3: 4773, web: 5174, control: 4779 });
    writeRecordedPorts({ runDir: path.join(app, "run") }, { t3: 4783, web: 5184, control: 4789 });
    assert.deepEqual([...otherInstallPorts([dev, app, path.join(scratch, "none")], app)].sort(), [4773, 4779, 5174]);
  });
});

describe("pair on an install that never started", () => {
  // With no server installed either, setup never finished: SERVER_MISSING, which the desktop app answers by running setup (REPAIR_WORDS).
  it("says SERVER_MISSING instead of probing whatever listens on the default ports", () => {
    const state = path.join(scratch, "never-started");
    const env = { ...process.env, OPEN_BOTS_HOME: state, OPEN_BOTS_DEV: "", OPEN_BOTS_SERVER_PORT: "", OPEN_BOTS_T3_PORT: "", OPEN_BOTS_WEB_PORT: "", OPEN_BOTS_CONTROL_PORT: "" };
    const result = spawnSync(process.execPath, [BIN, "pair", "--json"], { encoding: "utf8", env });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /isn't set up on this computer yet\n/);
    assert.match(result.stderr, /\[openbots\] Run `openbots setup`[^\n]* \(SERVER_MISSING\)$/m);
    assert.equal(result.stdout, "");
  });
});

describe("the command an install made from the desktop app", () => {
  it("runs the app's binary as Node, through a link the app keeps pointed at itself", () => {
    const layout = { root: path.join(scratch, "state") };
    const runtime = runtimeNode(layout, { electron: true });
    assert.deepEqual(runtime, { nodePath: path.join(layout.root, "app", "node"), electron: true });
    assert.deepEqual(runtimeNode(layout, { electron: false, execPath: "/usr/bin/node" }), { nodePath: "/usr/bin/node", electron: false });
    // The app's binary, as an install has it: a real executable of its own (this Node's, copied).
    const app = path.join(scratch, "app-node");
    fs.copyFileSync(NODE_BINARY, app);
    fs.chmodSync(app, 0o755);
    assert.equal(linkRuntime(layout, app), true);
    assert.equal(linkRuntime(layout, app), false, "already pointed there");
    assert.equal(fs.readlinkSync(runtime.nodePath), app);

    const launcher = path.join(scratch, "echo.mjs");
    fs.writeFileSync(launcher, "process.stdout.write(JSON.stringify({ electron: process.env.ELECTRON_RUN_AS_NODE ?? null, home: process.env.OPEN_BOTS_HOME }));\n");
    const { file } = writeShim(path.join(scratch, "bin"), { ...runtime, launcher, root: layout.root });
    const run = () => JSON.parse(execFileSync(file, [], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", ...NODE_BINARY_ENV }, stdio: ["ignore", "pipe", "pipe"] }));
    assert.deepEqual(run(), { electron: "1", home: layout.root });

    // The app moved: the command breaks until the app's next launch points the link at the new place, then follows it.
    const moved = path.join(scratch, "moved-node");
    fs.renameSync(app, moved);
    assert.throws(run);
    assert.equal(linkRuntime(layout, moved), true);
    assert.deepEqual(run(), { electron: "1", home: layout.root });
  });

  it("sets no Electron variable for a plain Node", () => {
    assert.doesNotMatch(shimText({ nodePath: "/usr/bin/node", launcher: "/l", root: "/r" }), /ELECTRON_RUN_AS_NODE/);
    assert.match(shimText({ nodePath: "/r/app/node", launcher: "/l", root: "/r", electron: true }), /^ELECTRON_RUN_AS_NODE=1\nexport ELECTRON_RUN_AS_NODE$/m);
  });
});

describe("Claude Code and Codex where version managers put them", () => {
  const home = path.join(scratch, "home");
  // The dirs under the scratch home only: /opt/homebrew/bin and /usr/local/bin are this computer's
  // (a Mac with Homebrew's codex found it there first), and a test never reads the host.
  const homeDirs = CLI_INSTALL_DIRS.filter((dir) => !path.isAbsolute(dir));
  const tool = (dir, name) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name), "#!/bin/sh\n", { mode: 0o755 });
  };

  it("finds claude in nvm's newest Node, and in fnm, asdf and mise", () => {
    tool(path.join(home, ".nvm", "versions", "node", "v24.13.0", "bin"), "claude");
    tool(path.join(home, ".nvm", "versions", "node", "v9.1.0", "bin"), "claude");
    assert.equal(findOnPath("claude", cliSearchPath("/usr/bin:/bin", home, homeDirs)), path.join(home, ".nvm", "versions", "node", "v24.13.0", "bin", "claude"));
    for (const dir of [".local/share/fnm/aliases/default/bin", "Library/Application Support/fnm/aliases/default/bin", ".asdf/shims", ".local/share/mise/shims"]) {
      const other = path.join(scratch, `home-${dir.replaceAll("/", "-")}`);
      tool(path.join(other, dir), "codex");
      assert.equal(findOnPath("codex", cliSearchPath("", other, homeDirs)), path.join(other, dir, "codex"), dir);
    }
  });

  it("looks after PATH, and at nothing when the version folder is missing", () => {
    tool(path.join(scratch, "onpath"), "claude");
    assert.equal(findOnPath("claude", cliSearchPath(path.join(scratch, "onpath"), home, homeDirs)), path.join(scratch, "onpath", "claude"));
    assert.equal(findOnPath("claude", cliSearchPath("", path.join(scratch, "empty-home"), homeDirs)), null);
  });
});

describe("the Bots reach Claude the way the owner's Claude Code does", () => {
  const ownerHome = (name, env) => {
    const home = path.join(scratch, name);
    fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
    fs.writeFileSync(path.join(home, ".claude", "settings.json"), JSON.stringify({ env }));
    return home;
  };

  it("reads only provider names from the owner's settings, its credentials marked sensitive, every time it is asked", () => {
    const home = ownerHome("claude-home", { CLAUDE_CODE_USE_BEDROCK: "1", AWS_REGION: "us-west-2", AWS_BEARER_TOKEN_BEDROCK: "tok-1", CLAUDE_CODE_ENABLE_TELEMETRY: "1", PATH: "/evil", AWS_CONFIG_FILE: "/x", AWS_PROFILE: "" });
    assert.deepEqual(ownerProviderEnvironment({ env: {}, home, platform: "darwin" }), [
      { name: "CLAUDE_CODE_USE_BEDROCK", value: "1", sensitive: false },
      { name: "AWS_REGION", value: "us-west-2", sensitive: false },
      { name: "AWS_BEARER_TOKEN_BEDROCK", value: "tok-1", sensitive: true },
    ]);
    fs.writeFileSync(path.join(home, ".claude", "settings.json"), JSON.stringify({ env: { CLAUDE_CODE_USE_BEDROCK: "1", AWS_BEARER_TOKEN_BEDROCK: "tok-2" } }));
    assert.equal(ownerProviderEnvironment({ env: {}, home, platform: "darwin" }).find((entry) => entry.name === "AWS_BEARER_TOKEN_BEDROCK").value, "tok-2", "a rotated token, read live");
    const own = path.join(scratch, "own-claude");
    fs.mkdirSync(own);
    fs.writeFileSync(path.join(own, "settings.json"), JSON.stringify({ env: { ANTHROPIC_API_KEY: "k", ANTHROPIC_FOUNDRY_RESOURCE: "r", CLAUDE_CODE_USE_FOUNDRY: "1" } }));
    assert.deepEqual(ownerProviderEnvironment({ env: { CLAUDE_CONFIG_DIR: own }, home, platform: "darwin" }).map((entry) => [entry.name, entry.sensitive]), [["ANTHROPIC_API_KEY", true], ["ANTHROPIC_FOUNDRY_RESOURCE", false], ["CLAUDE_CODE_USE_FOUNDRY", false]]);
    assert.deepEqual(ownerProviderEnvironment({ env: {}, home: path.join(scratch, "nobody") }), []);
    const gateway = path.join(scratch, "gateway-claude");
    fs.mkdirSync(gateway);
    fs.writeFileSync(path.join(gateway, "settings.json"), JSON.stringify({ env: { ANTHROPIC_BASE_URL: "https://me:pw@gateway.example/v1", ANTHROPIC_CUSTOM_HEADERS: "X-Key: k", ANTHROPIC_MODEL: "m" } }));
    assert.deepEqual(
      ownerProviderEnvironment({ env: { CLAUDE_CONFIG_DIR: gateway }, home, platform: "darwin" }).map((entry) => [entry.name, entry.sensitive]),
      [["ANTHROPIC_CUSTOM_HEADERS", true], ["ANTHROPIC_MODEL", false]],
      "custom headers are a credential; an address with a password in it is never carried",
    );
    assert.deepEqual(ownerProviderEnvironment({ env: { CLAUDE_CONFIG_DIR: gateway }, home, platform: "linux" }), []);
    assert.deepEqual(ownerProviderEnvironment({ env: { CLAUDE_CONFIG_DIR: own }, home, platform: "linux" }), [], "off macOS, settings with a credential give nothing: a switch without its key would break the Bots");
    // A file that is there but can't be read (mid-write) is not "nothing set": null, and the instance is left alone.
    fs.writeFileSync(path.join(own, "settings.json"), "");
    assert.equal(ownerProviderEnvironment({ env: { CLAUDE_CONFIG_DIR: own }, home, platform: "darwin" }), null);
    assert.deepEqual(botsLauncherPlan({ env: { PATH: "/usr/bin", CLAUDE_CONFIG_DIR: own }, home, serverHome: home, platform: "darwin", installDirs: [] }).owner, null);
  });

  it("puts them on the bots instance at a start, over the shell's, and takes away one the settings dropped", () => {
    const home = ownerHome("claude-home-2", { AWS_REGION: "us-east-1", AWS_BEARER_TOKEN_BEDROCK: "tok" });
    const managed = botsLauncherEnvironment({ env: { PATH: "/usr/bin" }, home, serverHome: home, platform: "darwin", installDirs: [] });
    assert.deepEqual(managed.filter((entry) => isProviderEnvName(entry.name)).map((entry) => entry.name), ["AWS_REGION", "AWS_BEARER_TOKEN_BEDROCK"]);
    assert.ok(managed.some((entry) => entry.name === "CLAUDE_CODE_SUBPROCESS_ENV_SCRUB" && entry.value === "1"), "macOS: Bot shells start without credentials");
    const current = [{ name: "ANTHROPIC_API_KEY", value: "old" }, { name: "MY_OWN", value: "kept" }, { name: "AWS_REGION", value: "us-west-1" }];
    // ANTHROPIC_API_KEY came from the owner's settings at an earlier start (`written`) and is gone from them now; ANTHROPIC_BASE_URL the owner set on the instance themselves.
    const mine = [...current, { name: "ANTHROPIC_BASE_URL", value: "https://gateway.example" }];
    const next = withManagedEnvironment(mine, managed, MANAGED_BOTS_ENVIRONMENT, {}, { providerNames: new Set(["ANTHROPIC_API_KEY"]) });
    assert.deepEqual(next.filter((entry) => entry.name !== "PATH" && entry.name !== "CLAUDE_SECURESTORAGE_CONFIG_DIR"), [
      { name: "MY_OWN", value: "kept" },
      { name: "ANTHROPIC_BASE_URL", value: "https://gateway.example" },
      { name: "CLAUDE_CODE_SUBPROCESS_ENV_SCRUB", value: "1" },
      { name: "AWS_REGION", value: "us-east-1" },
      { name: "AWS_BEARER_TOKEN_BEDROCK", value: "tok", sensitive: true },
    ]);
    // The owner's settings unreadable at this start: nothing of theirs is added or taken.
    assert.deepEqual(withManagedEnvironment(mine, managed, MANAGED_BOTS_ENVIRONMENT, {}, { providerNames: null }).filter((entry) => isProviderEnvName(entry.name)).map((entry) => entry.name), ["ANTHROPIC_API_KEY", "AWS_REGION", "ANTHROPIC_BASE_URL"]);
    assert.deepEqual(withoutStaleProviderEnvironment(mine, [{ name: "AWS_REGION", value: "x" }], new Set(["ANTHROPIC_API_KEY", "AWS_REGION"])).map((entry) => entry.name), ["MY_OWN", "AWS_REGION", "ANTHROPIC_BASE_URL"]);
    assert.equal(botsLauncherEnvironment({ env: { PATH: "/usr/bin" }, home, serverHome: home, platform: "linux", installDirs: [] }).some((entry) => entry.name === "CLAUDE_CODE_SUBPROCESS_ENV_SCRUB"), false, "Linux: not measured yet");
    assert.deepEqual(botsLauncherEnvironment({ env: { PATH: "/usr/bin" }, home, serverHome: home, platform: "linux", installDirs: [] }).filter((entry) => isProviderEnvName(entry.name)).map((entry) => entry.name), [], "Linux: no scrub, so nothing from settings that carry a credential");
  });
});

describe("the provider look keeps the owner's provider variables current", () => {
  it("rewrites the bots instance for a rotated or dropped one, never for a token T3 keeps in its own store", async () => {
    const { importKit } = await import("../src/kit.mjs");
    const { pickupUpserts, secretDigest } = await import("../src/control/providerPickup.mjs");
    const kits = { bots: await importKit("t3-adapter/botsInstance"), codex: await importKit("t3-adapter/codexBots") };
    const managed = (token) => ({ claude: [{ name: "PATH", value: "/usr/bin" }, { name: "AWS_BEARER_TOKEN_BEDROCK", value: token, sensitive: true }], codex: [] });
    // As T3 stores it: the sensitive value moved to its secret store, empty in settings.json.
    const config = { homePath: "/c", launchArgs: kits.bots.botsLaunchArgs("/c") };
    const instances = (extra = []) => ({ "claude-bots": { enabled: true, config, environment: [{ name: "PATH", value: "/usr/bin" }, { name: "AWS_BEARER_TOKEN_BEDROCK", value: "", sensitive: true }, ...extra] } });
    const look = (token, sent, extra, written) => pickupUpserts({ instances: instances(extra), found: { claude: true, codex: false }, managed: managed(token), homes: { claude: "/c", codex: "/x" }, enabled: { claude: true, codex: true }, kits, sent, ...(written ? { written } : {}) });
    const sent = new Map([["AWS_BEARER_TOKEN_BEDROCK", secretDigest("tok-1")]]);
    assert.deepEqual(look("tok-1", sent), [], "the token this launcher wrote: nothing to do");
    const rotated = look("tok-2", sent);
    assert.equal(rotated.length, 1);
    assert.deepEqual(rotated[0].instance.environment.find((entry) => entry.name === "AWS_BEARER_TOKEN_BEDROCK"), { name: "AWS_BEARER_TOKEN_BEDROCK", value: "tok-2", sensitive: true });
    const dropped = look("tok-1", sent, [{ name: "ANTHROPIC_API_KEY", value: "old" }], new Set(["ANTHROPIC_API_KEY", "AWS_BEARER_TOKEN_BEDROCK"]));
    assert.equal(dropped.length, 1, "a key the settings no longer set, that this launcher wrote from them");
    assert.equal(dropped[0].instance.environment.some((entry) => entry.name === "ANTHROPIC_API_KEY"), false);
    assert.deepEqual(look("tok-1", sent, [{ name: "ANTHROPIC_BASE_URL", value: "https://gateway.example" }], new Set(["AWS_BEARER_TOKEN_BEDROCK"])), [], "a provider variable the owner set on the instance themselves stays");
  });
});

describe("what Claude starts for the Bots runs on Node, never the desktop app's window", () => {
  it("hands out a node that sets ELECTRON_RUN_AS_NODE itself, for MCP servers, hooks and the Bots' PATH", async () => {
    const { nodeCommand } = await import("../src/env.mjs");
    const { writeNodeShim } = await import("../src/install.mjs");
    const { expectedEntry } = await import("../src/control/grants.mjs");
    const { defaultNodeBin } = await import("../src/control/sandbox.mjs");
    const layout = { root: path.join(scratch, "node-shim-state") };
    // The app's binary is this Node here; on a Mac it is OpenBots.app/Contents/MacOS/OpenBots.
    const shim = writeNodeShim(layout, process.execPath);
    assert.equal(shim, path.join(layout.root, "node", "bin", "node"), "outside <root>/app, which Bots can't read");
    assert.equal(writeNodeShim(layout, process.execPath), shim, "the same file again");
    const script = path.join(scratch, "who.mjs");
    fs.writeFileSync(script, "process.stdout.write(JSON.stringify({ electron: process.env.ELECTRON_RUN_AS_NODE ?? null, args: process.argv.slice(2) }));\n");
    // Claude and T3 drop ELECTRON_RUN_AS_NODE from what they start: the shim needs nothing from them.
    assert.deepEqual(JSON.parse(execFileSync(shim, [script, "serve"], { encoding: "utf8", env: { PATH: "/usr/bin:/bin" } })), { electron: "1", args: ["serve"] });
    assert.equal(nodeCommand({ OPEN_BOTS_NODE: shim }), shim);
    assert.equal(nodeCommand({}), process.execPath, "plain Node: itself");
    assert.equal(defaultNodeBin({ OPEN_BOTS_NODE: shim }), path.dirname(shim), "the Bots' `node` is the shim");
    const saved = process.env.OPEN_BOTS_NODE;
    process.env.OPEN_BOTS_NODE = shim;
    try {
      const paths = { connectorsDir: path.join(scratch, "connectors"), claudeBotsDir: path.join(scratch, "claude-bots") };
      const entry = expectedEntry(paths, { mode: "fake", fixture: "f.json" }, { botId: "b1", folder: "/f", apps: [{ slug: "gmail", classes: ["read"] }], snapshot: "s" });
      assert.equal(entry.command, shim, "the connectors MCP server");
    } finally {
      if (saved === undefined) delete process.env.OPEN_BOTS_NODE;
      else process.env.OPEN_BOTS_NODE = saved;
    }
  });
});
