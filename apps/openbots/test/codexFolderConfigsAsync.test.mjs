// The launcher's Codex ensure writes every Bot folder's .codex/config.toml (codexBotsConfig.mjs
// ensureFolderConfigsAsync): one fsync'ed file per Bot on each Bot added or removed. The same files
// as the synchronous ensure, every one on disk before the scan reads them, and none of those waits
// for the disk on the launcher's thread.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { ensureCodexBotsConfig, ensureCodexBotsConfigAsync, ensureFolderConfigs, ensureFolderConfigsAsync } from "../src/control/codexBotsConfig.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";

const root = fs.realpathSync(scratchDir("openbots-codex-folders-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

const cjsFs = createRequire(import.meta.url)("node:fs");
/** How many fsyncSync calls `run` makes (the waits for the disk on the thread). */
async function fsyncsOnThread(run) {
  const original = cjsFs.fsyncSync;
  let calls = 0;
  cjsFs.fsyncSync = function counted(...args) {
    calls += 1;
    return original.apply(this, args);
  };
  syncBuiltinESMExports();
  try {
    await run();
  } finally {
    cjsFs.fsyncSync = original;
    syncBuiltinESMExports();
  }
  return calls;
}

let machines = 0;
function machine(bots) {
  const base = path.join(root, `m${(machines += 1)}`);
  const home = path.join(base, "home");
  const state = path.join(home, "dev");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  const paths = controlPaths(layout, { home, env: { PATH: "/usr/bin:/bin" } });
  fs.mkdirSync(paths.claudeBotsDir, { recursive: true });
  const folders = [];
  for (let i = 0; i < bots; i += 1) {
    const folder = path.join(layout.projectsDir, `bot-${String(i).padStart(2, "0")}`);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "bot.json"), "{}");
    folders.push(folder);
  }
  return { base, paths, layout, folders, env: { PATH: "/usr/bin:/bin" } };
}
const configs = (folders) => folders.map((folder) => [path.basename(folder), fs.readFileSync(path.join(folder, ".codex", "config.toml"), "utf8"), fs.statSync(path.join(folder, ".codex", "config.toml")).mode & 0o777]);

