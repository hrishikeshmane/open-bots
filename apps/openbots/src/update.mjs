// `openbots update <release .tgz, folder or https URL> --sha256 <its sha256> [--yes]`
// (docs/design/install-v04.md §3.7), with the UX of
// T3's `t3 update` (vendor/t3code/apps/server/src/cli/update.ts: say what a restart interrupts,
// ask before it, `--yes` for scripts, "not a terminal" keeps the running version) copied as a
// pattern: `t3 update` manages T3's own versions in ~/.t3, and the server pin moves only inside an
// OpenBots release (the lockstep), so update never calls it.
//
// The release (a tarball, an unpacked folder or an https URL, checked against `--sha256`; a version
// from npm is refused until the package is published, REGISTRY_REFUSAL) is checked (SHA256SUMS), its pinned server is downloaded and checked against the
// sha256 in its t3-pin.json and installed as a runtime (runtime.mjs installServerRuntime; keyed by
// server version, so the running one is untouched), the release is installed beside the current one
// (install.mjs: `--version`), its own `setup --check` runs, and only then `current` switches,
// OpenBots restarts on it, and if it isn't up within 2 minutes `current` goes back and the previous
// version starts again on its own runtime: a rollback downloads nothing (docs/hld/t3-runtime-fetch.md).
// Two versions are kept, and the runtimes they pin.
import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { PAYLOAD, SUMS_FILE, appPaths, archiveServerPin, currentVersion, firstLink, installedServerVersions, installVersion, isReleaseVersion, pruneVersions, readInstall, removeTree, sumMismatches, switchCurrent, writeInstall } from "./install.mjs";
import { pruneUnpinnedRuntimes } from "./runtime.mjs";
import { serverArchivePin } from "./serverFetch.mjs";
import { StatusError } from "./statusWords.mjs";

export const UPDATE_HEALTHY_MS = 120_000;
export const RESTART_WARNING = "Restarting stops replies that are in progress and reconnects phones and browsers.";

/** Until the npm package is published and a verified source is configured, updates come from a file or a pinned URL only. */
export const REGISTRY_REFUSAL =
  "Updates from npm will be enabled once the package is published. Until then: `openbots update <release .tgz, its unpacked folder, or an https URL> --sha256 <its sha256>` (`npm run pack` prints a tarball's).";
const SHA256 = /^[0-9a-f]{64}$/;
const MAX_RELEASE_BYTES = 256 * 1024 * 1024;

const sha256File = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

/**
 * Fetches and checks the release named by `spec` against `expected` (its sha256), all before any
 * of its code (or npm) runs: an `https://` URL is downloaded, a `.tgz` is checked as it is, a
 * folder (an unpacked release) by the sha256 of its SHA256SUMS. A tarball is unpacked into a new
 * empty dir; no symbolic link may be in it; its package.json must be `openbots` at a strict
 * release version; every file must match its SHA256SUMS, t3-pin.json among them, which must pin the
 * server's release archive (a 0.5 release carried an npm server instead: refused).
 * `{ dir, version, serverPin, cleanup }`, `dir` the package, `serverPin` its t3-pin.json.
 */
