#!/usr/bin/env node
// What the bots settings ensure writes, hashed, to show a change to it writes the same bytes: N Bot
// folders on a scratch host whose home is a symbolic link (two spellings of every path), one group
// chat with two seats, one Bot whose Computer is off. Runs the ensure three times (first,
// unchanged, unchanged) from the checkout given and prints, per run, its time and a hash of every
// file it manages: the shared settings.json, bots-settings.state.json (its times and the shared
// file's sizes left out), each
// folder's .claude/settings.json and each bot-shell/*.env. The checkout's own path is left out of
// the hash, so two checkouts compare.
//   node scripts/qa/bots-settings-bytes.mjs <checkout> <bots> [--keep DIR]
// The scratch host is <tmp>/ob-bsb-<bots> (one at a time per size; removed at the end).
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
const repo = process.argv[2];
const N = Number(process.argv[3]);
const imp = (p) => import(pathToFileURL(path.join(repo, "apps/openbots/src", p)).href);
const { ensureBotsSettings } = await imp("control/botsSettings.mjs");
const { controlPaths } = await imp("control/config.mjs");
const { resolveLayout } = await imp("paths.mjs");
const { putBotState, storedBotState } = await imp("control/bots.mjs");
// A fixed place, so both trees write the same paths (the files name them).
const root = path.join(os.tmpdir(), `ob-bsb-${N}`);
fs.rmSync(root, { recursive: true, force: true });
const realHome = path.join(root, "real", "home");
fs.mkdirSync(realHome, { recursive: true });
const linkHome = path.join(root, "link-home");
fs.symlinkSync(realHome, linkHome);
const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(linkHome, "dev") } });
const paths = controlPaths(layout, { home: linkHome, env: {} });
const bots = [];
for (let i = 0; i < N; i += 1) {
  const slug = `bot-${String(i).padStart(4, "0")}`;
  bots.push(slug);
  const d = path.join(layout.projectsDir, slug);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, "bot.json"), "{}\n");
}
// A group chat: two seats (rooms/<room>/<bot>).
for (const bot of bots.slice(0, 2)) fs.mkdirSync(path.join(paths.roomsDir, "weekly-plan", bot), { recursive: true });
// One Bot's Computer turned off: its stored state says so.
const off = bots[N > 2 ? 2 : 0];
const T = "2026-10-16T07:30:00Z";
const offFolder = path.join(layout.projectsDir, off);
putBotState(paths, off, { stateVersion: 1, slug: off, environmentId: "env-1", projectId: "project-1", workspaceRoot: offFolder, homeThreadId: "thread-1", previousThreadIds: [], placement: { section: null, pinned: true, hidden: false, label: off }, primary: false, providerInstanceId: "fake", model: null, install: { source: { kind: "authored" }, specId: off, version: "1.0.0", installedAt: T, baseFiles: {} }, trust: { origin: "authored" }, routines: {}, grants: [], generated: {}, memory: { audiences: {} }, rooms: [], usage: { windowStartedAt: T, runs: 0 }, createdAt: T, updatedAt: T });
// The Computer's switch is not a state PUT's to flip: set in the stored file, as the switch does.
const stateFile = path.join(paths.botsStateDir, off, "state.json");
fs.writeFileSync(stateFile, `${JSON.stringify({ ...JSON.parse(fs.readFileSync(stateFile, "utf8")), computer: { enabled: false } }, null, 2)}\n`, { mode: 0o600 });
if (storedBotState(paths, off)?.computer?.enabled !== false) throw new Error("the Computer-off Bot was not set up");
const ENV = { PATH: "/usr/bin:/bin" };
const files = () => {
  const list = [path.join(paths.claudeBotsDir, "settings.json"), path.join(paths.controlDir, "bots-settings.state.json")];
  for (const folder of [...bots.map((b) => path.join(layout.projectsDir, b)), ...fs.readdirSync(path.join(paths.roomsDir, "weekly-plan")).map((b) => path.join(paths.roomsDir, "weekly-plan", b))]) list.push(path.join(folder, ".claude", "settings.json"));
  const shellDir = path.join(paths.controlDir, "bot-shell");
  if (fs.existsSync(shellDir)) for (const name of fs.readdirSync(shellDir).sort()) list.push(path.join(shellDir, name));
  return list;
};
const digest = () => {
  const hash = crypto.createHash("sha256");
  let count = 0;
  for (const file of files()) {
    let text;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      text = "(missing)";
    }
    if (file.endsWith("bots-settings.state.json")) text = text.replace(/"(at|ensuredAt|checkedAt|probedAt|since)": "[^"]*"/g, '"$1": "-"');
    // The state's sizes of the shared file count the checkout's path in it: that file is hashed itself.
    if (file.endsWith("bots-settings.state.json")) text = text.replace(/"(bytes|written)": \d+/g, '"$1": "-"');
    text = text.replaceAll(path.resolve(repo), "<checkout>");
    hash.update(`${path.relative(root, file)}\0${text}\0`);
    count += 1;
  }
  return `${count} files ${hash.digest("hex").slice(0, 16)}`;
};
const out = [];
for (let run = 0; run < 3; run += 1) {
  const t = performance.now();
  ensureBotsSettings(paths, { env: ENV });
  out.push(`${Math.round(performance.now() - t)} ms ${digest()}`);
}
console.log(`${path.basename(repo)} bots ${N}: ${out.join(" | ")}`);
if (process.argv[4] === "--keep") fs.cpSync(root, process.argv[5], { recursive: true, verbatimSymlinks: true });
fs.rmSync(root, { recursive: true, force: true });
