// `openbots uninstall [--yes] [--purge]` (docs/design/install-v04.md §7.1), with the UX of T3's
// `t3 uninstall` (vendor/t3code/apps/server/src/cli/uninstall.ts: list what goes, say what stays and
// where, ask once with "no" as the default, `--yes` for scripts, "not a terminal" removes nothing),
// copied as a pattern: T3's removes T3's own launcher and versions under ~/.t3.
//
// Removes: the service (and lingering only if setup turned it on), the command setup wrote, the
// installed versions (<root>/app) and the private Node install.sh put in <root>/node-runtime. Keeps the state dir (Bots, chats, the Bots' sign-ins, logs)
// unless --purge, which also removes it and the download cache. Never touches ~/.claude, ~/.codex
// or ~/.t3.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { chatsPaths } from "./chatsCopy.mjs";
import { appPaths, readInstall, removeShim, removeTree, shimOwner, shQuote, writeInstall } from "./install.mjs";
import { canonicalPath, hasStateMarker, liveInstallDirs, ownShortBotTmp } from "./paths.mjs";

/** OpenBots' own download cache: exactly `<XDG_CACHE_HOME or ~/.cache>/openbots` (never OPEN_BOTS_CACHE_DIR as given). */
export const defaultCacheDir = (env = process.env, home = os.homedir()) => path.join(env.XDG_CACHE_HOME ? path.resolve(env.XDG_CACHE_HOME) : path.join(home, ".cache"), "openbots");

/** The private Node install.sh downloads when the computer has none new enough: `<root>/node-runtime/v<version>/`. */
export const nodeRuntimeDir = (layout) => path.join(layout.root, "node-runtime");

/** Bytes under `dir`, its links not followed (what deleting it frees), or 0 where it can't be read. */
export function treeBytes(dir) {
  let total = 0;
  const pending = [dir];
  while (pending.length > 0) {
    const each = pending.pop();
    let stat;
    try {
      stat = fs.lstatSync(each);
    } catch {
      continue;
    }
    if (stat.isDirectory()) {
      try {
        for (const name of fs.readdirSync(each)) pending.push(path.join(each, name));
      } catch {
        // Unreadable: counted as nothing.
      }
    } else if (stat.isFile()) total += stat.size;
  }
  return total;
}

/** "1.0 GB", "180 MB", "12 KB" (powers of 1000, as Finder counts). */
export function sizeWords(bytes) {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}

/**
 * What uninstall would remove: `{ service, command, app, node, purge: [dirs], kept: [{ dir, why }],
 * purgeable: [dirs] }`. --purge takes only what OpenBots made: the state dir when it carries the
 * state marker, and the exact default cache dir. A cache moved with OPEN_BOTS_CACHE_DIR is the
 * user's to delete. Without --purge, `purgeable` is what --purge would take: uninstall asks about
 * it, and says how to remove it later without OpenBots (whose Node may be gone by then).
 */
export function uninstallPlan(layout, { purge = false, binFile = null, env = process.env, home = os.homedir() } = {}) {
  const record = readInstall(layout);
  const { appRoot } = appPaths(layout);
  const command = [record?.binFile, binFile].find((file) => file && shimOwner(file) === "setup") ?? null;
  const targets = [];
  const kept = [];
  const cache = defaultCacheDir(env, home);
  // macOS: the Bots' temp root outside the state dir (paths.mjs botTmpRoot), when its marker names this state dir.
  const shortTmp = ownShortBotTmp(layout);
  for (const [dir, ours] of [
    [layout.root, hasStateMarker(layout.root)],
    [cache, true],
    ...(shortTmp === null ? [] : [[shortTmp, true]]),
  ]) {
    if (!fs.existsSync(dir)) continue;
    const why = ours ? purgeRefusal(dir, { home, env }) : `${dir} doesn't carry OpenBots' state marker, so it wasn't made by OpenBots`;
    if (why === null) targets.push(dir);
    else kept.push({ dir, why });
  }
  if (env.OPEN_BOTS_CACHE_DIR && path.resolve(env.OPEN_BOTS_CACHE_DIR) !== cache && fs.existsSync(path.resolve(env.OPEN_BOTS_CACHE_DIR))) {
    kept.push({ dir: path.resolve(env.OPEN_BOTS_CACHE_DIR), why: "it is your OPEN_BOTS_CACHE_DIR, which OpenBots didn't make; delete it yourself if you mean to" });
  }
  const node = nodeRuntimeDir(layout);
  const nodeOk = (() => {
    try {
      return fs.lstatSync(node).isDirectory();
    } catch {
      return false;
    }
  })();
  return {
    service: record?.service?.kind ? record.service : null,
    command,
    app: fs.existsSync(appRoot) ? appRoot : null,
    node: nodeOk ? node : null,
    purge: purge ? targets : [],
    kept: purge ? kept : [],
    purgeable: purge ? [] : targets,
  };
}

