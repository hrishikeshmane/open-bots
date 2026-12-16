// Claude Code and Codex installed, updated or moved while OpenBots runs: the Bots instances follow
// with no setup again (control/providerPickup.mjs), and never onto the owner's own homes.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { cliSignature, createProviderPickup, PICKUP_EVERY_MS, pickupUpserts } from "../src/control/providerPickup.mjs";
import { importKit } from "../src/kit.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { recordTools } from "../src/toolsCli.mjs";
import { scratchDir } from "./scratch.mjs";

const executable = (file, body = "#!/bin/sh\nexit 0\n") => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body, { mode: 0o755 });
};
const kits = { bots: await importKit("t3-adapter/botsInstance"), codex: await importKit("t3-adapter/codexBots") };

describe("provider pickup", () => {
  const root = fs.realpathSync(scratchDir("openbots-pickup-"));
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, "user");
  fs.mkdirSync(home, { recursive: true });
  const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: path.join(root, "state"), OPEN_BOTS_DEDICATED_HOME: "0" } });
  const paths = controlPaths(layout, { home, env: {} });
  const settingsFile = paths.t3SettingsFile;
  const writeSettings = (providerInstances) => {
    fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
    fs.writeFileSync(settingsFile, JSON.stringify({ providerInstances }));
  };
  const installed = path.join(home, ".local", "bin");
  const env = { PATH: "/usr/bin:/bin" };

  /** A pickup whose ensures and T3 writes are recorded; `fail` makes the next sync throw. */
  const harness = () => {
    const calls = [];
    let fail = false;
    const pickup = createProviderPickup({
      paths,
      env,
      installDirs: [".local/bin"],
      everyMs: 0,
      ensureBots: () => void calls.push("ensureBots"),
      ensureCodex: () => void calls.push("ensureCodex"),
      sync: async (plan) => {
        calls.push({ sync: plan });
        if (fail) {
          fail = false;
          throw new Error("server restarting");
        }
      },
    });
    return { pickup, calls, failNext: () => (fail = true), syncs: () => calls.filter((call) => typeof call === "object").map((call) => call.sync) };
  };

  it("registers Bots (Codex) by itself once Codex is installed, after its config is ensured, on its own CODEX_HOME", async () => {
    writeSettings({});
    const { pickup, calls, syncs } = harness();
    assert.deepEqual(await pickup.tick(), { upserts: [], refresh: [] });
    assert.deepEqual(calls, [], "nothing installed: nothing written");
    executable(path.join(installed, "codex"));
    const { upserts } = await pickup.tick();
    assert.deepEqual(calls.slice(0, 2), ["ensureCodex", { sync: syncs()[0] }], "the hardened config.toml is written before T3 gets the instance");
    assert.equal(upserts.length, 1);
    const [codex] = upserts;
    assert.equal(codex.instanceId, "codex-bots");
    assert.equal(codex.instance.driver, "codex");
    assert.equal(codex.instance.enabled, true);
    assert.equal(codex.instance.config.homePath, paths.codexBotsDir);
    assert.notEqual(codex.instance.config.homePath, path.join(home, ".codex"));
    assert.equal(codex.instance.config.launchArgs, kits.codex.CODEX_LAUNCH_ARGS);
    const pathEntry = codex.instance.environment.find((entry) => entry.name === "PATH").value.split(":");
    assert.ok(pathEntry.includes(installed), "the dir Codex was installed in is on its PATH");
    assert.deepEqual(syncs()[0].refresh, ["codex-bots"]);
  });

  it("writes nothing while T3 already holds the managed entry, and probes again when the CLI is updated in place", async () => {
    const { pickup, syncs } = harness();
    const first = await pickup.tick();
    writeSettings({ "codex-bots": first.upserts[0].instance });
    assert.deepEqual(await pickup.tick(), { upserts: [], refresh: [] });
    executable(path.join(installed, "codex"), "#!/bin/sh\necho 0.170.0\n");
    assert.deepEqual(await pickup.tick(), { upserts: [], refresh: ["codex-bots"] }, "an update in the same dir needs no new entry, only a probe");
    assert.equal(syncs().at(-1).upserts.length, 0);
  });

  it("moves claude-bots' PATH to a Claude Code installed later, keeps it off when the owner turned it off, and keeps the owner's own variables", async () => {
    fs.rmSync(path.join(installed, "codex"));
    writeSettings({ "claude-bots": { driver: "claudeAgent", enabled: false, environment: [{ name: "PATH", value: "/usr/bin" }, { name: "MY_OWN", value: "1" }], config: { homePath: paths.claudeBotsDir } } });
    const { pickup, calls } = harness();
    executable(path.join(installed, "claude"));
    const { upserts } = await pickup.tick();
    assert.equal(calls[0], "ensureBots", "the Bots' settings (their write denies on the new dir) come first");
    const bots = upserts.find((upsert) => upsert.instanceId === "claude-bots");
    assert.equal(bots.created, false);
    assert.equal(bots.instance.enabled, false);
    assert.equal(bots.instance.config.homePath, paths.claudeBotsDir);
    assert.deepEqual(bots.instance.environment.find((entry) => entry.name === "MY_OWN"), { name: "MY_OWN", value: "1" });
    assert.ok(bots.instance.environment.find((entry) => entry.name === "PATH").value.split(":").includes(installed));
    // The owner's own Claude Code login, never a login of the Bots' own.
    assert.deepEqual(bots.instance.environment.find((entry) => entry.name === "CLAUDE_SECURESTORAGE_CONFIG_DIR"), {
      name: "CLAUDE_SECURESTORAGE_CONFIG_DIR",
      value: process.platform === "darwin" ? "" : path.join(home, ".claude"),
    });
  });

  it("puts sandbox tools recorded while OpenBots runs first on the Bots' PATH by itself, with no restart", async () => {
    fs.rmSync(path.join(installed, "codex"), { force: true });
    executable(path.join(installed, "claude"));
    writeSettings({});
    const { pickup } = harness();
    const before = (await pickup.tick()).upserts.find((upsert) => upsert.instanceId === "claude-bots");
    writeSettings({ "claude-bots": before.instance });
    const toolsBin = path.join(paths.toolsDir, "bin");
    assert.ok(!before.instance.environment.find((entry) => entry.name === "PATH").value.split(":").includes(toolsBin));
    assert.deepEqual(await pickup.tick(), { upserts: [], refresh: [] }, "nothing changed: nothing written");
    // `openbots tools install` (or `tools record`) while the launcher runs.
    const built = path.join(root, "built-tools");
    executable(path.join(built, "bwrap"));
    executable(path.join(built, "socat"));
    recordTools(paths.toolsDir, { bwrap: path.join(built, "bwrap"), socat: path.join(built, "socat") });
    const { upserts, refresh } = await pickup.tick();
    const bots = upserts.find((upsert) => upsert.instanceId === "claude-bots");
    assert.ok(bots, "the next look updates claude-bots");
    assert.equal(bots.instance.environment.find((entry) => entry.name === "PATH").value.split(":")[0], toolsBin, "the recorded tools come first");
    assert.ok(refresh.includes("claude-bots"));
    assert.equal(PICKUP_EVERY_MS, 30_000, "`tools install` says a running OpenBots takes them up within 30 seconds (toolsCli.mjs)");
    for (const dir of [toolsBin, paths.toolsDir]) fs.chmodSync(dir, 0o755);
    fs.rmSync(paths.toolsDir, { recursive: true, force: true });
  });

  it("tries again after a failed sync, and a dev launcher registers the Bots instances off", async () => {
    writeSettings({});
    const { pickup, failNext, syncs } = harness();
    failNext();
    assert.equal(await pickup.tick(), null);
    const again = await pickup.tick();
    assert.ok(again.upserts.some((upsert) => upsert.instanceId === "claude-bots" && upsert.created));
    assert.equal(syncs().length, 2);
    const off = pickupUpserts({
      instances: {},
      found: { claude: true, codex: true },
      managed: { claude: [], codex: [] },
      homes: { claude: paths.claudeBotsDir, codex: paths.codexBotsDir },
      enabled: { claude: false, codex: false },
      kits,
    });
    assert.deepEqual(off.map((upsert) => [upsert.instanceId, upsert.instance.enabled]), [["claude-bots", false], ["codex-bots", false]]);
  });

  it("leaves T3 alone while its settings can't be read", async () => {
    fs.writeFileSync(settingsFile, "{ half-written");
    const { pickup, calls } = harness();
    assert.equal(await pickup.tick(), null);
    assert.deepEqual(calls, []);
  });

  it("read-denies the owner's login file the Bots sign in with, wherever the owner's CLAUDE_CONFIG_DIR is", () => {
    const custom = controlPaths(layout, { home, env: { CLAUDE_CONFIG_DIR: path.join(root, "owner-claude") } });
    assert.ok(custom.credentialFiles.includes(path.join(root, "owner-claude", ".credentials.json")));
    assert.ok(custom.credentialFiles.includes(path.join(home, ".claude", ".credentials.json")));
    assert.ok(custom.credentialFiles.includes(path.join(paths.claudeBotsDir, ".credentials.json")));
  });

  it("finds a CLI on PATH before the installers' dirs, and says nothing for one that isn't there", () => {
    const onPath = path.join(root, "path-bin");
    executable(path.join(onPath, "claude"));
    assert.match(cliSignature("claude", { pathValue: onPath, home, installDirs: [".local/bin"] }), new RegExp(`^${path.join(onPath, "claude")}\0`));
    assert.equal(cliSignature("nothing-like-it", { pathValue: onPath, home, installDirs: [".local/bin"] }), null);
  });
});

