// scripts/qa/calm-shots.ts before it starts anything: its --help names every flag its parser takes
// (and no other), and the environment it gives its private launcher keeps the caller's download cache
// and this host's protections (they only tighten what a Bot may do), from the shell or host.env.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { CALM_SHOTS_OPTIONS, calmShotsEnv, KEPT_PROTECTIONS } from "../lib/calmShots.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const script = path.join(repo, "scripts/qa/calm-shots.ts");

const run = (args) =>
  new Promise((resolve) => {
    execFile(process.execPath, [script, ...args], { cwd: repo, timeout: 60_000 }, (error, stdout, stderr) => resolve({ code: error ? (error.code ?? 1) : 0, stdout, stderr }));
  });

describe("calm-shots --help", () => {
  it("exits 0 and names every flag the parser takes, and none it doesn't", async () => {
    const { code, stdout, stderr } = await run(["--help"]);
    assert.equal(code, 0, stderr);
    const named = new Set(stdout.match(/(?<![\w-])--[a-z][a-z0-9-]*/g) ?? []);
    const taken = Object.keys(CALM_SHOTS_OPTIONS).map((name) => `--${name}`);
    for (const flag of taken) assert.ok(named.has(flag), `--help doesn't name ${flag}`);
    for (const flag of named) assert.ok(taken.includes(flag), `--help names ${flag}, which the parser doesn't take`);
    for (const [name, option] of Object.entries(CALM_SHOTS_OPTIONS)) if (option.short) assert.match(stdout, new RegExp(`-${option.short}, --${name}`), `-${option.short}`);
  });

  it("refuses a flag it doesn't take with exit 2 and the usage", async () => {
    const { code, stdout } = await run(["--no-such-flag"]);
    assert.equal(code, 2);
    assert.match(stdout, /^calm-shots: .*no-such-flag/);
    assert.match(stdout, /Usage: node scripts\/qa\/calm-shots\.ts/);
  });

  it("parses with these options and builds the launcher's environment with calmShotsEnv", () => {
    const source = fs.readFileSync(script, "utf8");
    assert.deepEqual(source.match(/parseArgs\(\{[^)]*\)/g), ["parseArgs({ options: CALM_SHOTS_OPTIONS })"]);
    assert.match(source, /= calmShotsEnv\(process\.env, \{ bin, state, ports \}\);/);
    assert.doesNotMatch(source, /delete env\[/);
  });
});

describe("calmShotsEnv", () => {
  const ports = { t3: "7700", control: "7701", web: "7702" };
  const nothing = () => undefined;
  const protections = { OPEN_BOTS_SECRET_DIRS: ".aws:.secret-tool", OPEN_BOTS_LIVE_T3_DIRS: ".local/state/t3code-nightly", OPEN_BOTS_DENY_MCP: "seeded-one,seeded-two" };
  const caller = {
    PATH: "/caller/bin:/usr/bin",
    HOME: "/caller/home",
    LANG: "C.UTF-8",
    OPEN_BOTS_CACHE_DIR: "/caller/cache",
    OPEN_BOTS_DEV_DIR: "/wrong/state",
    OPEN_BOTS_SERVER_PORT: "1",
    OPEN_BOTS_CONTROL_PORT: "2",
    OPEN_BOTS_WEB_PORT: "3",
    OPEN_BOTS_HOME: "/wrong/home",
    ANTHROPIC_API_KEY: "not-for-a-fake-run",
    CLAUDE_CODE_USE_BEDROCK: "1",
    AWS_PROFILE: "someone",
    CLAUDE_CONFIG_DIR: "/caller/claude",
    CODEX_HOME: "/caller/codex",
  };

  it("keeps the caller's download cache, so a run reuses the server and the compat it fetched", () => {
    assert.equal(calmShotsEnv(caller, { bin: "/scratch/bin", state: "/scratch/dev", ports, host: nothing }).OPEN_BOTS_CACHE_DIR, "/caller/cache");
  });

  it("drops the caller's other OPEN_BOTS_* settings and model routing, and sets this run's state and ports", () => {
    const env = calmShotsEnv(caller, { bin: "/scratch/bin", state: "/scratch/dev", ports, host: nothing });
    assert.deepEqual(Object.keys(env).filter((name) => name.startsWith("OPEN_BOTS_")).toSorted(), ["OPEN_BOTS_CACHE_DIR", "OPEN_BOTS_CONTROL_PORT", "OPEN_BOTS_DEV", "OPEN_BOTS_DEV_DIR", "OPEN_BOTS_DEV_ROOM_ESTIMATED_IN_ROW", "OPEN_BOTS_SERVER_PORT", "OPEN_BOTS_WEB_PORT"]);
    for (const name of ["ANTHROPIC_API_KEY", "CLAUDE_CODE_USE_BEDROCK", "AWS_PROFILE", "CLAUDE_CONFIG_DIR", "CODEX_HOME"]) assert.equal(env[name], undefined, name);
    assert.equal(env.OPEN_BOTS_DEV_DIR, "/scratch/dev");
    assert.deepEqual([env.OPEN_BOTS_SERVER_PORT, env.OPEN_BOTS_CONTROL_PORT, env.OPEN_BOTS_WEB_PORT], ["7700", "7701", "7702"]);
    assert.equal(env.PATH, "/scratch/bin:/caller/bin:/usr/bin");
    assert.equal(env.HOME, "/caller/home");
    assert.equal(env.LANG, "C.UTF-8");
  });

  it("sets no cache of its own when the caller has none (the launcher's default then applies)", () => {
    const { OPEN_BOTS_CACHE_DIR: _, ...without } = caller;
    assert.equal("OPEN_BOTS_CACHE_DIR" in calmShotsEnv(without, { bin: "/scratch/bin", state: "/scratch/dev", ports, host: nothing }), false);
  });

  it("keeps this host's protections from the caller's environment: a QA stack runs in the real $HOME and never drops one", () => {
    assert.deepEqual([...KEPT_PROTECTIONS].toSorted(), Object.keys(protections).toSorted());
    const env = calmShotsEnv({ ...caller, ...protections }, { bin: "/scratch/bin", state: "/scratch/dev", ports, host: (name, base) => base[name] });
    for (const [name, value] of Object.entries(protections)) assert.equal(env[name], value, name);
  });

  it("keeps them from the caller's host.env when the shell lacks them (the run's own state dir has none)", () => {
    const asked = [];
    const env = calmShotsEnv(caller, { bin: "/scratch/bin", state: "/scratch/dev", ports, host: (name, base) => (asked.push([name, base]), protections[name]) });
    for (const [name, value] of Object.entries(protections)) assert.equal(env[name], value, name);
    assert.deepEqual(asked.map(([name]) => name).toSorted(), Object.keys(protections).toSorted());
    for (const [, base] of asked) assert.equal(base, caller, "host.env is the caller's, found from the caller's own settings");
  });

  it("reads host.env by default: the caller's dev root's config/host.env", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "calm-shots-host-env-"));
    try {
      fs.mkdirSync(path.join(root, "config"), { mode: 0o700 });
      const lines = Object.entries(protections).map(([name, value]) => `${name}=${value}`);
      fs.writeFileSync(path.join(root, "config", "host.env"), `${["# this host", ...lines, "OPEN_BOTS_PROVIDER_ENV=NOT_KEPT=1"].join("\n")}\n`, { mode: 0o600 });
      const env = calmShotsEnv({ PATH: "/usr/bin", HOME: "/caller/home", OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: root }, { bin: "/scratch/bin", state: "/scratch/dev", ports });
      for (const [name, value] of Object.entries(protections)) assert.equal(env[name], value, name);
      assert.equal(env.OPEN_BOTS_PROVIDER_ENV, undefined, "model routing and other settings stay out");
      assert.equal(env.OPEN_BOTS_DEV_DIR, "/scratch/dev");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