/**
 * Why --purge must never delete `dir`, or null. Never `/`, the home dir or any dir holding it, a
 * dot-dir directly in the home (~/.claude, ~/.codex, ~/.cache, ~/.config; only ~/.openbots, the
 * default state dir), the temp dir itself, a symbolic link, or a live server's dir.
 */
export function purgeRefusal(dir, { home = os.homedir(), env = process.env } = {}) {
  let stat;
  try {
    stat = fs.lstatSync(dir);
  } catch {
    return `${dir} doesn't exist`;
  }
  if (stat.isSymbolicLink()) return `${dir} is a symbolic link`;
  if (!stat.isDirectory()) return `${dir} isn't a directory`;
  const target = canonicalPath(dir);
  const homes = [...new Set([path.resolve(home), canonicalPath(home)])];
  if (target === path.parse(target).root) return `${dir} is the filesystem's root`;
  if (homes.some((each) => each === target || each.startsWith(`${target}${path.sep}`))) return `${dir} is (or holds) your home directory`;
  if (homes.some((each) => path.dirname(target) === each && path.basename(target).startsWith(".") && path.basename(target) !== ".openbots")) return `${dir} is a dot-dir of your home (another program's)`;
  const temps = [...new Set(["/tmp", "/var/tmp", os.tmpdir(), env.TMPDIR].filter(Boolean).flatMap((each) => [path.resolve(each), canonicalPath(each)]))];
  if (temps.includes(target)) return `${dir} is the temp dir`;
  if (env.XDG_CACHE_HOME && canonicalPath(env.XDG_CACHE_HOME) === target) return `${dir} is your cache dir`;
  for (const live of liveInstallDirs()) {
    if (live === target || live.startsWith(`${target}${path.sep}`) || target.startsWith(`${live}${path.sep}`)) return `${dir} overlaps another app's live server directory ${live}`;
  }
  return null;
}

/**
 * Runs the plan after `confirm()`: `stop()` OpenBots, `removeService()`, the command, the versions,
 * and with --purge the state dir and cache. Without --purge, `askPurge(question)` (a terminal's
 * second question, "no" by default) may add them: once the command and its Node are gone nothing
 * of OpenBots is left to run `--purge` with. `say` prints. Returns true when it removed anything.
 */