describe("provider sync (the supervisor's)", () => {
  const root = fs.realpathSync(scratchDir("openbots-pickup-sync-"));
  after(() => fs.rmSync(root, { recursive: true, force: true }));

  it("runs the server's CLI for its session off the launcher's thread: mint, then revoke, each awaited", async () => {
    // Each run of the server's CLI held the launcher's thread about 0.9 s (spawnSync).
    // The stand-in waits for a mark this process writes from a timer: a run that holds the thread
    // never sees it, gives up after 5 s and fails, so the sync rejects.
    const t3Home = path.join(root, "t3home");
    fs.mkdirSync(t3Home, { recursive: true });
    const mark = path.join(root, "mark");
    const calls = path.join(root, "calls");
    const command = path.join(root, "t3");
    executable(
      command,
      `#!/bin/sh
echo "$1 $2 $3" >> '${calls}'
i=0
while [ ! -f '${mark}' ]; do i=$((i+1)); [ $i -gt 500 ] && { echo "no mark: the launcher's thread was held" >&2; exit 1; }; sleep 0.01; done
rm -f '${mark}'
[ "$3" = issue ] && echo '{"token":"tok","sessionId":"sess-1","expiresAt":"2099-01-01T00:00:00.000Z"}'
exit 0
`,
    );
    const { createProviderSync } = await import("../src/control/providerPickup.mjs");
    const sync = createProviderSync({ url: "http://127.0.0.1:1", t3: { command, env: { PATH: process.env.PATH }, t3Home }, guard: { check: () => ({ ok: true }) } });
    const timer = setInterval(() => {
      if (!fs.existsSync(mark)) fs.writeFileSync(mark, "");
    }, 20);
    try {
      await sync({ upserts: [], refresh: [] });
    } finally {
      clearInterval(timer);
    }
    assert.deepEqual(fs.readFileSync(calls, "utf8").trim().split("\n"), ["auth session issue", "auth session revoke"]);
  });

  it("refuses before any run of the CLI when this install's server does not hold the port", async () => {
    const { createProviderSync } = await import("../src/control/providerPickup.mjs");
    const sync = createProviderSync({ url: "http://127.0.0.1:1", t3: { command: path.join(root, "absent"), env: {}, t3Home: root }, guard: { check: () => ({ ok: false, reason: "another server" }) } });
    await assert.rejects(sync({ upserts: [], refresh: [] }), /not now: another server/);
  });

  it("a failed mint is the same error as before (the CLI's last words)", async () => {
    const command = path.join(root, "t3-fails");
    executable(command, "#!/bin/sh\necho 'Error: the database is locked' >&2\nexit 3\n");
    const { createProviderSync } = await import("../src/control/providerPickup.mjs");
    const sync = createProviderSync({ url: "http://127.0.0.1:1", t3: { command, env: { PATH: process.env.PATH }, t3Home: root }, guard: { check: () => ({ ok: true }) } });
    await assert.rejects(sync({ upserts: [], refresh: [] }), /the server's `auth session issue` failed: Error: the database is locked/);
  });
});
