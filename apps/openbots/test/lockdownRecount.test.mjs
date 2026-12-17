// A lock-down left on by Bot folders removed by hand (outside the app) is looked at again while it
// holds: the same bots settings ensure runs once the folders it counts changed. It changes when the
// ensure runs, never what it writes or what lifts the lock-down: the bytes after a lift equal the
// bytes a restart's ensure writes on the same disk, a host still over the limit stays locked, and
// nothing is written while nothing changed.
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { ensureBotsSettings } from "../src/control/botsSettings.mjs";
import { readState, STATE_FILE } from "../src/control/botsSettingsState.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { createLockdownRecount, RECOUNT_GAP_FACTOR, recountDue } from "../src/control/lockdownRecount.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { resolveLayout } from "../src/paths.mjs";

const ENV = { PATH: "/usr/bin:/bin" };
const roots = [];
after(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

/** A host like a person's ($HOME a symlink), `bots` Bot folders and a group chat with two seats, at `root`. */
function machine(root, bots) {
  fs.rmSync(root, { recursive: true, force: true });
  const realHome = path.join(root, "real", "home");
  fs.mkdirSync(realHome, { recursive: true });
  const linkHome = path.join(root, "link-home");
  fs.symlinkSync(realHome, linkHome);
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(linkHome, "opne-bots-dev") } });
  const paths = controlPaths(layout, { home: linkHome, env: {} });
  const slugs = Array.from({ length: bots }, (_, index) => `bot-${String(index).padStart(3, "0")}`);
  for (const slug of slugs) {
    fs.mkdirSync(path.join(layout.projectsDir, slug), { recursive: true });
    fs.writeFileSync(path.join(layout.projectsDir, slug, "bot.json"), "{}\n");
  }
  for (const slug of slugs.slice(0, 2)) fs.mkdirSync(path.join(paths.roomsDir, "weekly-plan", slug), { recursive: true });
  return { root, layout, paths, slugs };
}
const newRoot = () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-recount-")));
  roots.push(root);
  return root;
};
const removeByHand = (host, slugs) => {
  for (const slug of slugs) fs.rmSync(path.join(host.layout.projectsDir, slug), { recursive: true, force: true });
};
const sizeOf = (host) => readState(host.paths.controlDir).settingsSize;

/** Every file the ensure manages, hashed (the state's clock times left out): two ensures that wrote the same bytes hash the same. */
function digest(host) {
  const list = [path.join(host.paths.claudeBotsDir, "settings.json"), path.join(host.paths.controlDir, STATE_FILE)];
  for (const slug of host.slugs) list.push(path.join(host.layout.projectsDir, slug, ".claude", "settings.json"));
  for (const seat of fs.readdirSync(path.join(host.paths.roomsDir, "weekly-plan"))) list.push(path.join(host.paths.roomsDir, "weekly-plan", seat, ".claude", "settings.json"));
  const shell = path.join(host.paths.controlDir, "bot-shell");
  if (fs.existsSync(shell)) for (const name of fs.readdirSync(shell).sort()) list.push(path.join(shell, name));
  const hash = crypto.createHash("sha256");
  for (const file of list) {
    let text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "(missing)";
    if (file.endsWith(STATE_FILE)) text = text.replace(/"(at|ensuredAt|checkedAt|probedAt|since)": "[^"]*"/g, '"$1": "-"');
    hash.update(`${path.relative(host.root, file)}\0${text}\0`);
  }
  return hash.digest("hex");
}
/** Each managed file's bytes and modification time, to show nothing was written. */
const stamps = (host) =>
  [path.join(host.paths.claudeBotsDir, "settings.json"), path.join(host.paths.controlDir, STATE_FILE)].map((file) => `${fs.statSync(file).mtimeMs} ${fs.readFileSync(file, "utf8")}`);

/** The full settings' size for `bots` folders, on a host of the same path length (the limit that locks the one with more). */
function fullBytes(bots) {
  const host = machine(newRoot(), bots);
  ensureBotsSettings(host.paths, { env: ENV });
  return sizeOf(host).bytes;
}

