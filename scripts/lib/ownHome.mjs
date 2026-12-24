// A home of its own for each script that starts the launcher, Claude Code or Codex: a test never runs
// one with the person's own home. OpenBots runs the `codex` it finds on PATH, and one that is a
// wrapper may keep state in the home it is run with, `--version` included.
//
//   import "../lib/privateHome.mjs";   the first import of such a script (privateHome.mjs)
//   makeOwnHome()                      the same for a runner that starts scripts (qa/e2e-all.mjs)
//   realHome(), devRoot()              where the person's own things are, to READ: the caches, the
//                                      dev root's tools and host.env, an installed native binary
//
// What is passed on from the real home is a path each time: the download cache
// (OPEN_BOTS_CACHE_DIR), corepack's (COREPACK_HOME), Playwright's browsers (a link in the home, where
// Playwright looks). A PATH folder in the real home whose `codex` or `claude` is a wrapper, or is kept in
// the real `.codex` or `.claude`, is replaced by one that links everything else in it: such a one
// can find the real home without $HOME.
// scripts/test/ownHome.test.mjs fails on a script that starts one of them without this.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { cacheDir } from "../../apps/openbots/src/compatFetch.mjs";
import { isShebangScript, wrappedNativeBinary } from "../../apps/openbots/src/paths.mjs";

/** The home made for a run, in the environment of what it starts: equal to `HOME` while that one is in use. */
export const OWN_HOME = "OPEN_BOTS_QA_OWN_HOME";
/** The person's own home, for what is read there; and the PATH as it was, for finding a native binary behind a wrapper. */
export const REAL_HOME = "OPEN_BOTS_QA_REAL_HOME";
export const REAL_PATH = "OPEN_BOTS_QA_REAL_PATH";
const AGENT_HOMES = Object.freeze([["CODEX_HOME", ".codex"], ["CLAUDE_CONFIG_DIR", ".claude"]]);

/** The person's own home: as it was before a run got its own. */
export const realHome = (env = process.env) => env[REAL_HOME] || env.HOME || os.homedir();
/** The dev root in the person's own home (its tools, host.env and scratch folder), whatever `$OPEN_BOTS_DEV_DIR` names. */
export const devRoot = (env = process.env) => path.join(realHome(env), "opne-bots-dev");
/** The PATH as it was before a run got its own. */
export const realPath = (env = process.env) => env[REAL_PATH] ?? env.PATH ?? "";

const real = (file) => {
  try {
    return fs.realpathSync(file);
  } catch {
    return path.resolve(file);
  }
};
const inside = (file, dir) => file === dir || file.startsWith(`${dir}${path.sep}`);
/** Each home that is the person's, resolved: the one in `base`, and the account's (whatever `$HOME` says). */
function personsHomes(base) {
  let account = null;
  try {
    account = os.userInfo().homedir;
  } catch {
    // no account entry (some containers)
  }
  return [...new Set([realHome(base), account].filter(Boolean).map(real))];
}

/**
 * Why nothing may be started with `env`, or null: its HOME is the person's own (`base`'s, or the
 * account's), it has none, or CODEX_HOME or CLAUDE_CONFIG_DIR is theirs.
 */
export function realHomeProblem(env, base = process.env) {
  const homes = personsHomes(base);
  if (!env.HOME) return "it has no HOME, so it would use the account's own";
  const theirs = homes.flatMap((home) => AGENT_HOMES.map(([, folder]) => real(path.join(home, folder))));
  if (homes.includes(real(env.HOME)) || theirs.some((folder) => inside(real(env.HOME), folder))) return `HOME is the person's own (${env.HOME})`;
  for (const [name] of AGENT_HOMES) {
    const value = env[name];
    if (value && (homes.includes(real(value)) || theirs.some((each) => inside(real(value), each)))) return `${name} is the person's own (${value})`;
  }
  return null;
}

/** A PATH with each folder of a real home whose `codex` or `claude` is a wrapper, or kept in `.codex` or `.claude`, replaced by links to the rest of it. */
function withoutTheirs(pathValue, homes, binDir) {
  const agentFolders = homes.flatMap((home) => AGENT_HOMES.map(([, folder]) => real(path.join(home, folder))));
  const refused = (dir, name) => {
    const file = path.join(dir, name);
    // Where it is comes first: one kept in an agent folder is never opened.
    return fs.existsSync(file) && (agentFolders.some((folder) => inside(real(file), folder)) || isShebangScript(file) || wrappedNativeBinary(file, name) !== null);
  };
  return pathValue
    .split(path.delimiter)
    .filter(Boolean)
    .map((dir, index) => {
      if (!homes.some((home) => inside(real(dir), home)) || !["codex", "claude"].some((name) => refused(dir, name))) return dir;
      const links = path.join(binDir, String(index));
      fs.mkdirSync(links, { recursive: true });
      for (const name of fs.readdirSync(dir)) if (name !== "codex" && name !== "claude") fs.symlinkSync(path.join(dir, name), path.join(links, name));
      return links;
    })
    .join(path.delimiter);
}

/**
 * A new home (mkdtemp, mode 0700) and `base` pointed at it: `{ home, env, remove() }`. `env` has HOME,
 * CODEX_HOME and CLAUDE_CONFIG_DIR in it and none of the XDG folders of the real one.
 */
export function makeOwnHome(base = process.env, { tmpdir = os.tmpdir() } = {}) {
  const from = realHome(base);
  const home = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir, "obh-")));
  const env = { ...base };
  for (const name of ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME"]) delete env[name];
  Object.assign(env, {
    HOME: home,
    [OWN_HOME]: home,
    [REAL_HOME]: from,
    [REAL_PATH]: realPath(base),
    OPEN_BOTS_CACHE_DIR: cacheDir(base, from),
    COREPACK_HOME: base.COREPACK_HOME || path.join(base.XDG_CACHE_HOME || path.join(from, ".cache"), "node", "corepack"),
    PATH: withoutTheirs(realPath(base), personsHomes(base), path.join(home, ".path")),
  });
  for (const [name, folder] of AGENT_HOMES) env[name] = path.join(home, folder);
  for (const browsers of [path.join(".cache", "ms-playwright"), path.join("Library", "Caches", "ms-playwright")]) {
    if (!fs.existsSync(path.join(from, browsers))) continue;
    fs.mkdirSync(path.dirname(path.join(home, browsers)), { recursive: true, mode: 0o700 });
    fs.symlinkSync(path.join(from, browsers), path.join(home, browsers));
  }
  // rmSync removes a link, never what it points at.
  return { home, env, remove: () => fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 }) };
}
