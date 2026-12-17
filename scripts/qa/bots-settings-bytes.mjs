#!/usr/bin/env node
// What the bots settings ensure writes, hashed, to show a change to it writes the same bytes: N Bot
// folders on a scratch host whose home is a symbolic link (two spellings of every path), one group
// chat with two seats, one Bot whose Computer is off, and three Bot folders' `.git` as a session
// leaves them (a stand-in holding only the sandbox's empty mount points, an empty 0444 placeholder
// file, a real checkout). Runs the ensure three times (first, unchanged, unchanged) from the
// checkout given and prints, per run, its time and a hash of every file it manages: the shared
// settings.json, bots-settings.state.json (its times and the shared file's sizes left out), each
// folder's .claude/settings.json (and a set-aside settings.json.too-large), each bot-shell/*.env,
// and each folder's `.git` (its type, mode and every entry under it). The checkout's own path is
// left out of the hash, so two checkouts compare.
//   node scripts/qa/bots-settings-bytes.mjs <checkout> <bots> [--shape S] [--keep DIR] [--files DIR]
// Shapes: `base` (the above); `past-limit` (the shared file one byte over the limit: the lock-down);
// `last-resort` (the limit at 8 KiB, the least the ensure takes: even the minimal lock-down does
// not fit, so the last resort is written); `folder-over` (one Bot folder's file found over 2 MiB,
// set aside and written again, and another whose own entries take it past 2 MiB: its lock-down).
// The scratch host is <tmp>/ob-bsb-<bots>-<shape> (removed at the end).
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { removeState } from "./removeState.mjs";

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(`Usage: node scripts/qa/bots-settings-bytes.mjs <checkout> <bots> [--shape S] [--keep DIR] [--files DIR]
  The bots settings ensure's time and a hash of every file it writes, on a scratch host of <bots> Bot
  folders (at least 6), from <checkout>'s launcher: two checkouts with the same hash write the same bytes.
  --shape S    base (default), past-limit (the shared file one byte over the limit: the lock-down),
               last-resort (the limit at 8 KiB: the last resort), folder-over (a Bot folder's file set aside)
  --keep DIR   copy the scratch host to DIR before it is removed (its link-home points at DIR/real/home;
               the files in it still name the scratch host's path, which is gone)
  --files DIR  write each run's per-file hashes to DIR/run-<n>.txt, so two checkouts compare file by file
  -h, --help   this, exit 0`);
  process.exit(0);
}
const repo = process.argv[2];
const N = Number(process.argv[3]);
const flag = (name) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? null : process.argv[at + 1];
};
const SHAPE = flag("--shape") ?? "base";
if (!["base", "past-limit", "last-resort", "folder-over"].includes(SHAPE)) throw new Error(`--shape: ${SHAPE}`);
if (!(N >= 6)) throw new Error("at least 6 Bots (the shapes use the first six)");
const imp = (p) => import(pathToFileURL(path.join(repo, "apps/openbots/src", p)).href);
const { ensureBotsSettings } = await imp("control/botsSettings.mjs");
const { controlPaths } = await imp("control/config.mjs");
const { resolveLayout } = await imp("paths.mjs");
const { putBotState, storedBotState } = await imp("control/bots.mjs");
// A fixed place, so both trees write the same paths (the files name them).
const root = path.join(os.tmpdir(), `ob-bsb-${N}-${SHAPE}`);
const ENV = { PATH: "/usr/bin:/bin" };
const T = "2026-10-16T07:30:00Z";
const bots = Array.from({ length: N }, (_, i) => `bot-${String(i).padStart(4, "0")}`);
let layout;
let paths;