export async function fetchRelease(spec, { sha256: expected, run = spawnSync, tmpRoot = os.tmpdir(), download = fetch } = {}) {
  if (!spec) throw new Error(REGISTRY_REFUSAL);
  if (/^[a-z]+:\/\//i.test(spec) && !spec.startsWith("https://")) throw new Error("a release URL must be https://");
  if (!/^https:\/\//.test(spec) && !/\.(tgz|tar\.gz)$/.test(spec) && !fs.existsSync(path.join(path.resolve(spec), "package.json"))) {
    throw new Error(`${spec} is neither a release tarball (.tgz), an unpacked release folder, nor an https URL. ${REGISTRY_REFUSAL}`);
  }
  if (!SHA256.test(String(expected ?? ""))) throw new Error("pass --sha256 <the release's sha256>: OpenBots installs a release only after checking it (`npm run pack` prints a tarball's)");
  const work = fs.mkdtempSync(path.join(tmpRoot, "openbots-update-"));
  const cleanup = () => removeTree(work);
  try {
    const unpacked = path.join(work, "unpacked");
    fs.mkdirSync(unpacked);
    let dir;
    if (!/^https:\/\//.test(spec) && !/\.(tgz|tar\.gz)$/.test(spec)) {
      // An unpacked release: its SHA256SUMS is what the sha256 names; only its payload is copied.
      const source = path.resolve(spec);
      if (sha256File(path.join(source, "SHA256SUMS")) !== expected) throw new StatusError("HASH_MISMATCH", `the SHA256SUMS of ${source} doesn't match --sha256; nothing was installed`);
      dir = path.join(unpacked, "package");
      fs.mkdirSync(dir);
      for (const entry of PAYLOAD) {
        const from = path.join(source, entry);
        if (firstLink(from)) throw new Error(`${source} holds a symbolic link (${path.relative(source, firstLink(from))}); nothing was installed`);
        if (fs.existsSync(from)) fs.cpSync(from, path.join(dir, entry), { recursive: true });
      }
    } else {
      let tarball;
      if (/^https:\/\//.test(spec)) {
        const response = await download(spec, { redirect: "follow", signal: AbortSignal.timeout(10 * 60_000) });
        if (!response.ok) throw new Error(`${spec} answered ${response.status}`);
        const body = Buffer.from(await response.arrayBuffer());
        if (body.length > MAX_RELEASE_BYTES) throw new Error(`${spec} is larger than a release can be`);
        tarball = path.join(work, "release.tgz");
        fs.writeFileSync(tarball, body, { mode: 0o600 });
      } else {
        tarball = path.resolve(spec);
        if (!fs.existsSync(tarball)) throw new Error(`no such file: ${tarball}`);
      }
      const actual = sha256File(tarball);
      if (actual !== expected) throw new StatusError("HASH_MISMATCH", `the release's sha256 is ${actual}, not the --sha256 given; nothing was installed`);
      // Its own empty dir: an archive's contents are data until checked.
      const untar = run("tar", ["-xzf", tarball, "-C", unpacked, "--no-same-owner", "--no-same-permissions"], { encoding: "utf8" });
      if (untar.status !== 0) throw new Error(`tar failed: ${(untar.stderr ?? "").trim().slice(0, 300)}`);
      const link = firstLink(unpacked);
      if (link) throw new Error(`the release holds a symbolic link (${path.relative(unpacked, link)}); nothing was installed`);
      dir = path.join(unpacked, "package");
    }
    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    } catch {
      throw new Error("that isn't an OpenBots release (no package.json)");
    }
    if (manifest?.name !== "openbots") throw new Error("that isn't an OpenBots release");
    if (!isReleaseVersion(manifest.version)) throw new Error(`the release's version ${JSON.stringify(manifest.version)} isn't a release version`);
    const bad = sumMismatches(dir);
    if (bad === null) throw new Error("the release has no SHA256SUMS");
    if (bad.length > 0) throw new Error(`${bad.length} file(s) of the release differ from its SHA256SUMS (${bad.slice(0, 3).join(", ")}); nothing was installed`);
    const serverPin = archiveServerPin(dir);
    if (serverPin === null) throw new Error(`OpenBots ${manifest.version} carries its chat server the old way (0.5 and earlier), which this version can't install; nothing was installed`);
    serverArchivePin(serverPin); // its tag and this platform's archive, checked before anything uses them
    return { dir, version: manifest.version, serverPin, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}

/**
 * Whether a release of the installed version has the installed version's files: the same
 * SHA256SUMS (true when it can't tell: a release without a dir, as tests pass).
 */
function sameFiles(layout, release) {
  if (typeof release.dir !== "string") return true;
  try {
    const installed = fs.readFileSync(path.join(appPaths(layout).versionsDir, release.version, SUMS_FILE));
    return installed.equals(fs.readFileSync(path.join(release.dir, SUMS_FILE)));
  } catch {
    return true;
  }
}

/**
 * The one line for a release that says it is the installed version but whose files differ (a
 * rebuilt dev package, QA v0.5): nothing changes, since a version's folder is never replaced while
 * it may run; a version of its own installs beside it.
 */
export function sameVersionDiffers(version) {
  const [major, minor, patch] = version.split(/[.-]/).map(Number);
  const next = `${major}.${minor}.${patch + 1}-dev.1`;
  return `This release says OpenBots ${version}, the installed version, but its files differ: nothing changed. To install it, pack it under a version of its own (\`npm run pack -- --version ${next}\`) and update to that.`;
}

/**
 * Installed versions pruned to `keep` and the version a supervisor still runs (A runs on while
 * the owner updates to B, then C, without a restart: security review LOW 3), then the runtimes no
 * remaining version pins.
 */
function prune(layout, keep, runningVersion) {
  const live = runningVersion?.() ?? null;
  pruneVersions(layout, [...keep, ...(live !== null && isReleaseVersion(live) ? [live] : [])]);
  pruneUnpinnedRuntimes(layout, installedServerVersions(layout));
}

/**
 * The update itself, its steps injected (tests drive it): `fetch()`, `install(release)` (the
 * server's runtime and the release; it may be async),
 * `check(version)` (the new version's `setup --check`), `restart(version)`, `healthy(version, ms)`,
 * `confirm()`, `runningVersion()` (the installed version the running supervisor is, else null). Returns `{ outcome: "current" | "refused" | "switched" | "updated" | "rolled-back", from, to }` (`refused`: the same version with other files).
 */
export async function runUpdate({ layout, say, fetch, install, check, restart, healthy, confirm, running, runningVersion = () => null }) {
  const from = currentVersion(layout);
  if (from === null) throw new Error("nothing is installed to update: install from the release file first (`npx --yes --package=./openbots-<version>.tgz openbots`)");
  const release = await fetch();
  try {
    if (release.version === from) {
      if (sameFiles(layout, release)) {
        say(`OpenBots ${from} is already the current version`);
        return { outcome: "current", from, to: from };
      }
      // Refused, not a no-op: the CLI exits 1 so a script can tell (QA v0.6).
      say(sameVersionDiffers(from));
      return { outcome: "refused", from, to: from };
    }
    say(`updating OpenBots ${from} -> ${release.version}`);
    await install(release);
    if (!check(release.version)) throw new Error(`OpenBots ${release.version} was installed but its own check failed; ${from} stays current`);
  } finally {
    release.cleanup();
  }
  const to = release.version;
  const wasRunning = running();
  let restartNow = false;
  if (wasRunning) {
    say(RESTART_WARNING);
    restartNow = await confirm();
  }
  switchCurrent(layout, to);
  writeInstall(layout, { version: to, previous: from, updatedAt: new Date().toISOString() });
  if (!wasRunning || !restartNow) {
    say(wasRunning ? `${to} is current; OpenBots keeps running ${from} until \`openbots restart\`` : `${to} is current; \`openbots start\` runs it`);
    prune(layout, [to, from], runningVersion);
    return { outcome: "switched", from, to };
  }
  restart(to);
  if (await healthy(to, UPDATE_HEALTHY_MS)) {
    prune(layout, [to, from], runningVersion);
    say(`OpenBots ${to} is up (${from} is kept for a rollback)`);
    return { outcome: "updated", from, to };
  }
  say(`OpenBots ${to} didn't come up within ${UPDATE_HEALTHY_MS / 60_000} minutes: going back to ${from}`);
  switchCurrent(layout, from);
  writeInstall(layout, { version: from, previous: to, rolledBackAt: new Date().toISOString() });
  restart(from);
  const back = await healthy(from, UPDATE_HEALTHY_MS);
  say(back ? `OpenBots ${from} is running again` : `OpenBots ${from} didn't come back either: see \`openbots logs --service\``);
  return { outcome: "rolled-back", from, to };
}

/** The launcher of version `version` in this install. */
export const versionLauncher = (layout, version) => path.join(appPaths(layout).versionsDir, version, "bin", "openbots.mjs");

/** The installed version a path under `<root>/app/versions/<v>/` belongs to, else null. */
function versionOfPath(layout, file) {
  const versions = `${appPaths(layout).versionsDir}${path.sep}`;
  const real = typeof file === "string" ? file : "";
  if (!real.startsWith(versions)) {
    const marker = `${path.sep}app${path.sep}versions${path.sep}`;
    const at = real.indexOf(marker);
    return at < 0 ? null : real.slice(at + marker.length).split(path.sep)[0] || null;
  }
  return real.slice(versions.length).split(path.sep)[0] || null;
}

/**
 * Which installed version the running supervisor `pid` is: from the app dir it records in
 * run/state.json (every platform), else its argv (Linux). null when it can't tell, which is never
 * read as healthy.
 */
export function supervisorVersion(layout, pid) {
  try {
    const state = JSON.parse(fs.readFileSync(path.join(layout.runDir, "state.json"), "utf8"));
    if (state?.supervisorPid === pid && typeof state.appDir === "string") return versionOfPath(layout, state.appDir);
  } catch {
    // none yet, or another pid's
  }
  try {
    const argv = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0");
    return versionOfPath(layout, argv.find((arg) => arg.endsWith(`${path.sep}supervisor.mjs`)) ?? "");
  } catch {
    return null;
  }
}

export { installVersion, readInstall };
