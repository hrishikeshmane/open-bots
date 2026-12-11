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

import { appPaths, readInstall, removeShim, removeTree, shimOwner, writeInstall } from "./install.mjs";
import { canonicalPath, hasStateMarker, liveInstallDirs, ownShortBotTmp } from "./paths.mjs";

/** OpenBots' own download cache: exactly `<XDG_CACHE_HOME or ~/.cache>/openbots` (never OPEN_BOTS_CACHE_DIR as given). */
export const defaultCacheDir = (env = process.env, home = os.homedir()) => path.join(env.XDG_CACHE_HOME ? path.resolve(env.XDG_CACHE_HOME) : path.join(home, ".cache"), "openbots");

/** The private Node install.sh downloads when the computer has none new enough: `<root>/node-runtime/v<version>/`. */
export const nodeRuntimeDir = (layout) => path.join(layout.root, "node-runtime");

/**
 * What uninstall would remove: `{ service, command, app, node, purge: [dirs], kept: [{ dir, why }] }`.
 * --purge takes only what OpenBots made: the state dir when it carries the state marker, and the
 * exact default cache dir. A cache moved with OPEN_BOTS_CACHE_DIR is the user's to delete.
 */
export function uninstallPlan(layout, { purge = false, binFile = null, env = process.env, home = os.homedir() } = {}) {
  const record = readInstall(layout);
  const { appRoot } = appPaths(layout);
  const command = [record?.binFile, binFile].find((file) => file && shimOwner(file) === "setup") ?? null;
  const targets = [];
  const kept = [];
  if (purge) {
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
  }
  const node = nodeRuntimeDir(layout);
  const nodeOk = (() => {
    try {
      return fs.lstatSync(node).isDirectory();
    } catch {
      return false;
    }
  })();
  return { service: record?.service?.kind ? record.service : null, command, app: fs.existsSync(appRoot) ? appRoot : null, node: nodeOk ? node : null, purge: targets, kept };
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
 * and with --purge the state dir and cache. `say` prints. Returns true when it removed anything.
 */
export async function runUninstall({ layout, plan, say, confirm, stop, removeService }) {
  if (!plan.service && !plan.command && !plan.app && !plan.node && plan.purge.length === 0) {
    say(`nothing to remove: OpenBots isn't installed for ${layout.root} (a checkout is removed by deleting it; \`npm run install-cli -- --uninstall\` removes its command)`);
    return false;
  }
  say("This will remove:");
  if (plan.service) say(`  the ${plan.service.kind} service ${plan.service.name} (stopping OpenBots first)`);
  if (plan.command) say(`  the command ${plan.command}`);
  if (plan.app) say(`  every installed version under ${plan.app}`);
  if (plan.node) say(`  the Node OpenBots installed for itself, ${plan.node}`);
  for (const dir of plan.purge) say(`  ${dir}${dir === layout.root ? ": your Bots, chats, the Bots' sign-ins, logs and settings" : dir === layout.botTmpDir ? ": the Bots' temp files" : ""}`);
  for (const { dir, why } of plan.kept ?? []) say(`It keeps ${dir}: ${why}.`);
  if (plan.purge.length === 0 && (plan.kept ?? []).length === 0) say(`Your Bots, chats, the Bots' sign-ins and settings under ${layout.root} are kept. \`openbots uninstall --purge\` removes them too.`);
  if (!(await confirm())) {
    say("Left as it is.");
    return false;
  }
  await stop();
  if (plan.service) await removeService();
  if (plan.command && removeShim(plan.command)) say(`removed ${plan.command}`);
  if (plan.app) {
    removeTree(plan.app);
    say(`removed ${plan.app}`);
  }
  if (plan.node) {
    removeTree(plan.node);
    say(`removed ${plan.node}`);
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
    say(`removed ${dir}`);
  }
  say("");
  say("OpenBots is uninstalled. If you connected apps, also revoke OpenBots' access at each service (removing its files doesn't). Your own ~/.claude and ~/.codex were never used or changed.");
  // Without --purge the command is gone now, so say what stayed and the one way to remove it later (beta install log).
  if (plan.purge.length === 0) {
    const cache = defaultCacheDir();
    say(`Still on this computer: ${layout.root} (your Bots, chats, sign-ins, logs and the chat server)${fs.existsSync(cache) ? ` and the download cache ${cache}` : ""}. Nothing of OpenBots runs.`);
    say("To remove those too: npx --yes --package=<the release's openbots-<version>.tgz> openbots uninstall --purge");
  }
  if (process.platform === "darwin") say("On macOS, Claude Code may keep the Bots' sign-in in your keychain: delete that entry in Keychain Access if you want it gone.");
  return true;
}
