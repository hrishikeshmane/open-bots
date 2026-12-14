// A file another process (or the next start) reads is replaced whole, never rewritten in place:
// a full disk or a crash mid-write leaves the old file as it was. And a file that was cut anyway
// (an older version wrote it in place, a power cut) is moved aside as `<name>.cut-<time>`, kept,
// and the start goes on on its defaults where those are safe, saying so once.
//
// The cut is forced two ways: a file holding the first half of a real file's bytes, and a write
// that puts half of its bytes down and then fails the way a full disk does (fs.writeFileSync
// patched; syncBuiltinESMExports makes the launcher's `import * as fs` see it).
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import * as path from "node:path";
import { describe, it } from "node:test";

import { writeT3Settings } from "../src/cli/lifecycle.mjs";
import { appendAudit } from "../src/computer/audit.mjs";
import { writeBox, writeManagedPrefs } from "../src/computer/box.mjs";
import { DESTINATION_SALT_FILE, destinationSalt } from "../src/control/bots.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { readOwnerProviderNames, writeOwnerProviderNames } from "../src/control/sandbox.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { setAsideCut, writeWhole } from "../src/pidFile.mjs";
import { markRestartIntent, RESTART_INTENT } from "../src/restartIntent.mjs";
import { STATUS_WORDS } from "../src/statusWords.mjs";
import { scratchDir } from "./scratch.mjs";

const realFs = fs.default ?? (await import("node:fs")).default;

/** Runs `fn` while every fs.writeFileSync puts down the first half of its bytes and then fails with ENOSPC. */
function withFullDisk(fn) {
  const original = realFs.writeFileSync;
  let cuts = 0;
  realFs.writeFileSync = (target, data, options) => {
    const bytes = Buffer.isBuffer(data) ? data : Buffer.from(String(data));
    original(target, bytes.subarray(0, Math.floor(bytes.length / 2)), options);
    cuts += 1;
    throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC", errno: -28, syscall: "write" });
  };
  syncBuiltinESMExports();
  try {
    return fn();
  } catch (error) {
    if (error?.code !== "ENOSPC") throw error;
    return null;
  } finally {
    realFs.writeFileSync = original;
    syncBuiltinESMExports();
    assert.ok(cuts > 0, "the write went through fs.writeFileSync");
  }
}

/** Writes the first half of `text`'s bytes to `file` (what a write cut mid-way leaves). */
function cutTo(file, text) {
  const bytes = Buffer.from(text);
  fs.writeFileSync(file, bytes.subarray(0, Math.floor(bytes.length / 2)));
  return bytes.subarray(0, Math.floor(bytes.length / 2));
}

const asides = (file) => fs.readdirSync(path.dirname(file)).filter((name) => name.startsWith(`${path.basename(file)}.cut-`));
const leftovers = (dir) => fs.readdirSync(dir).filter((name) => name.endsWith(".tmp"));

describe("writeWhole", () => {
  it("leaves the old file whole when the disk fills mid-write, and no temp file behind", () => {
    const dir = scratchDir("openbots-cut-");
    const file = path.join(dir, "state.json");
    fs.writeFileSync(file, '{"old":true}\n');
    withFullDisk(() => writeWhole(file, `${JSON.stringify({ new: true, pad: "x".repeat(4000) })}\n`));
    assert.equal(fs.readFileSync(file, "utf8"), '{"old":true}\n');
    assert.deepEqual(leftovers(dir), []);
  });

  it("setAsideCut keeps the bytes beside the file under <name>.cut-<time>, never over an earlier one", () => {
    const dir = scratchDir("openbots-cut-");
    const file = path.join(dir, "settings.json");
    const now = new Date("2026-12-14T10:05:03.123Z");
    fs.writeFileSync(file, '{"cut');
    const first = setAsideCut(file, { now });
    assert.equal(first, path.join(dir, "settings.json.cut-2026-12-14T10-05-03-123Z"));
    assert.equal(fs.readFileSync(first, "utf8"), '{"cut');
    assert.equal(fs.existsSync(file), false);
    fs.writeFileSync(file, '{"again');
    const second = setAsideCut(file, { now });
    assert.notEqual(second, first);
    assert.equal(fs.readFileSync(first, "utf8"), '{"cut');
    assert.equal(fs.readFileSync(second, "utf8"), '{"again');
  });
});

