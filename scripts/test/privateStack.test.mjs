// A private QA stack's share of the dev root (scripts/lib/privateStack.mjs): its host.env and the
// offline suite's Codex stamp, from the dev root whatever `$OPEN_BOTS_DEV_DIR` names (the scratch).
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { codexVerifyStatus, writeCodexVerifyStamp } from "../../apps/openbots/src/control/codexVerify.mjs";
import { devRootHostEnv, HOST_DENY_SETTINGS, hostFreeEnv, sandboxToolsSource, seedSandboxTools, seedScratchCodexStamp } from "../lib/privateStack.mjs";

const roots = [];
after(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});
function host() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-private-stack-")));
  roots.push(home);
  const devControl = path.join(home, "opne-bots-dev", "control");
  fs.mkdirSync(devControl, { recursive: true });
  fs.mkdirSync(path.join(home, "opne-bots-dev", "config"), { mode: 0o700 });
  const scratch = path.join(home, "opne-bots-dev", "scratch", "codex-real-x");
  fs.mkdirSync(scratch, { recursive: true });
  const bin = path.join(home, "tools", "codex");
  fs.mkdirSync(path.dirname(bin));
  fs.writeFileSync(bin, "native codex stand-in\n", { mode: 0o755 });
  const find = () => ({ bin, version: "0.163.0", wrapper: null });
  return { home, devControl, scratch, bin, find, env: { PATH: "/usr/bin:/bin", OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch } };
}

describe("privateStack", () => {
  it("reads the dev root's host.env, not the scratch state's", () => {
    const { home, scratch, env } = host();
    fs.writeFileSync(path.join(home, "opne-bots-dev", "config", "host.env"), "OPEN_BOTS_CODEX_NATIVE=/opt/codex\n", { mode: 0o600 });
    fs.mkdirSync(path.join(scratch, "config"), { mode: 0o700 });
    fs.writeFileSync(path.join(scratch, "config", "host.env"), "OPEN_BOTS_CODEX_NATIVE=/scratch/codex\n", { mode: 0o600 });
    assert.equal(devRootHostEnv(env, { home }).OPEN_BOTS_CODEX_NATIVE, "/opt/codex");
  });

  it("seeds the scratch state with the dev root's stamp for this Codex; the scratch launcher's check then reads verified", () => {
    const { home, devControl, scratch, bin, find, env } = host();
    const codex = { path: bin, realpath: bin, wrapper: false };
    assert.match(seedScratchCodexStamp(scratch, env, { home, find }).reason, /no stamp/);
    writeCodexVerifyStamp(devControl, { binary: bin, codexVersion: "0.163.0", checks: 58 });
    assert.deepEqual(seedScratchCodexStamp(scratch, env, { home, find }), { seeded: true, reason: null, binary: bin });
    assert.equal(codexVerifyStatus(path.join(scratch, "control"), codex).state, "verified");
  });

  it("seeds nothing when the stamp is another Codex's, or no Codex is found", () => {
    const { home, devControl, scratch, bin, find, env } = host();
    const older = path.join(home, "tools", "codex-0.162");
    fs.writeFileSync(older, "an older codex\n", { mode: 0o755 });
    writeCodexVerifyStamp(devControl, { binary: older, codexVersion: "0.162.1", checks: 58 });
    assert.match(seedScratchCodexStamp(scratch, env, { home, find }).reason, /names .*codex-0\.162/);
    assert.equal(seedScratchCodexStamp(scratch, env, { home, find: () => null }).reason, "no native Codex found");
    assert.equal(fs.existsSync(path.join(scratch, "control", "codex-verified.json")), false);
    assert.equal(codexVerifyStatus(path.join(scratch, "control"), { path: bin, realpath: bin, wrapper: false }).state, "unverified");
  });
});

