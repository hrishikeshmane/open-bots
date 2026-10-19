// The installed copy of OpenBots (docs/design/install-v04.md §3.4 step 1, §3.5), in the shape of
// T3's install.sh (vendor/t3code/scripts/install.sh: a staging dir, SHA256SUMS checked,
// `.install-complete`, versions/<v>, a command in ~/.local/bin, a PATH hint), written for
// OpenBots' own state dir: T3's script installs into ~/.t3, the user's T3 home, so it is copied as
// a pattern, never run.
//
//   <root>/app/versions/<v>/   the package (bin, src, dist, web) with node_modules/t3 and its
//                              platform package, the exact pinned server; read-only once complete
//   <root>/app/current         -> versions/<v> (what the command and the service run)
//   <bin dir>/openbots         a small sh shim: this Node, current/bin/openbots.mjs, this state dir
//   <root>/config/install.json { version, previous, installedAt, nodePath, binFile, service, url }
import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { ensureStateMarker } from "./paths.mjs";

export const INSTALL_FILE = "install.json";
export const COMPLETE_FILE = ".install-complete";
export const SUMS_FILE = "SHA256SUMS";
/** What a package carries besides node_modules (scripts/pack.mjs `files`, plus npm's own two). */
export const PAYLOAD = Object.freeze(["bin", "src", "sandbox-tools", "dist", "web", "package.json", "README.md", SUMS_FILE]);
/** The first lines of the command setup writes; any other file there is the user's (or install-cli's). */
export const SHIM_MARKER = "# openbots command, written by `openbots setup`";
/** The checkout's `npm run install-cli` shim (scripts/install-cli.mjs): a contributor's, left alone. */
export const CHECKOUT_SHIM_MARKER = "# openbots shim, written by `npm run install-cli`";
/** Versions kept: the current one and the one before it (update's rollback target). */
export const KEEP_VERSIONS = 2;

/** Where an install lives under a state root. */
export function appPaths(layout) {
  const appRoot = path.join(layout.root, "app");
  return {
    appRoot,
    versionsDir: path.join(appRoot, "versions"),
    current: path.join(appRoot, "current"),
    /** What the command and the service run, through `current` (an update switches it). */
    launcher: path.join(appRoot, "current", "bin", "openbots.mjs"),
    configDir: path.join(layout.root, "config"),
    installFile: path.join(layout.root, "config", INSTALL_FILE),
  };
}

/** The default dir for the command: OPEN_BOTS_BIN_DIR, else ~/.local/bin (on PATH on most distros). */
export const defaultBinDir = (env = process.env, home = os.homedir()) => path.resolve(env.OPEN_BOTS_BIN_DIR || path.join(home, ".local", "bin"));

export function readInstall(layout) {
  try {
    const record = JSON.parse(fs.readFileSync(appPaths(layout).installFile, "utf8"));
    return record !== null && typeof record === "object" && !Array.isArray(record) ? record : null;
  } catch {
    return null;
  }
}