function makeHost() {
  fs.rmSync(root, { recursive: true, force: true });
  const realHome = path.join(root, "real", "home");
  fs.mkdirSync(realHome, { recursive: true });
  const linkHome = path.join(root, "link-home");
  fs.symlinkSync(realHome, linkHome);
  layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(linkHome, "dev") } });
  paths = controlPaths(layout, { home: linkHome, env: {} });
  for (const slug of bots) {
    const d = path.join(layout.projectsDir, slug);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, "bot.json"), "{}\n");
  }
  // A group chat: two seats (rooms/<room>/<bot>).
  for (const bot of bots.slice(0, 2)) fs.mkdirSync(path.join(paths.roomsDir, "weekly-plan", bot), { recursive: true });
  // One Bot's Computer turned off: its stored state says so.
  const off = bots[2];
  const offFolder = path.join(layout.projectsDir, off);
  putBotState(paths, off, { stateVersion: 1, slug: off, environmentId: "env-1", projectId: "project-1", workspaceRoot: offFolder, homeThreadId: "thread-1", previousThreadIds: [], placement: { section: null, pinned: true, hidden: false, label: off }, primary: false, providerInstanceId: "fake", model: null, install: { source: { kind: "authored" }, specId: off, version: "1.0.0", installedAt: T, baseFiles: {} }, trust: { origin: "authored" }, routines: {}, grants: [], generated: {}, memory: { audiences: {} }, rooms: [], usage: { windowStartedAt: T, runs: 0 }, createdAt: T, updatedAt: T });
  // The Computer's switch is not a state PUT's to flip: set in the stored file, as the switch does.
  const stateFile = path.join(paths.botsStateDir, off, "state.json");
  fs.writeFileSync(stateFile, `${JSON.stringify({ ...JSON.parse(fs.readFileSync(stateFile, "utf8")), computer: { enabled: false } }, null, 2)}\n`, { mode: 0o600 });
  if (storedBotState(paths, off)?.computer?.enabled !== false) throw new Error("the Computer-off Bot was not set up");
  // Three `.git`s as sessions leave them: only the sandbox's empty mount points (emptied), an empty
  // 0444 placeholder file (replaced by the stand-in dir), a real checkout (left alone).
  const git = (index) => path.join(layout.projectsDir, bots[index], ".git");
  fs.mkdirSync(path.join(git(3), "info", ".claude-sandbox-noreplace"), { recursive: true });
  fs.mkdirSync(path.join(git(3), "lfs", "tmp"), { recursive: true });
  fs.writeFileSync(path.join(git(3), "lfs", "tmp", "mount"), "");
  fs.writeFileSync(git(4), "");
  fs.chmodSync(git(4), 0o444);
  fs.mkdirSync(git(5));
  fs.writeFileSync(path.join(git(5), "HEAD"), "ref: refs/heads/main\n");
  if (SHAPE === "folder-over") {
    // Found over what Claude reads (set aside, written again), and one whose own denies (kept by the
    // ensure) leave less room than its managed ones take (its lock-down; botsSettingsBound.test.mjs).
    const pad = (index) => `Read(/nowhere/${String(index).padStart(6, "0")}/${"x".repeat(40)}/**)`;
    const own = (bytes) => {
      const text = (count) => `${JSON.stringify({ permissions: { deny: Array.from({ length: count }, (_, index) => pad(index)) } }, null, 2)}\n`;
      const each = Buffer.byteLength(text(2)) - Buffer.byteLength(text(1));
      return text(Math.floor((bytes - Buffer.byteLength(text(0))) / each));
    };
    for (const [index, bytes] of [
      [0, 2 * 1024 * 1024 + 4096],
      [1, 2 * 1024 * 1024 - 2048],
    ]) {
      fs.mkdirSync(path.join(layout.projectsDir, bots[index], ".claude"), { recursive: true });
      fs.writeFileSync(path.join(layout.projectsDir, bots[index], ".claude", "settings.json"), own(bytes));
    }
  }
}