describe("a scratch stack's sandbox tools (a host without a system bwrap)", () => {
  const tools = (dir) => {
    fs.mkdirSync(path.join(dir, "bin"), { recursive: true });
    fs.writeFileSync(path.join(dir, "sandbox-tools.json"), "{}\n");
    fs.writeFileSync(path.join(dir, "bin", "bwrap"), "#!/bin/sh\n", { mode: 0o555 });
  };
  it("come from the caller's state dir (an e2e-all lane), else the dev root, else none", () => {
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-tools-")));
    roots.push(home);
    const lane = path.join(home, "lane");
    assert.equal(sandboxToolsSource({}, { home }), null);
    tools(path.join(home, "opne-bots-dev", "tools"));
    assert.equal(sandboxToolsSource({ OPEN_BOTS_DEV_DIR: lane }, { home }), path.join(home, "opne-bots-dev", "tools"));
    tools(path.join(lane, "tools"));
    assert.equal(sandboxToolsSource({ OPEN_BOTS_DEV_DIR: lane }, { home }), path.join(lane, "tools"));
  });
  it("are copied writable into the scratch state (its cleanup can remove them)", () => {
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-tools-")));
    roots.push(home);
    tools(path.join(home, "opne-bots-dev", "tools"));
    const scratch = path.join(home, "scratch");
    fs.mkdirSync(scratch);
    assert.equal(seedSandboxTools(scratch, {}, { home }), path.join(home, "opne-bots-dev", "tools"));
    const copied = path.join(scratch, "tools", "bin", "bwrap");
    assert.ok(fs.existsSync(path.join(scratch, "tools", "sandbox-tools.json")));
    assert.ok((fs.statSync(copied).mode & 0o200) !== 0);
    fs.rmSync(scratch, { recursive: true });
    assert.equal(seedSandboxTools(path.join(home, "none"), {}, { home: path.join(home, "nobody") }), null);
  });
});

describe("hostFreeEnv: a scratch launcher's environment from a hostile caller", () => {
  it("carries none of the caller's OPEN_BOTS_* settings, NODE_OPTIONS or NODE_PATH, only its deny lists", () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-host-free-")));
    roots.push(root);
    const scratch = path.join(root, "scratch");
    // A unit shell (env.sh) plus a test switch and a preload: each would change what the launcher does.
    const caller = {
      PATH: "/caller/bin:/usr/bin",
      HOME: "/caller/home",
      LANG: "C.UTF-8",
      OPEN_BOTS_DEV_DIR: "/wrong/state",
      OPEN_BOTS_SERVER_PORT: "1",
      OPEN_BOTS_CONTROL_PORT: "2",
      OPEN_BOTS_WEB_PORT: "3",
      OPEN_BOTS_TEST_DEFAULT_PORTS: "1",
      OPEN_BOTS_HOME: "/wrong/home",
      OPEN_BOTS_CODEX_NATIVE: "/wrong/codex",
      OPEN_BOTS_CACHE_DIR: "/caller/cache",
      OPEN_BOTS_SECRET_DIRS: "secrets",
      OPEN_BOTS_LIVE_T3_DIRS: "other-t3",
      OPEN_BOTS_DENY_MCP: "slipped-in",
      NODE_OPTIONS: "--import=/caller/preload.mjs",
      NODE_PATH: "/other/install/node_modules",
      CLAUDE_CONFIG_DIR: "/caller/claude",
      CODEX_HOME: "/caller/codex",
    };
    const { env, home, bin } = hostFreeEnv(scratch, caller, { claude: true });
    const openBots = Object.keys(env).filter((name) => name.startsWith("OPEN_BOTS_")).toSorted();
    assert.deepEqual(openBots, [...HOST_DENY_SETTINGS, "OPEN_BOTS_CACHE_DIR", "OPEN_BOTS_CLAUDE_SETTINGS"].toSorted());
    for (const name of HOST_DENY_SETTINGS) assert.equal(env[name], caller[name], name);
    assert.equal(env.OPEN_BOTS_CACHE_DIR, "/caller/cache");
    for (const name of ["NODE_OPTIONS", "NODE_PATH", "CLAUDE_CONFIG_DIR", "CODEX_HOME"]) assert.equal(env[name], undefined, name);
    assert.equal(env.HOME, home);
    assert.equal(env.PATH.split(path.delimiter)[0], bin);
    assert.ok(!env.PATH.includes("/caller/bin"));
    assert.equal(env.LANG, "C.UTF-8");
  });
});