export async function runUninstall({ layout, plan: given, say, confirm, stop, removeService, askPurge = null, home = os.homedir() }) {
  let plan = given;
  const short = (dir) => (dir === home || dir.startsWith(`${home}${path.sep}`) ? `~${dir.slice(home.length)}` : dir);
  // The state dir holds the Bots' own folders (projects/): the files they made go with it.
  const what = (dir) => (dir === layout.root ? "your Bots and the files they made, chats, the Bots' sign-ins, logs, settings and the chat server" : dir === layout.botTmpDir ? "the Bots' temp files" : "downloads OpenBots can fetch again");
  if (!plan.service && !plan.command && !plan.app && !plan.node && plan.purge.length === 0) {
    say(`nothing to remove: OpenBots isn't installed for ${layout.root} (a checkout is removed by deleting it; \`npm run install-cli -- --uninstall\` removes its command)`);
    return false;
  }
  // It stops OpenBots first, service or not (release-check: the list said so only beside a service).
  say("This stops OpenBots and removes:");
  if (plan.service) say(`  the ${plan.service.kind} service ${plan.service.name}`);
  if (plan.command) say(`  the command ${short(plan.command)}`);
  if (plan.app) say(`  every installed version under ${short(plan.app)}`);
  if (plan.node) say(`  the Node OpenBots installed for itself, ${short(plan.node)}`);
  for (const dir of plan.purge) say(`  ${short(dir)}${dir === layout.root ? ": your Bots and the files they made, chats, the Bots' sign-ins, logs and settings" : dir === layout.botTmpDir ? ": the Bots' temp files" : ""}`);
  for (const { dir, why } of plan.kept ?? []) say(`It keeps ${dir}: ${why}.`);
  if (plan.purge.length === 0 && (plan.kept ?? []).length === 0) say(`Your Bots and the files they made, chats, the Bots' sign-ins and settings under ${short(layout.root)} are kept. \`openbots uninstall --purge\` removes them too.`);
  const copies = treeBytes(chatsPaths(layout).copy) + treeBytes(chatsPaths(layout).aside);
  if (plan.purge.length === 0 && copies > 0) say(`Kept with them: the copies of your chats from before an update or a go-back (${sizeWords(copies)}).`);
  if (!(await confirm())) {
    say("Left as it is.");
    return false;
  }
  const purgeable = plan.purge.length === 0 ? (plan.purgeable ?? []).map((dir) => ({ dir, bytes: treeBytes(dir) })) : [];
  if (purgeable.length > 0 && askPurge !== null) {
    const listed = purgeable.map(({ dir, bytes }) => `${short(dir)} (${what(dir)}, ${sizeWords(bytes)})`).join(" and ");
    if (await askPurge(`  Also delete ${listed}? This can't be undone. [y/N] `)) {
      plan = { ...plan, purge: purgeable.map(({ dir }) => dir), purgeable: [] };
      purgeable.length = 0;
    }
  }
  await stop();
  if (plan.service) await removeService();
  if (plan.command && removeShim(plan.command)) say(`removed ${short(plan.command)}`);
  if (plan.app) {
    removeTree(plan.app);
    say(`removed ${short(plan.app)}`);
  }
  if (plan.node) {
    removeTree(plan.node);
    say(`removed ${short(plan.node)}`);
  }
  // Nothing installed any more: the next `npx openbots` offers setup again (the data stays).
  if (fs.existsSync(appPaths(layout).configDir)) writeInstall(layout, { version: null, previous: null, binFile: null, service: null, uninstalledAt: new Date().toISOString() });
  for (const dir of plan.purge) {
    const refusal = purgeRefusal(dir);
    if (refusal) {
      say(`kept ${dir}: ${refusal}`);
      continue;
    }
    removeTree(dir);
    say(`removed ${short(dir)}`);
  }
  say("");
  say("OpenBots is uninstalled. If you connected apps, also revoke OpenBots' access at each service (removing its files doesn't). Your own ~/.claude and ~/.codex are left as they are.");
  // Without --purge the command (and the Node install.sh brought) is gone now: say what stayed, its
  // size, and a way to remove it that needs nothing of OpenBots (mac-pass: no npx on a Mac without Node).
  const stays = purgeable.filter(({ dir }) => fs.existsSync(dir)).map(({ dir }) => ({ dir, bytes: treeBytes(dir) }));
  if (stays.length > 0) {
    say(`Still on this computer, ${sizeWords(stays.reduce((sum, { bytes }) => sum + bytes, 0))} in all: ${stays.map(({ dir, bytes }) => `${short(dir)} (${what(dir)}, ${sizeWords(bytes)})`).join(" and ")}. Nothing of OpenBots runs.`);
    // The sandbox tools' dir is read-only on purpose (as `npm run install-cli -- --uninstall` says).
    const quoted = stays.map(({ dir }) => shQuote(dir)).join(" ");
    say(`To delete it too, which can't be undone: chmod -R u+w ${quoted} && rm -rf ${quoted}`);
  }
  if (process.platform === "darwin") say("On macOS, Claude Code may keep the Bots' sign-in in your keychain: delete that entry in Keychain Access if you want it gone.");
  return true;
}