/** Merges `patch` into install.json (0600 in a 0700 config dir, by atomic rename). Returns the record. */
export function writeInstall(layout, patch) {
  const { configDir, installFile } = appPaths(layout);
  fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
  ensureStateMarker(layout.root);
  fs.chmodSync(configDir, 0o700);
  const next = { ...(readInstall(layout) ?? {}), ...patch };
  const tmp = `${installFile}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, installFile);
  return next;
}

const sha256 = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

/** Files under `dir` whose sha256 differs from its SHA256SUMS (or that are missing); null when there is no SHA256SUMS. */
export function sumMismatches(dir) {
  let text;
  try {
    text = fs.readFileSync(path.join(dir, SUMS_FILE), "utf8");
  } catch {
    return null;
  }
  const bad = [];
  for (const line of text.split("\n")) {
    const match = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
    if (!match) continue;
    const [, sum, file] = match;
    // Paths in the list stay inside the package (no absolute path, no `..`).
    if (path.isAbsolute(file) || file.split("/").includes("..")) {
      bad.push(file);
      continue;
    }
    const full = path.join(dir, ...file.split("/"));
    try {
      if (sha256(full) !== sum) bad.push(file);
    } catch {
      bad.push(file);
    }
  }
  return bad;
}

const readVersion = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")).version ?? null;
  } catch {
    return null;
  }
};

/**
 * Where a launcher at `appDir` takes the pinned server from: its own node_modules, and the
 * node_modules it sits in (npx's and npm's flat layout). Never Node's wider search path: not
 * NODE_PATH (inside another app's terminal it can point at that app's own runtime), not a
 * node_modules further up (/tmp/node_modules).
 */
export function serverSearchDirs(appDir) {
  const dirs = [path.join(appDir, "node_modules")];
  if (path.basename(path.dirname(appDir)) === "node_modules") dirs.push(path.dirname(appDir));
  return dirs;
}

const packageDirIn = (dirs, name) =>
  dirs.map((dir) => path.join(dir, ...name.split("/"))).find((dir) => {
    try {
      return fs.statSync(dir).isDirectory() && fs.statSync(path.join(dir, "package.json")).isFile();
    } catch {
      return false;
    }
  }) ?? null;

/** The pinned server package's dir for a launcher at `appDir` (serverSearchDirs only), or null. */
export const findServerPackage = (appDir) => packageDirIn(serverSearchDirs(appDir), "t3");

/** The server's platform package (its optional dependency: inside it, else beside it), or null. */
export const findPlatformPackage = (appDir, serverDir, { platform = process.platform, arch = process.arch } = {}) =>
  packageDirIn([path.join(serverDir, "node_modules"), ...serverSearchDirs(appDir)], `@t3code/t3-${platform}-${arch}`);

/** The dir npm installed a launcher at `appDir` into (npx's `_npx/<hash>`, an `npm i` prefix), or null. */
export const npmInstallRoot = (appDir) => (path.basename(path.dirname(appDir)) === "node_modules" ? path.dirname(path.dirname(appDir)) : null);

/**
 * Why the server's platform package is missing, in one line. Inside npm's layout it is almost
 * always npm 11 itself (QA v0.5 bug 4): the linux platform package bundles both the glibc and the
 * musl build of a binary (`@ff-labs/fff-bin-linux-x64-gnu`, `-musl`) as plain dependencies. A fresh
 * install never checks bundled packages; installing over an existing tree (a second `npx` of the
 * same package reuses its `_npx/<hash>` dir) npm checks their os, cpu and libc, one of the two
 * fails, and npm drops the optional package that depends on it, platform package and all. Another
 * `npm install` there keeps it dropped; a fresh dir doesn't.
 */
export function missingPlatformMessage(appDir, { platform = process.platform, arch = process.arch, otherwise = "reinstall OpenBots" } = {}) {
  const missing = `the chat server for this platform (${platform}-${arch}) is missing next to ${appDir}`;
  const root = npmInstallRoot(appDir);
  if (root === null) return `${missing}; ${otherwise}`;
  // Only npx's own cache dir is ours to name for removal: it holds nothing but this package. Any
  // other npm root (a global prefix's lib, an nvm version, a project) holds other things too.
  if (path.basename(path.dirname(root)) === "_npx") {
    return `${missing}: npm removes it when it installs over an earlier copy (a second npx run does). Remove ${root} and run the same npx command again`;
  }
  const global = path.basename(root) === "lib";
  const reinstall = global ? "`npm uninstall -g openbots`, then `npm install -g openbots` (or the tarball you installed)" : `in ${root}: \`npm uninstall openbots\`, then \`npm install openbots\` (or the tarball you installed)`;
  return `${missing} (npm skips it with --omit=optional, and may drop it when it installs over an earlier copy); reinstall OpenBots ${reinstall}, without --omit=optional`;
}

/** Both, or an error that says what is missing in OpenBots' words. */
export function serverPackageDirs(appDir, { platform = process.platform, arch = process.arch } = {}) {
  const t3 = findServerPackage(appDir);
  if (t3 === null) throw new Error(`the chat server package is missing next to ${appDir}; reinstall OpenBots`);
  const platformDir = findPlatformPackage(appDir, t3, { platform, arch });
  if (platformDir === null) throw new Error(missingPlatformMessage(appDir, { platform, arch }));
  return { t3, platformDir, platformName: `@t3code/t3-${platform}-${arch}` };
}

/** Makes a finished version read-only (Bots never write the launcher's code; uninstall makes it writable again). */
export function setTreeWritable(dir, writable) {
  const walk = (target) => {
    let stat;
    try {
      stat = fs.lstatSync(target);
    } catch {
      return;
    }
    if (stat.isSymbolicLink()) return;
    if (stat.isDirectory()) {
      if (writable) fs.chmodSync(target, (stat.mode & 0o777) | 0o700);
      for (const name of fs.readdirSync(target)) walk(path.join(target, name));
      if (!writable) fs.chmodSync(target, stat.mode & 0o555);
    } else if (stat.isFile()) {
      fs.chmodSync(target, writable ? (stat.mode & 0o777) | 0o200 : stat.mode & 0o555);
    }
  };
  walk(dir);
}