const files = () => {
  const list = [path.join(paths.claudeBotsDir, "settings.json"), path.join(paths.controlDir, "bots-settings.state.json")];
  const seats = fs.readdirSync(path.join(paths.roomsDir, "weekly-plan")).map((b) => path.join(paths.roomsDir, "weekly-plan", b));
  for (const folder of [...bots.map((b) => path.join(layout.projectsDir, b)), ...seats]) {
    list.push(path.join(folder, ".claude", "settings.json"), path.join(folder, ".claude", "settings.json.too-large"), path.join(folder, ".git"));
  }
  const shellDir = path.join(paths.controlDir, "bot-shell");
  if (fs.existsSync(shellDir)) for (const name of fs.readdirSync(shellDir).sort()) list.push(path.join(shellDir, name));
  return list;
};
/** A path's type, mode and size, and the same of everything under it (never through a link). */
const tree = (file) => {
  let stat;
  try {
    stat = fs.lstatSync(file);
  } catch {
    return "(missing)";
  }
  const head = `${stat.isSymbolicLink() ? "link" : stat.isDirectory() ? "dir" : "file"} ${(stat.mode & 0o7777).toString(8)} ${stat.isFile() ? stat.size : ""}`;
  if (!stat.isDirectory() || stat.isSymbolicLink()) return head;
  return [head, ...fs.readdirSync(file).sort().map((name) => `${name}: ${tree(path.join(file, name)).replaceAll("\n", "\n  ")}`)].join("\n");
};
/** With --files DIR: each run's per-file hashes (DIR/run-<n>.txt), so two checkouts compare file by file. */
const perFile = [];
const digest = () => {
  const hash = crypto.createHash("sha256");
  let count = 0;
  perFile.length = 0;
  for (const file of files()) {
    let text;
    if (path.basename(file) === ".git") text = tree(file);
    else {
      try {
        text = fs.readFileSync(file, "utf8");
      } catch {
        text = "(missing)";
      }
    }
    if (file.endsWith("bots-settings.state.json")) text = text.replace(/"(at|ensuredAt|checkedAt|probedAt|since)": "[^"]*"/g, '"$1": "-"');
    // The state's sizes of the shared file count the checkout's path in it: that file is hashed itself.
    if (file.endsWith("bots-settings.state.json")) text = text.replace(/"(bytes|written|limit|createLimit)": -?\d+/g, '"$1": "-"');
    // The lock-down's words quote the full file's size, which counts the checkout's path (printed below).
    if (file.endsWith("bots-settings.state.json")) text = text.replace(/would be \d+ bytes, more than the \d+ Claude reads/g, "would be - bytes, more than the - Claude reads");
    text = text.replaceAll(path.resolve(repo), "<checkout>");
    hash.update(`${path.relative(root, file)}\0${text}\0`);
    perFile.push(`${path.relative(root, file)} ${crypto.createHash("sha256").update(text).digest("hex").slice(0, 16)}`);
    count += 1;
  }
  return `${count} files ${hash.digest("hex").slice(0, 16)}`;
};
const sizeOf = () => JSON.parse(fs.readFileSync(path.join(paths.controlDir, "bots-settings.state.json"), "utf8")).settingsSize;

// The limit for this shape: past-limit, one byte under what this host's full file takes (an
// ensure of the same host first, then a fresh host); last-resort, the least the ensure takes.
let maxSettingsBytes;
if (SHAPE === "past-limit") {
  makeHost();
  ensureBotsSettings(paths, { env: ENV });
  maxSettingsBytes = sizeOf().bytes - 1;
}
if (SHAPE === "last-resort") maxSettingsBytes = 8 * 1024;
makeHost();
/** Bot folders whose file names no other Bot's dir (written as the folder's lock-down), now. */
const lockedNow = () => {
  const locked = bots.filter((bot) => {
    try {
      const deny = JSON.parse(fs.readFileSync(path.join(layout.projectsDir, bot, ".claude", "settings.json"), "utf8")).permissions?.deny ?? [];
      return !deny.some((rule) => String(rule).startsWith("Read(/"));
    } catch {
      return false;
    }
  });
  return `[folder lock-downs: ${locked.join(" ") || "none"}]`;
};
const out = [];
for (let run = 0; run < 3; run += 1) {
  const t = performance.now();
  ensureBotsSettings(paths, { env: ENV, ...(maxSettingsBytes === undefined ? {} : { maxSettingsBytes }) });
  const ms = Math.round(performance.now() - t);
  out.push(`${ms} ms ${digest()} ${lockedNow()}`);
  if (flag("--files")) {
    fs.mkdirSync(flag("--files"), { recursive: true });
    fs.writeFileSync(path.join(flag("--files"), `run-${run}.txt`), `${perFile.join("\n")}\n`);
  }
}
const size = sizeOf();
const setAside = bots.filter((bot) => fs.existsSync(path.join(layout.projectsDir, bot, ".claude", "settings.json.too-large")));
console.log(`${path.basename(repo)} bots ${N} ${SHAPE}: ${out.join(" | ")} (shared file ${size.written} of ${size.bytes} bytes, locked ${size.locked}; set aside: ${setAside.join(" ") || "none"})`);
if (flag("--keep")) {
  const keep = path.resolve(flag("--keep"));
  fs.cpSync(root, keep, { recursive: true, verbatimSymlinks: true });
  // The home link named the scratch host's real home, removed below: point it at the copy's.
  fs.rmSync(path.join(keep, "link-home"));
  fs.symlinkSync(path.join(keep, "real", "home"), path.join(keep, "link-home"));
  console.log(`kept in ${keep}`);
}
removeState(root);