/** A launcher-shaped `cli` for writeT3Settings on a scratch state folder. */
function scratchCli({ dev }) {
  const root = scratchDir("openbots-cut-");
  const home = path.join(root, "home");
  fs.mkdirSync(home, { recursive: true });
  const env = dev ? { OPEN_BOTS_DEV_DIR: path.join(root, "state") } : { OPEN_BOTS_HOME: path.join(root, "state") };
  const layout = resolveLayout({ dev, env, home });
  const died = [];
  const cli = {
    layout,
    settingsFile: path.join(layout.t3Home, "userdata", "settings.json"),
    values: {},
    say: () => {},
    cliWords: (text) => text,
    die: (message, word) => {
      died.push({ message, word });
      throw Object.assign(new Error(message), { died: true });
    },
  };
  fs.mkdirSync(controlPaths(layout).controlDir, { recursive: true });
  return { cli, died };
}

/** stderr while `fn` runs. */
function stderrOf(fn) {
  const original = process.stderr.write;
  let text = "";
  process.stderr.write = (chunk) => {
    text += String(chunk);
    return true;
  };
  try {
    fn();
  } finally {
    process.stderr.write = original;
  }
  return text;
}

const write = (cli, now) => writeT3Settings(cli, { keepAwake: () => null, ...(now ? { now } : {}) });

/** The settings a start writes, plus the Bots' instance and the default model Set up adds (what a real install's file holds). */
function realSettings(cli) {
  write(cli);
  const settings = JSON.parse(fs.readFileSync(cli.settingsFile, "utf8"));
  settings.providerInstances["claude-bots"] = { driver: "claudeAgent", displayName: "Claude Bots", enabled: true, environment: [], config: { idleCompaction: "default" } };
  settings.defaultModelSelection = { instanceId: "claude-bots", model: "claude-sonnet-5-5" };
  return `${JSON.stringify(settings, null, 2)}\n`;
}

for (const dev of [false, true]) {
  describe(`the server's settings.json cut mid-write (${dev ? "dev" : "an install"})`, () => {
    it("is kept aside, the start goes on on safe defaults, and it says so once with the word", () => {
      const { cli, died } = scratchCli({ dev });
      const cutBytes = cutTo(cli.settingsFile, realSettings(cli));
      const now = new Date("2026-12-14T10:05:03.123Z");
      const said = stderrOf(() => write(cli, now));
      assert.deepEqual(died, []);
      const aside = `${cli.settingsFile}.cut-2026-12-14T10-05-03-123Z`;
      assert.deepEqual(fs.readFileSync(aside), cutBytes, "the cut file is kept byte for byte");
      // What the start wrote: everything OpenBots keeps, and no Bots provider until Set up adds it again.
      const next = JSON.parse(fs.readFileSync(cli.settingsFile, "utf8"));
      assert.equal(next.providerInstances.codex.enabled, false);
      assert.equal(next.providerInstances.claudeAgent.enabled, false);
      assert.equal(next.providerInstances["claude-bots"], undefined);
      assert.equal(next.linkedEnvironmentsEnabled, false);
      assert.equal(next.guestSharingEnabled, false);
      assert.equal(next.continueThreadsAfterServerUpdate, false);
      // Said once, naming both files, with the word and its next step.
      assert.equal(said.split("\n").filter((line) => line.includes(aside)).length, 1, said);
      assert.ok(said.includes(cli.settingsFile), said);
      assert.ok(said.includes(`SETTINGS_SET_ASIDE: ${STATUS_WORDS.SETTINGS_SET_ASIDE}`), said);
      // The next start reads its own file: nothing more is set aside, nothing said.
      assert.equal(stderrOf(() => write(cli)), "");
      assert.deepEqual(asides(cli.settingsFile), [path.basename(aside)]);
    });

    it("a full disk while it is written leaves the old file whole", () => {
      const { cli } = scratchCli({ dev });
      const old = realSettings(cli);
      fs.writeFileSync(cli.settingsFile, old);
      withFullDisk(() => write(cli));
      assert.equal(fs.readFileSync(cli.settingsFile, "utf8"), old);
      assert.deepEqual(leftovers(path.dirname(cli.settingsFile)), []);
    });
  });
}

describe("the server's settings.json that can't be read at all", () => {
  it("an install still refuses to start, saying the file and why, never 'not valid JSON'", (t) => {
    if (process.getuid?.() === 0) return t.skip("root reads a 0000 file");
    const { cli, died } = scratchCli({ dev: false });
    fs.writeFileSync(cli.settingsFile, realSettings(cli), { mode: 0o000 });
    fs.chmodSync(cli.settingsFile, 0o000);
    assert.throws(() => write(cli), (error) => error.died === true);
    assert.equal(died.length, 1);
    assert.equal(died[0].word, "BAD_SETTING");
    assert.ok(died[0].message.startsWith(`${cli.settingsFile} can't be read (EACCES)`), died[0].message);
    assert.deepEqual(asides(cli.settingsFile), [], "a file that is there but unreadable is never moved");
    fs.chmodSync(cli.settingsFile, 0o600);
  });
});