describe("a lock-down looks again at Bot folders removed by hand", () => {
  const atTwelve = fullBytes(12);
  const atEleven = fullBytes(11);

  it("does nothing while the Bots are not locked down", async () => {
    const host = machine(newRoot(), 12);
    ensureBotsSettings(host.paths, { env: ENV });
    removeByHand(host, host.slugs.slice(0, 3));
    assert.equal(recountDue(host.paths), null);
    const ensured = [];
    const recount = createLockdownRecount({ paths: host.paths, ensure: async () => void ensured.push(1), setTimer: () => null });
    assert.equal(await recount.tick(), "unchanged");
    assert.deepEqual(ensured, []);
  });

  it("locked down with the same folders: no ensure, and nothing written", async () => {
    const host = machine(newRoot(), 12);
    ensureBotsSettings(host.paths, { env: ENV, maxSettingsBytes: atTwelve - 1 });
    assert.equal(sizeOf(host).locked, true);
    const before = stamps(host);
    const ensured = [];
    const recount = createLockdownRecount({ paths: host.paths, ensure: async () => void ensured.push(1), setTimer: () => null });
    for (let look = 0; look < 3; look += 1) assert.equal(await recount.tick(), "unchanged");
    assert.deepEqual(ensured, []);
    assert.deepEqual(stamps(host), before);
  });

  it("looking writes nothing itself: only the ensure it calls does", async () => {
    const host = machine(newRoot(), 12);
    ensureBotsSettings(host.paths, { env: ENV, maxSettingsBytes: atTwelve - 1 });
    removeByHand(host, host.slugs.slice(0, 3));
    const before = digest(host);
    const ensured = [];
    const recount = createLockdownRecount({ paths: host.paths, ensure: async () => void ensured.push(1), setTimer: () => null });
    assert.equal(await recount.tick(), "ensured");
    assert.equal(ensured.length, 1);
    assert.equal(digest(host), before);
    assert.equal(sizeOf(host).locked, true);
  });

  it("folders removed by hand: lifts it, with the bytes a restart's ensure writes on the same disk", async () => {
    const root = newRoot();
    const limit = atTwelve - 1;
    // The disk as the person left it: locked at 12, then three folders removed by hand.
    const left = path.join(newRoot(), "left");
    {
      const host = machine(root, 12);
      ensureBotsSettings(host.paths, { env: ENV, maxSettingsBytes: limit });
      assert.equal(sizeOf(host).locked, true);
      removeByHand(host, host.slugs.slice(0, 3));
      fs.cpSync(root, left, { recursive: true, verbatimSymlinks: true });
    }
    const host = { ...machine(root, 12), root };
    fs.rmSync(root, { recursive: true, force: true });
    fs.cpSync(left, root, { recursive: true, verbatimSymlinks: true });
    assert.deepEqual(recountDue(host.paths), { recorded: 14, now: 11 });
    const recount = createLockdownRecount({ paths: host.paths, ensure: async () => ensureBotsSettings(host.paths, { env: ENV, maxSettingsBytes: limit }), setTimer: () => null });
    assert.equal(await recount.tick(), "ensured");
    assert.equal(sizeOf(host).locked, false);
    const lifted = digest(host);
    // The same disk, ensured as a restart does (the launcher's start: no T3 verdict yet).
    fs.rmSync(root, { recursive: true, force: true });
    fs.cpSync(left, root, { recursive: true, verbatimSymlinks: true });
    ensureBotsSettings(host.paths, { env: ENV, maxSettingsBytes: limit, t3Probe: null });
    assert.equal(sizeOf(host).locked, false);
    assert.equal(lifted, digest(host));
    // And once lifted, nothing more to do.
    assert.equal(await recount.tick(), "unchanged");
  });

  it("a host still over the limit after a removal stays locked, and is not ensured again until the folders change again", async () => {
    const host = machine(newRoot(), 12);
    // Over even with one folder fewer.
    const limit = atEleven - 1;
    ensureBotsSettings(host.paths, { env: ENV, maxSettingsBytes: limit });
    removeByHand(host, host.slugs.slice(0, 1));
    let ensured = 0;
    const recount = createLockdownRecount({
      paths: host.paths,
      ensure: async () => {
        ensured += 1;
        ensureBotsSettings(host.paths, { env: ENV, maxSettingsBytes: limit });
      },
      setTimer: () => null,
    });
    assert.equal(await recount.tick(), "ensured");
    assert.equal(sizeOf(host).locked, true);
    // The lock-down is what is on disk, not the full settings.
    assert.ok(sizeOf(host).written < sizeOf(host).bytes);
    assert.equal(await recount.tick(), "unchanged");
    assert.equal(ensured, 1);
    removeByHand(host, host.slugs.slice(1, 3));
    assert.equal(await recount.tick(), "ensured");
    assert.equal(sizeOf(host).locked, false);
    assert.equal(ensured, 2);
  });

  it("looks on its own timer, and after an ensure waits at least five times as long as it took", async () => {
    const waits = [];
    let clock = 0;
    let due = null;
    const recount = createLockdownRecount({
      paths: {},
      everyMs: 1_000,
      due: () => due,
      ensure: async () => void (clock += 2_000),
      now: () => clock,
      setTimer: (_fn, ms) => (waits.push(ms), { unref() {} }),
      clearTimer: () => {},
    });
    recount.start();
    assert.deepEqual(waits, [1_000]);
    await recount.tick();
    assert.deepEqual(waits, [1_000, 1_000]);
    due = { recorded: 2, now: 1 };
    await recount.tick();
    assert.equal(RECOUNT_GAP_FACTOR, 5);
    assert.deepEqual(waits, [1_000, 1_000, 10_000]);
    recount.stop();
  });

  it("an ensure that fails is reported, never thrown, and the looks go on", async () => {
    const errors = [];
    const waits = [];
    let clock = 0;
    const recount = createLockdownRecount({
      paths: {},
      everyMs: 1_000,
      due: () => ({ recorded: 2, now: 1 }),
      ensure: async () => {
        clock += 3_000;
        throw new Error("disk");
      },
      now: () => clock,
      onError: (error) => errors.push(error.message),
      setTimer: (_fn, ms) => (waits.push(ms), null),
    });
    assert.equal(await recount.tick(), "failed");
    assert.deepEqual(errors, ["disk"]);
    // A failed ensure held the thread too: the same gap after it.
    assert.deepEqual(waits, [15_000]);
  });
});