describe("every Bot folder's Codex config, written off the launcher's thread", () => {
  it("writes the same files as the synchronous ensure, with the same problems in the same order", async () => {
    const a = machine(20);
    const b = machine(20);
    // One folder holding someone else's .codex: left alone by both, the same way.
    fs.mkdirSync(path.join(a.folders[3], ".codex"));
    fs.writeFileSync(path.join(a.folders[3], ".codex", "config.toml"), "model = \"x\"\n");
    fs.mkdirSync(path.join(b.folders[3], ".codex"));
    fs.writeFileSync(path.join(b.folders[3], ".codex", "config.toml"), "model = \"x\"\n");
    const syncProblems = ensureFolderConfigs(a.folders);
    const asyncProblems = await ensureFolderConfigsAsync(b.folders);
    const strip = (text, m) => String(text).replaceAll(m.base, "<host>");
    assert.deepEqual(asyncProblems.map((p) => strip(p, b)), syncProblems.map((p) => strip(p, a)));
    assert.deepEqual(configs(b.folders).map(([n, t, m]) => [n, strip(t, b), m]), configs(a.folders).map(([n, t, m]) => [n, strip(t, a), m]));
  });

  it("reads each Bots folder once a pass, and each folder's config names its own folder's other entries", async () => {
    const m = machine(6);
    // Folders under a second dir too (as a test can give them): their configs name their own siblings.
    const other = path.join(m.base, "other");
    const others = ["x1", "x2"].map((name) => path.join(other, name));
    for (const folder of others) fs.mkdirSync(folder, { recursive: true });
    const original = cjsFs.readdirSync;
    const listed = [];
    cjsFs.readdirSync = function counted(dir, ...rest) {
      listed.push(String(dir));
      return original.call(this, dir, ...rest);
    };
    syncBuiltinESMExports();
    try {
      for (const write of [ensureFolderConfigs, ensureFolderConfigsAsync]) {
        for (const folder of [...m.folders, ...others]) fs.rmSync(path.join(folder, ".codex"), { recursive: true, force: true });
        listed.length = 0;
        await write([...m.folders, ...others]);
        // The two Bots folders, once each; the rest are each folder's own .codex (the managed check).
        assert.equal(listed.filter((dir) => dir === m.layout.projectsDir || dir === other).length, 2, `${write.name}: ${listed.join(", ")}`);
        assert.match(fs.readFileSync(path.join(others[0], ".codex", "config.toml"), "utf8"), /x2" = "deny"/);
        assert.doesNotMatch(fs.readFileSync(path.join(others[0], ".codex", "config.toml"), "utf8"), /bot-0/);
        assert.match(fs.readFileSync(path.join(m.folders[0], ".codex", "config.toml"), "utf8"), /bot-05" = "deny"/);
        assert.doesNotMatch(fs.readFileSync(path.join(m.folders[0], ".codex", "config.toml"), "utf8"), /x2" = "deny"/, "no entry for the other Bots folder's x2 (a temp path may hold the letters x2 itself)");
      }
    } finally {
      cjsFs.readdirSync = original;
      syncBuiltinESMExports();
    }
  });

  it("names a folder whose write fails, in its place among the others, as the synchronous one does", async () => {
    const problemsOf = async (write) => {
      const m = machine(4);
      ensureFolderConfigs(m.folders);
      // A fifth Bot: every config changes; two folders' .codex can't take a new file.
      const added = path.join(m.layout.projectsDir, "zz-new");
      fs.mkdirSync(added);
      for (const index of [1, 3]) fs.chmodSync(path.join(m.folders[index], ".codex"), 0o500);
      try {
        return (await write([...m.folders, added])).map((problem) => problem.replaceAll(m.base, "<host>"));
      } finally {
        for (const index of [1, 3]) fs.chmodSync(path.join(m.folders[index], ".codex"), 0o700);
      }
    };
    const viaAsync = await problemsOf((folders) => ensureFolderConfigsAsync(folders));
    const viaSync = await problemsOf((folders) => ensureFolderConfigs(folders));
    assert.equal(viaAsync.length, 2, viaAsync.join("\n"));
    assert.match(viaAsync[0], /bot-01\/\.codex\/config\.toml/);
    assert.match(viaAsync[1], /bot-03\/\.codex\/config\.toml/);
    assert.deepEqual(viaAsync.map((p) => p.replace(/m\d+/g, "m")), viaSync.map((p) => p.replace(/m\d+/g, "m")));
  });

  it("an ensure after a Bot is added waits for none of the folders' disks on the thread", async () => {
    const counts = [];
    for (const bots of [4, 24]) {
      const m = machine(bots);
      await ensureCodexBotsConfigAsync(m.paths, { env: m.env, trial: false });
      // One more Bot: every folder's config names it, so every folder's file is written again.
      const added = path.join(m.layout.projectsDir, "zz-new");
      fs.mkdirSync(added);
      fs.writeFileSync(path.join(added, "bot.json"), "{}");
      const before = configs(m.folders).map(([, text]) => text);
      counts.push(await fsyncsOnThread(() => ensureCodexBotsConfigAsync(m.paths, { env: m.env, trial: false })));
      const after = configs(m.folders).map(([, text]) => text);
      assert.ok(after.every((text, index) => text !== before[index] && text.includes("zz-new")), "every folder's config was written again, naming the new Bot");
      assert.ok(fs.existsSync(path.join(added, ".codex", "config.toml")));
      // The same ensure the synchronous way writes the same bytes (nothing left to change).
      ensureCodexBotsConfig(m.paths, { env: m.env, trial: false });
      assert.deepEqual(configs(m.folders).map(([, text]) => text), after);
    }
    // The ensure's own few files (CODEX_HOME's config and state) still fsync on the thread; the
    // folders' configs do not: the count does not grow with the Bots.
    assert.equal(counts[1], counts[0], `fsyncs on the thread at 4 and 24 Bots: ${counts.join(", ")}`);
  });
});

describe("the Codex's version, read by the launcher's ensure off its thread", () => {
  it("runs `codex --version` without spawnSync, records what it printed, and reuses it within 30 s", async () => {
    const m = machine(2);
    const bin = path.join(m.base, "bin");
    fs.mkdirSync(bin, { recursive: true });
    const log = path.join(m.base, "version-runs");
    // A native-looking Codex whose --version takes a while (a cold disk, a busy host).
    fs.writeFileSync(path.join(bin, "codex"), `#!/bin/sh\n[ "$1" = "--version" ] && { echo run >> '${log}'; sleep 0.3; echo "codex-cli 0.144.3"; exit 0; }\nexit 0\n`, { mode: 0o755 });
    const env = { PATH: `${bin}:/usr/bin:/bin` };
    const childProcess = createRequire(import.meta.url)("node:child_process");
    const original = childProcess.spawnSync;
    const syncRuns = [];
    childProcess.spawnSync = function counted(file, args, ...rest) {
      syncRuns.push([file, ...(args ?? [])].join(" "));
      return original.call(this, file, args, ...rest);
    };
    syncBuiltinESMExports();
    try {
      await ensureCodexBotsConfigAsync(m.paths, { env, trial: false });
      await ensureCodexBotsConfigAsync(m.paths, { env, trial: false });
    } finally {
      childProcess.spawnSync = original;
      syncBuiltinESMExports();
    }
    assert.deepEqual(syncRuns.filter((run) => run.includes("--version")), [], "no --version on the thread");
    assert.equal(fs.readFileSync(log, "utf8").trim().split("\n").length, 1, "once: the second ensure within 30 s reuses it");
    const state = JSON.parse(fs.readFileSync(path.join(m.paths.controlDir, "codex-bots-config.state.json"), "utf8"));
    assert.equal(state.codexVersion?.version, "0.144.3");
  });
});
