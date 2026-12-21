// Two processes writing the Bots' settings.json (control/botsSettings.mjs ensureBotsSettings): the
// launcher, and the CLI while it runs (`openbots executor setup` and `executor off` re-apply the
// settings in their own process: executorCli.mjs `reapply`). Each ensure reads what is on disk (the
// Bot folders, the installed connector grants, the saved ask rules), computes, then writes the file.
// An ensure that read before another process's change and wrote after that process's own ensure put
// back what was true before: a new Bot folder's literal write denies dropped (its persona files
// writable to its shell until the next ensure), a revoked app's rules and pin back, a grant's ask
// rules gone. One lock across processes orders them; a lock it cannot take writes nothing.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { after, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { BOTS_SETTINGS_LOCK, ensureBotsSettings } from "../src/control/botsSettings.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { resolveLayout } from "../src/paths.mjs";

const ENV = { PATH: "/usr/bin:/bin" };
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src");
/** How long the other process holds its ensure between its reads and its write, unless told to go on. */
const HOLD_MS = 1_500;

function stateRoot(name) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `openbots-${name}-`)));
  const home = path.join(root, "home");
  fs.mkdirSync(home, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(home, "opne-bots-dev") } });
  const paths = controlPaths(layout, { home, env: {} });
  return { root, home, layout, paths };
}

const makeBot = (layout, slug) => {
  fs.mkdirSync(path.join(layout.projectsDir, slug), { recursive: true });
  fs.writeFileSync(path.join(layout.projectsDir, slug, "bot.json"), "{}\n");
  return path.join(layout.projectsDir, slug);
};

const denyWrite = (paths) => JSON.parse(fs.readFileSync(path.join(paths.claudeBotsDir, "settings.json"), "utf8")).sandbox?.filesystem?.denyWrite ?? [];

/**
 * Another process's ensure on the same state (what the CLI's `reapply` runs), held between its reads
 * and its write: it writes `ready` once it has read and computed everything (`beforeWrite`), then
 * waits for `go` (at most HOLD_MS) before it writes.
 */
function heldEnsure(home, signals) {
  const code = `
    import * as fs from "node:fs";
    import * as path from "node:path";
    const { ensureBotsSettings } = await import(${JSON.stringify(pathToFileURL(path.join(SRC, "control/botsSettings.mjs")).href)});
    const { controlPaths } = await import(${JSON.stringify(pathToFileURL(path.join(SRC, "control/config.mjs")).href)});
    const { resolveLayout } = await import(${JSON.stringify(pathToFileURL(path.join(SRC, "paths.mjs")).href)});
    const home = ${JSON.stringify(home)};
    const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(home, "opne-bots-dev") } });
    const paths = controlPaths(layout, { home, env: {} });
    const nap = new Int32Array(new SharedArrayBuffer(4));
    const hold = () => {
      fs.writeFileSync(${JSON.stringify(signals.ready)}, String(process.pid));
      const until = Date.now() + ${HOLD_MS};
      while (!fs.existsSync(${JSON.stringify(signals.go)}) && Date.now() < until) Atomics.wait(nap, 0, 0, 20);
    };
    ensureBotsSettings(paths, { env: ${JSON.stringify(ENV)}, beforeWrite: hold });
  `;
  const child = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
  const exited = new Promise((resolve) => child.once("close", (exitCode) => resolve({ exitCode, stderr })));
  return { child, exited };
}

async function until(what, check, deadlineMs = 30_000) {
  const deadline = Date.now() + deadlineMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`${what} never happened in ${deadlineMs} ms`);
    await sleep(10);
  }
}