describe("the destination salt cut mid-write", () => {
  it("is kept aside and a new one made (every destination new again: the safe side), not a 500 for good", () => {
    const root = scratchDir("openbots-cut-");
    const paths = { controlDir: path.join(root, "control") };
    fs.mkdirSync(paths.controlDir);
    const file = path.join(paths.controlDir, DESTINATION_SALT_FILE);
    const cutBytes = cutTo(file, `${crypto.randomBytes(32).toString("hex")}\n`);
    const salt = destinationSalt(paths);
    assert.match(salt, /^[0-9a-f]{64}$/);
    assert.equal(destinationSalt(paths), salt, "made once");
    const [aside] = asides(file);
    assert.deepEqual(fs.readFileSync(path.join(paths.controlDir, aside)), cutBytes);
    assert.deepEqual(leftovers(paths.controlDir), []);
  });

  it("a first salt cut by a full disk leaves no half salt under the name", () => {
    const root = scratchDir("openbots-cut-");
    const paths = { controlDir: path.join(root, "control") };
    fs.mkdirSync(paths.controlDir);
    withFullDisk(() => destinationSalt(paths));
    assert.equal(fs.existsSync(path.join(paths.controlDir, DESTINATION_SALT_FILE)), false);
    assert.match(destinationSalt(paths), /^[0-9a-f]{64}$/);
  });
});

describe("the launcher's other files another process reads, under a full disk", () => {
  it("the restart intent, the owner's provider names, a Bot browser's passwd, group and Preferences: each old file whole", () => {
    const root = scratchDir("openbots-cut-");
    // The restart intent (the supervisor reads it).
    markRestartIntent(root, 1_000);
    withFullDisk(() => markRestartIntent(root, 2_000_000_000_000));
    assert.equal(fs.readFileSync(path.join(root, RESTART_INTENT), "utf8"), "1000\n");
    // The provider names the launcher put on the bots instance (the next start reads them).
    writeOwnerProviderNames(root, ["ANTHROPIC_BASE_URL"]);
    withFullDisk(() => writeOwnerProviderNames(root, ["ANTHROPIC_BASE_URL", "ANTHROPIC_MODEL"]));
    assert.deepEqual([...readOwnerProviderNames(root)], ["ANTHROPIC_BASE_URL"]);
    // A Bot browser's passwd and group (the box reads them) and Preferences (the browser reads them).
    const cp = { passwd: path.join(root, "passwd"), group: path.join(root, "group"), wrapper: path.join(root, "wrapper") };
    fs.writeFileSync(cp.passwd, "old passwd\n");
    fs.writeFileSync(cp.group, "old group\n");
    withFullDisk(() => writeBox({ cp, tools: { bwrap: "/bin/false" }, chromeDir: root, uid: 1, gid: 1 }));
    assert.equal(fs.readFileSync(cp.passwd, "utf8"), "old passwd\n");
    assert.equal(fs.readFileSync(cp.group, "utf8"), "old group\n");
    const profile = path.join(root, "profile");
    fs.mkdirSync(path.join(profile, "Default"), { recursive: true });
    const prefs = path.join(profile, "Default", "Preferences");
    fs.writeFileSync(prefs, JSON.stringify({ kept: "the browser's own", pad: "y".repeat(2000) }));
    withFullDisk(() => writeManagedPrefs(profile));
    assert.equal(JSON.parse(fs.readFileSync(prefs, "utf8")).kept, "the browser's own");
    assert.deepEqual(leftovers(root), []);
  });

  it("a Bot computer's steps log trimmed under a full disk keeps its steps", () => {
    const root = scratchDir("openbots-cut-");
    const file = path.join(root, "audit.jsonl");
    const row = `${JSON.stringify({ ts: "2026-12-14T00:00:00.000Z", tool: "click", site: "example.com", decision: "free", by: "host", text: "x".repeat(250) })}\n`;
    fs.writeFileSync(file, row.repeat(Math.ceil((4 * 1024 * 1024 + 1) / row.length)));
    const before = fs.statSync(file).size;
    // appendAudit never throws (a full disk loses a step, not the act): the log must still be all there.
    withFullDisk(() => appendAudit(file, { tool: "click", decision: "free" }));
    assert.equal(fs.statSync(file).size, before);
    assert.deepEqual(leftovers(root), []);
  });
});