/** Removes a version dir (or anything under the app root) that setTreeWritable made read-only. */
export function removeTree(dir) {
  if (!fs.existsSync(dir)) return;
  setTreeWritable(dir, true);
  fs.rmSync(dir, { recursive: true, force: true });
}

/**
 * Installs the package at `sourceDir` (the running launcher: npx's copy, npm's, or a version
 * already installed) as `<versions>/<version>`. Skips when that version is complete. Otherwise, in
 * a staging dir beside it: the payload, SHA256SUMS checked, the exact server package and its
 * platform package copied from where the launcher found them (no second `npm install` on top of a
 * tree: FOUNDATION §4), `--version` run, `.install-complete` written, made read-only, renamed into
 * place. Returns `{ changed, dir, version }`.
 */
export function installVersion(layout, { sourceDir, version, pin, log = () => {}, platform = process.platform, arch = process.arch }) {
  if (!isReleaseVersion(version)) throw new Error(`${JSON.stringify(version)} isn't a release version (like 0.4.1 or 0.4.1-rc.1)`);
  const { appRoot, versionsDir } = appPaths(layout);
  for (const dir of [appRoot, versionsDir]) refuseLink(dir);
  const target = path.join(versionsDir, version);
  refuseLink(target);
  const complete = path.join(target, COMPLETE_FILE);
  if (path.resolve(sourceDir) === path.resolve(target) || (isPlainFile(complete) && fs.readFileSync(complete, "utf8").trim() === version)) {
    return { changed: false, dir: target, version };
  }
  // Nothing of a package may be a link: a copy would follow it out of the package.
  const link = PAYLOAD.map((entry) => firstLink(path.join(sourceDir, entry))).find(Boolean);
  if (link) throw new Error(`the package holds a symbolic link (${path.relative(sourceDir, link)}); nothing was installed`);
  fs.mkdirSync(versionsDir, { recursive: true, mode: 0o700 });
  const staging = fs.mkdtempSync(path.join(versionsDir, ".staging-"));
  try {
    for (const entry of PAYLOAD) {
      const from = path.join(sourceDir, entry);
      if (fs.existsSync(from)) fs.cpSync(from, path.join(staging, entry), { recursive: true });
    }
    const bad = sumMismatches(staging);
    if (bad === null) throw new Error(`${sourceDir} has no ${SUMS_FILE}: not a release package (a checkout runs from the checkout)`);
    if (bad.length > 0) throw new Error(`${bad.length} file(s) of the package differ from its ${SUMS_FILE} (${bad.slice(0, 3).join(", ")}): the download is damaged; nothing was installed`);
    const server = serverPackageDirs(sourceDir, { platform, arch });
    for (const [from, name] of [[server.t3, "t3"], [server.platformDir, server.platformName]]) {
      const to = path.join(staging, "node_modules", ...name.split("/"));
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true });
      const found = readVersion(path.join(to, "package.json"));
      if (pin && found !== pin) throw new Error(`the chat server package next to it is ${found ?? "missing"}, this release pins ${pin}; reinstall OpenBots`);
    }
    const check = spawnSync(process.execPath, [path.join(staging, "bin", "openbots.mjs"), "--version"], { encoding: "utf8", env: { ...process.env, OPEN_BOTS_DEV: "0" } });
    if (check.status !== 0 || !check.stdout.includes(version)) throw new Error(`the installed launcher does not run: ${(check.stderr || check.stdout).trim().slice(0, 300)}`);
    fs.writeFileSync(path.join(staging, COMPLETE_FILE), `${version}\n`);
    setTreeWritable(staging, false);
    if (fs.existsSync(target)) removeTree(target); // an incomplete earlier try
    fs.chmodSync(staging, 0o755);
    fs.renameSync(staging, target);
    fs.chmodSync(target, 0o555);
    log(`installed OpenBots ${version} into ${target}`);
    return { changed: true, dir: target, version };
  } catch (error) {
    removeTree(staging);
    throw error;
  }
}

/** A strict release version (semver): it names a dir, so nothing in it can climb out of `versions/`. */
export const isReleaseVersion = (version) => typeof version === "string" && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/.test(version) && version.length <= 64;