describe("the launcher's control API runs the looks", () => {
  it("lifts a lock-down left by folders removed by hand while it runs, through its own ensure", async () => {
    const host = machine(newRoot(), 4);
    ensureControlToken(host.paths.controlDir);
    // An install with the Bots provider: its settings dir is there, so the start ensures.
    fs.mkdirSync(host.paths.claudeBotsDir, { recursive: true, mode: 0o700 });
    // The launcher's start ensures (not locked here); then the record says what a lock-down at more
    // folders left (the folders since removed by hand), as an ensure writes it.
    const server = await startControlServer({ port: 0, paths: host.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, t3StartupMs: 0, lockdownRecountEveryMs: 50 });
    try {
      // Both of the start's ensures (the second one judges T3's address: unanswered here).
      await waitFor(() => sizeOf(host)?.folders === 6 && readState(host.paths.controlDir).t3Probe !== null, "the start's ensures");
      const state = readState(host.paths.controlDir);
      fs.writeFileSync(path.join(host.paths.controlDir, STATE_FILE), `${JSON.stringify({ ...state, settingsSize: { ...state.settingsSize, locked: true, folders: 9 } }, null, 2)}\n`, { mode: 0o600 });
      await waitFor(() => sizeOf(host).locked === false && sizeOf(host).folders === 6, "the lift");
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("never looks with lockdownRecountEveryMs 0", async () => {
    const host = machine(newRoot(), 4);
    ensureControlToken(host.paths.controlDir);
    // An install with the Bots provider: its settings dir is there, so the start ensures.
    fs.mkdirSync(host.paths.claudeBotsDir, { recursive: true, mode: 0o700 });
    const server = await startControlServer({ port: 0, paths: host.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, t3StartupMs: 0, lockdownRecountEveryMs: 0 });
    try {
      // Both of the start's ensures (the second one judges T3's address: unanswered here).
      await waitFor(() => sizeOf(host)?.folders === 6 && readState(host.paths.controlDir).t3Probe !== null, "the start's ensures");
      const state = readState(host.paths.controlDir);
      fs.writeFileSync(path.join(host.paths.controlDir, STATE_FILE), `${JSON.stringify({ ...state, settingsSize: { ...state.settingsSize, locked: true, folders: 9 } }, null, 2)}\n`, { mode: 0o600 });
      await new Promise((resolve) => setTimeout(resolve, 300));
      assert.equal(sizeOf(host).locked, true);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

async function waitFor(check, what, ms = 20_000) {
  const until = Date.now() + ms;
  for (;;) {
    let ok = false;
    try {
      ok = check();
    } catch {
      ok = false;
    }
    if (ok) return;
    if (Date.now() > until) assert.fail(`${what} never came within ${ms} ms`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