describe("the Bots' settings with two processes writing them", () => {
  const roots = [];
  after(() => {
    for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
  });

  /** The other process reads and computes, this one changes the Bots and ensures, then the other may write. */
  async function race(name, change) {
    const { root, home, layout, paths } = stateRoot(name);
    roots.push(root);
    makeBot(layout, "chief");
    const before = change.setUp?.(layout) ?? null;
    ensureBotsSettings(paths, { env: ENV });
    const signals = { ready: path.join(root, "ready"), go: path.join(root, "go") };
    const other = heldEnsure(home, signals);
    await until("the other process's ensure reading the state", () => fs.existsSync(signals.ready));
    const result = change.run(layout, before);
    ensureBotsSettings(paths, { env: ENV });
    fs.writeFileSync(signals.go, "");
    const { exitCode, stderr } = await other.exited;
    assert.equal(exitCode, 0, stderr);
    assert.ok(!fs.existsSync(path.join(paths.controlDir, BOTS_SETTINGS_LOCK)), "the lock is released");
    return { layout, paths, result };
  }

  it("an ensure that read before a new Bot was made never drops that Bot's denies another process wrote", async () => {
    const { layout, paths, result: folder } = await race("writers-add", { run: (layout) => makeBot(layout, "newbie") });
    const denied = denyWrite(paths);
    assert.ok(denied.includes(path.join(folder, "CLAUDE.md")), `the new Bot's CLAUDE.md is not write-denied: ${denied.filter((entry) => entry.includes("newbie")).join(", ") || "no entry for it"}`);
    assert.ok(denied.includes(path.join(layout.projectsDir, "chief", "CLAUDE.md")));
  });

  it("an ensure that read before a Bot was deleted never puts its rules back", async () => {
    const { layout, paths } = await race("writers-remove", {
      setUp: (layout) => makeBot(layout, "leaving"),
      run: (_layout, folder) => fs.rmSync(folder, { recursive: true, force: true }),
    });
    const denied = denyWrite(paths);
    assert.deepEqual(denied.filter((entry) => entry.includes(`${path.sep}leaving${path.sep}`)), [], "the deleted Bot's rules came back");
    assert.ok(denied.includes(path.join(layout.projectsDir, "chief", "CLAUDE.md")));
  });

  it("a lock another live process holds is waited for, then nothing is written (the settings on disk stay)", async () => {
    const { root, layout, paths } = stateRoot("writers-held");
    roots.push(root);
    makeBot(layout, "chief");
    ensureBotsSettings(paths, { env: ENV });
    const file = path.join(paths.claudeBotsDir, "settings.json");
    const before = fs.readFileSync(file);
    // A live process (a sleeping child) holds it, as an ensure under way in the CLI would.
    const holder = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60_000)"], { stdio: "ignore" });
    try {
      fs.writeFileSync(path.join(paths.controlDir, BOTS_SETTINGS_LOCK), `${holder.pid} held ${new Date().toISOString()}\n`);
      makeBot(layout, "newbie");
      const started = Date.now();
      assert.throws(() => ensureBotsSettings(paths, { env: ENV, lockTimeoutMs: 300 }), /timed out waiting for .*bots-settings\.lock/);
      assert.ok(Date.now() - started >= 300, "it waited for the holder");
      assert.deepEqual(fs.readFileSync(file), before, "settings.json was not written without the lock");
    } finally {
      holder.kill();
    }
  });

  it("a lock left by a process that died is taken over: the launcher is never stopped by it", async () => {
    const { root, layout, paths } = stateRoot("writers-dead");
    roots.push(root);
    const folder = makeBot(layout, "chief");
    ensureBotsSettings(paths, { env: ENV });
    const gone = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
    await new Promise((resolve) => gone.once("exit", resolve));
    const lock = path.join(paths.controlDir, BOTS_SETTINGS_LOCK);
    fs.writeFileSync(lock, `${gone.pid} left ${new Date(Date.now() - 60_000).toISOString()}\n`);
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(lock, old, old);
    const newbie = makeBot(layout, "newbie");
    ensureBotsSettings(paths, { env: ENV, lockTimeoutMs: 1_000 });
    assert.ok(denyWrite(paths).includes(path.join(newbie, "CLAUDE.md")));
    assert.ok(denyWrite(paths).includes(path.join(folder, "CLAUDE.md")));
    assert.ok(!fs.existsSync(lock));
  });

  it("an ensure inside an ensure in one process is refused at once, never a wait for itself", () => {
    const { root, layout, paths } = stateRoot("writers-nested");
    roots.push(root);
    makeBot(layout, "chief");
    const started = Date.now();
    assert.throws(
      () => ensureBotsSettings(paths, { env: ENV, beforeWrite: () => ensureBotsSettings(paths, { env: ENV }) }),
      /already under way in this process/,
    );
    assert.ok(Date.now() - started < 5_000, "no wait for its own lock");
    // The outer one wrote nothing either, and the next one runs.
    ensureBotsSettings(paths, { env: ENV });
    assert.ok(denyWrite(paths).includes(path.join(layout.projectsDir, "chief", "CLAUDE.md")));
  });
});