function refuseLink(target) {
  try {
    if (fs.lstatSync(target).isSymbolicLink()) throw new Error(`${target} is a symbolic link; refusing to install through it`);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

const isPlainFile = (file) => {
  try {
    return fs.lstatSync(file).isFile();
  } catch {
    return false;
  }
};

/** The first symbolic link at or under `target` (absent: none), else null. */
export function firstLink(target) {
  let stat;
  try {
    stat = fs.lstatSync(target);
  } catch {
    return null;
  }
  if (stat.isSymbolicLink()) return target;
  if (!stat.isDirectory()) return null;
  for (const name of fs.readdirSync(target)) {
    const found = firstLink(path.join(target, name));
    if (found) return found;
  }
  return null;
}

/** The version `current` points at, or null. */
export function currentVersion(layout) {
  try {
    return path.basename(fs.readlinkSync(appPaths(layout).current));
  } catch {
    return null;
  }
}

/** Points `current` at `version` (a new link renamed over the old one). Returns the version it pointed at before. */
export function switchCurrent(layout, version) {
  const { current, versionsDir } = appPaths(layout);
  const before = currentVersion(layout);
  if (before === version) return before;
  if (!isReleaseVersion(version)) throw new Error(`${JSON.stringify(version)} isn't a release version`);
  refuseLink(path.join(versionsDir, version));
  if (!isPlainFile(path.join(versionsDir, version, COMPLETE_FILE))) throw new Error(`OpenBots ${version} is not installed in ${versionsDir}`);
  const tmp = `${current}.tmp-${process.pid}`;
  fs.rmSync(tmp, { force: true });
  fs.symlinkSync(path.join("versions", version), tmp);
  fs.renameSync(tmp, current);
  return before;
}

/** Removes every installed version but `keep` (and half-made staging dirs). Returns the names removed. */
export function pruneVersions(layout, keep) {
  const { versionsDir } = appPaths(layout);
  if (!fs.existsSync(versionsDir)) return [];
  const removed = [];
  for (const name of fs.readdirSync(versionsDir)) {
    if (keep.includes(name)) continue;
    removeTree(path.join(versionsDir, name));
    removed.push(name);
  }
  return removed;
}

/** A word for sh, single-quoted. */
export const shQuote = (value) => `'${String(value).replaceAll("'", "'\\''")}'`;

/** The command's text: this Node (else the `node` on PATH), the install's current launcher, this state dir by default. */
export function shimText({ nodePath, launcher, root }) {
  return [
    "#!/bin/sh",
    SHIM_MARKER,
    "# `openbots uninstall` removes it",
    `node=${shQuote(nodePath)}`,
    '[ -x "$node" ] || node=node',
    `[ -n "\${OPEN_BOTS_HOME:-}" ] || OPEN_BOTS_HOME=${shQuote(root)}`,
    "export OPEN_BOTS_HOME",
    `exec "$node" ${shQuote(launcher)} "$@"`,
    "",
  ].join("\n");
}

/** Who wrote the file at `file`: "setup", "checkout" (install-cli), "other", or null (none there). */
export function shimOwner(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") {
      try {
        fs.lstatSync(file);
        return "other"; // a dangling link
      } catch {
        return null;
      }
    }
    return "other";
  }
  if (text.includes(SHIM_MARKER)) return "setup";
  if (text.includes(CHECKOUT_SHIM_MARKER)) return "checkout";
  return "other";
}

/**
 * Writes `<binDir>/openbots` unless a file it didn't write is there (the checkout's install-cli
 * shim or anything else; `force` replaces it). `{ file, changed, conflict }`; `conflict` names the
 * owner of a file left alone.
 */
export function writeShim(binDir, options, { force = false } = {}) {
  const file = path.join(binDir, "openbots");
  const text = shimText(options);
  const owner = shimOwner(file);
  if (owner !== null && owner !== "setup" && !force) return { file, changed: false, conflict: owner };
  if (owner === "setup" && fs.readFileSync(file, "utf8") === text) return { file, changed: false, conflict: null };
  fs.mkdirSync(binDir, { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text, { mode: 0o755 });
  fs.chmodSync(tmp, 0o755);
  fs.renameSync(tmp, file);
  return { file, changed: true, conflict: null };
}

/** Removes the command if setup wrote it. True when removed. */
export function removeShim(file) {
  if (shimOwner(file) !== "setup") return false;
  fs.rmSync(file, { force: true });
  return true;
}

/** `dir` is on PATH. */
export const onPath = (dir, pathValue = process.env.PATH ?? "") => pathValue.split(path.delimiter).some((entry) => entry !== "" && path.resolve(entry) === path.resolve(dir));
