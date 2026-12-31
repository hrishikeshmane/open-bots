// `openbots update [<version> | <release .tgz, folder or https URL> --sha256 <its sha256>] [--yes]`
// (docs/design/install-v04.md §3.7), with the UX of
// T3's `t3 update` (vendor/t3code/apps/server/src/cli/update.ts: say what a restart interrupts,
// ask before it, `--yes` for scripts, "not a terminal" keeps the running version) copied as a
// pattern: `t3 update` manages T3's own versions in ~/.t3, and the server pin moves only inside an
// OpenBots release (the lockstep), so update never calls it.
//
// With no argument it finds the newest release on GitHub (`resolveRelease`: newer than the
// installed version; stable releases only while that is stable), with a version exactly that one
// (older ones too: how a person goes back), and checks its tarball against the release's
// SHA256SUMS; T3's `t3 update` (apps/server/src/cli/update.ts resolveNewestVersion) is the pattern.
// The release (that tarball, or a tarball, an unpacked folder or an https URL checked against
// `--sha256`) is checked (its own SHA256SUMS), its pinned server is downloaded and checked against the
// sha256 in its t3-pin.json and installed as a runtime (runtime.mjs installServerRuntime; keyed by
// server version, so the running one is untouched), the release is installed beside the current one
// (install.mjs: `--version`), its own `setup --check` runs, and only then `current` switches,
// OpenBots restarts on it, and if it isn't up in time (chatsWords.mjs startWait) `current` goes back and the previous
// version starts again on its own runtime: a rollback downloads nothing (docs/hld/t3-runtime-fetch.md).
// Two versions are kept, and the runtimes they pin.
import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { dropOrder, goingBack, orderRestore, readCopy, refusesNewer, roomFor } from "./chatsCopy.mjs";
import { refusalWords, timeWords } from "./chatsWords.mjs";
import { childReason } from "./childReason.mjs";
import { downloadFetch, rethrowWithProxyNote } from "./downloadFetch.mjs";
import { PAYLOAD, SUMS_FILE, appPaths, archiveServerPin, currentVersion, firstLink, installedServerVersions, installVersion, isReleaseVersion, newerVersion, pruneVersions, readInstall, removeTree, sumMismatches, switchCurrent, writeInstall } from "./install.mjs";
import { pruneUnpinnedRuntimes } from "./runtime.mjs";
import { serverArchivePin, serverVersion } from "./serverFetch.mjs";
import { StatusError } from "./statusWords.mjs";

export const UPDATE_HEALTHY_MS = 120_000;
export const RESTART_WARNING = "Restarting stops replies that are in progress and reconnects phones and browsers.";

/** Where releases are published (the installer, install.sh, reads the same). */
export const RELEASE_REPO = "hrishikeshmane/open-bots";
/** Tests only: a copy of the release site on this computer, `http://127.0.0.1:<port>` and nothing else. */
export const RELEASE_TEST_BASE_ENV = "OPEN_BOTS_RELEASE_TEST_BASE_URL";
export const INSTALL_COMMAND = `curl -fsSL https://raw.githubusercontent.com/${RELEASE_REPO}/main/install.sh | sh`;
const LOOPBACK_BASE = /^http:\/\/127\.0\.0\.1:[0-9]+$/;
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
export async function fetchRelease(spec, { sha256: expected, run = spawnSync, tmpRoot = os.tmpdir(), download = downloadFetch, loopbackBase = null, expectedFrom = "the --sha256 given" } = {}) {
  if (!spec) throw new Error("name the release: `openbots update` (the newest), `openbots update <version>`, or a release .tgz, its unpacked folder or an https URL with --sha256");
  // http only from the test copy of the release site the caller checked (releaseSource), never from a typed URL.
  const remote = /^https:\/\//.test(spec) || (loopbackBase !== null && LOOPBACK_BASE.test(loopbackBase) && spec.startsWith(`${loopbackBase}/`));
  if (/^[a-z]+:\/\//i.test(spec) && !remote) throw new Error("a release URL must be https://");
  if (!remote && !/\.(tgz|tar\.gz)$/.test(spec) && !fs.existsSync(path.join(path.resolve(spec), "package.json"))) {
    throw new Error(`${spec} is neither a release version, a release tarball (.tgz), an unpacked release folder, nor an https URL`);
  }
  if (!SHA256.test(String(expected ?? ""))) throw new Error("pass --sha256 <the release's sha256>: OpenBots installs a release only after checking it (`npm run pack` prints a tarball's)");
  const work = fs.mkdtempSync(path.join(tmpRoot, "openbots-update-"));
  const cleanup = () => removeTree(work);
  try {
    const unpacked = path.join(work, "unpacked");
    fs.mkdirSync(unpacked);
    let dir;
    if (!remote && !/\.(tgz|tar\.gz)$/.test(spec)) {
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
      if (remote) {
        const response = await download(spec, { redirect: "follow", signal: AbortSignal.timeout(10 * 60_000) });
        if (!response.ok) throw new Error(`${spec} answered ${response.status}`);
        // A redirect may not leave https (GitHub sends the file from its own https host).
        if (typeof response.url === "string" && response.url !== "" && !response.url.startsWith("https://") && !(loopbackBase !== null && response.url.startsWith(`${loopbackBase}/`))) throw new Error(`${spec} was redirected away from https; nothing was installed`);
        const body = Buffer.from(await response.arrayBuffer());
        if (body.length > MAX_RELEASE_BYTES) throw new Error(`${spec} is larger than a release can be`);
        tarball = path.join(work, "release.tgz");
        fs.writeFileSync(tarball, body, { mode: 0o600 });
      } else {
        tarball = path.resolve(spec);
        if (!fs.existsSync(tarball)) throw new Error(`no such file: ${tarball}`);
      }
      const actual = sha256File(tarball);
      if (actual !== expected) {
        const mismatch = new StatusError("HASH_MISMATCH", `the release's sha256 is ${actual}, not ${expectedFrom}; nothing was installed`);
        if (remote) rethrowWithProxyNote(mismatch, spec);
        throw mismatch;
      }
      // Its own empty dir: an archive's contents are data until checked.
      const untar = run("tar", ["-xzf", tarball, "-C", unpacked, "--no-same-owner", "--no-same-permissions"], { encoding: "utf8" });
      if (untar.status !== 0) throw new Error(`tar failed: ${childReason("tar", untar)}`);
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
 * Where releases come from: GitHub over https (`web` its pages and downloads, `api` its release
 * list), or, for tests, `$OPEN_BOTS_RELEASE_TEST_BASE_URL` (exactly `http://127.0.0.1:<port>`;
 * anything else is refused, BAD_SETTING), whose shapes mirror GitHub's (`<base>/api/releases`).
 * `{ web, api, loopbackBase }`, `loopbackBase` the test base or null.
 */
export function releaseSource(env = process.env) {
  const base = env[RELEASE_TEST_BASE_ENV];
  if (base === undefined || base === "") return { web: `https://github.com/${RELEASE_REPO}`, api: `https://api.github.com/repos/${RELEASE_REPO}`, loopbackBase: null };
  if (!LOOPBACK_BASE.test(base)) throw new StatusError("BAD_SETTING", `${RELEASE_TEST_BASE_ENV} must be http://127.0.0.1:<port> (a test copy of the release site on this computer), not ${JSON.stringify(base)}; unset it to update from GitHub`);
  return { web: base, api: `${base}/api`, loopbackBase: base };
}

/** A version as a person types it for `openbots update <version>` (`0.6.1` or `v0.6.1`), else null. */
export function versionSpec(spec) {
  if (typeof spec !== "string") return null;
  const version = spec.replace(/^v/, "");
  return /^v?\d/.test(spec) && isReleaseVersion(version) ? version : null;
}

/**
 * The release `openbots update` moves to from `installed`, out of GitHub's release list (newest
 * first): not a draft, tagged `v<version>`, newer than `installed`, the highest of those; only
 * stable ones while `installed` is stable (a prerelease install takes any). null: nothing newer.
 */
export function pickRelease(releases, installed) {
  const newest = newestRelease(releases, installed);
  return newest !== null && newerVersion(newest, installed) ? newest : null;
}

/** The highest release `installed` could move to, newer or not (pickRelease's rules), or null when there is none at all. */
export function newestRelease(releases, installed) {
  const stableOnly = !String(installed).includes("-");
  let best = null;
  for (const release of Array.isArray(releases) ? releases : []) {
    if (release === null || typeof release !== "object" || release.draft !== false || typeof release.tag_name !== "string" || !release.tag_name.startsWith("v")) continue;
    const version = release.tag_name.slice(1);
    if (!isReleaseVersion(version)) continue;
    if (stableOnly && (release.prerelease !== false || version.includes("-"))) continue;
    if (best === null || newerVersion(version, best)) best = version;
  }
  return best;
}

/**
 * What `openbots update` says when there is nothing to update (resolveRelease's `{ version: null,
 * newest }`), true in each case: no release at all yet (as install.sh says it), the installed one is
 * the newest, or the installed one is newer than every release (a build of its own).
 */
export function nothingToUpdateWords(installed, newest, web) {
  const kind = String(installed).includes("-") ? "release" : "stable release";
  if (newest === null || newest === undefined) return `there is no OpenBots ${kind} yet (see ${web}/releases): OpenBots ${installed} stays, nothing to update`;
  if (newest === installed) return `OpenBots ${installed} is the newest ${kind}: nothing to update`;
  return `OpenBots ${installed} is newer than the newest ${kind}, ${newest}: nothing to update`;
}

const getJson = async (download, url, what) => {
  let response;
  try {
    response = await download(url, { headers: { Accept: "application/json" }, redirect: "follow", signal: AbortSignal.timeout(60_000) });
  } catch (error) {
    throw new Error(`couldn't reach ${new URL(url).host} for ${what} (${error?.proxied ? error.message : (error?.cause?.code ?? error?.message ?? error)}): check the connection, then run \`openbots update\` again`);
  }
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${new URL(url).host} answered HTTP ${response.status} for ${what}${response.status === 403 || response.status === 429 ? " (GitHub limits how often one address may ask: wait a while, or name the version: `openbots update <version>`)" : ""}`);
  try {
    return JSON.parse(await response.text());
  } catch {
    throw new Error(`${what} from ${new URL(url).host} isn't JSON`);
  }
};

/**
 * The versions the repository's releases feed names (`<web>/releases.atom`: Atom, no API quota),
 * highest first: links to this repository's own release pages whose tag is a release version. Names
 * only: the feed also names a bare tag and a release that is still a draft (releaseThere).
 */
export function feedVersions(text, web) {
  const page = `${web}/releases/tag/v`;
  const versions = [...String(text).matchAll(/^\s*<link rel="alternate" type="text\/html" href="([^"]*)"\/>\s*$/gm)]
    .map((match) => match[1])
    .filter((href) => href.startsWith(page) && isReleaseVersion(href.slice(page.length)))
    .map((href) => href.slice(page.length));
  return [...new Set(versions)].toSorted((a, b) => (newerVersion(a, b) ? -1 : newerVersion(b, a) ? 1 : 0));
}

/** Whether release `version` is there with the package: its SHA256SUMS lists the tarball and the tarball is there. False when one isn't; throws when GitHub doesn't say. */
async function releaseThere(download, web, version) {
  const base = `${web}/releases/download/v${version}`;
  const name = `openbots-${version}.tgz`;
  const ask = async (file, method) => {
    const response = await download(`${base}/${file}`, { method, redirect: "follow", signal: AbortSignal.timeout(60_000) });
    if (!response.ok && response.status !== 404) throw new Error(`HTTP ${response.status}`);
    return response;
  };
  if (listedSum(await (await ask("SHA256SUMS", "GET")).text(), name) === null) return false; // a 404's page lists nothing
  return (await ask(name, "HEAD")).ok;
}

/**
 * The newest version `installed` (a prerelease) could move to by the feed, or the newest there is
 * when none is newer; null when the feed names nothing or GitHub doesn't say.
 */
async function newestByFeed(download, web, installed) {
  try {
    const response = await download(`${web}/releases.atom`, { headers: { Accept: "application/atom+xml" }, redirect: "follow", signal: AbortSignal.timeout(60_000) });
    if (!response.ok) return null;
    for (const version of feedVersions(await response.text(), web)) {
      if (!newerVersion(version, installed) || (await releaseThere(download, web, version))) return version;
    }
  } catch {
    // The caller says why the list didn't answer.
  }
  return null;
}

/** The sha256 a SHA256SUMS text lists for `name` (`<64 hex>  <name>`, or ` *<name>`), else null. */
export function listedSum(text, name) {
  for (const line of String(text).split("\n")) {
    const match = /^([0-9a-f]{64}) [ *](.+)$/.exec(line.trim() === "" ? "" : line.replace(/\r$/, ""));
    if (match && match[2] === name) return match[1];
  }
  return null;
}

/**
 * The release `openbots update [spec]` installs, from `releaseSource(env)`: `spec` a version (that
 * release), or nothing (the newest one `pickRelease` allows; GitHub's newest stable, by its
 * `releases/latest`, when the list doesn't answer and `installed` is stable; the feed's, when the
 * list doesn't answer and `installed` is a prerelease). Its tarball's sha256
 * comes from the release's SHA256SUMS, so the tarball is checked before anything of it runs
 * (a missing line is refused: HASH_MISMATCH).
 * `{ version: null, newest }` (nothing newer; `newest`: the newest release there is, or null for
 * none at all), else `{ version, url, sha256, loopbackBase }`.
 */
export async function resolveRelease({ spec = null, installed, env = process.env, download = downloadFetch }) {
  const source = releaseSource(env);
  let version = versionSpec(spec);
  if (version === null) {
    let newest;
    try {
      newest = newestRelease(await getJson(download, `${source.api}/releases?per_page=30`, "the release list"), installed);
    } catch (error) {
      if (String(installed).includes("-")) {
        // A prerelease install: when the API doesn't answer this address, the feed names the versions.
        // The release it leads to is checked like any other.
        newest = await newestByFeed(download, source.web, installed);
        if (newest === null) throw error.message.includes("`openbots update <version>`") ? error : new Error(`${error.message}, or name the version: \`openbots update <version>\``);
      } else {
        // A stable install: GitHub's own page for its newest stable release, which no API quota limits.
        const latest = await getJson(download, `${source.web}/releases/latest`, "the newest release");
        const tag = typeof latest?.tag_name === "string" ? latest.tag_name.replace(/^v/, "") : null;
        newest = tag !== null && isReleaseVersion(tag) && !tag.includes("-") ? tag : null;
      }
    }
    if (newest === null || !newerVersion(newest, installed)) return { version: null, newest };
    version = newest;
  }
  const base = `${source.web}/releases/download/v${version}`;
  const name = `openbots-${version}.tgz`;
  let response;
  try {
    response = await download(`${base}/SHA256SUMS`, { redirect: "follow", signal: AbortSignal.timeout(60_000) });
  } catch (error) {
    throw new Error(`couldn't reach ${new URL(base).host} for OpenBots ${version}'s SHA256SUMS (${error?.proxied ? error.message : (error?.cause?.code ?? error?.message ?? error)}): check the connection, then run \`openbots update\` again`);
  }
  if (response.status === 404) throw new Error(`OpenBots ${version} has no release (the releases are on ${source.web}/releases)`);
  if (!response.ok) throw new Error(`${new URL(base).host} answered HTTP ${response.status} for OpenBots ${version}'s SHA256SUMS`);
  const sha256 = listedSum(await response.text(), name);
  if (sha256 === null) rethrowWithProxyNote(new StatusError("HASH_MISMATCH", `OpenBots ${version}'s SHA256SUMS lists no ${name}, so it can't be checked; nothing was installed`), `${base}/SHA256SUMS`, env);
  return { version, url: `${base}/${name}`, sha256, loopbackBase: source.loopbackBase };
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

/** The chat server's version a release's pin names, or null. */
const serverOf = (pin) => (typeof pin?.tag === "string" ? serverVersion(pin.tag) : null);

/**
 * The update itself, its steps injected (tests drive it): `fetch()`, `install(release)` (the
 * server's runtime and the release; it may be async),
 * `check(version)` (the new version's `setup --check`), `restart(version)`, `healthy(version, ms)`,
 * (`restart` answers the pid of what ran before when it could not be stopped, else null: then `from` stays current and nothing is pruned.)
 * `mayRestore(words)` (going back means the chats go back too: asked first, never taken from `--yes`),
 * `confirm()`, `runningVersion()` (the installed version the running supervisor is, else null). Returns `{ outcome: "current" | "refused" | "switched" | "updated" | "rolled-back", from, to }` (`refused`: the same version with other files).
 */
export async function runUpdate({ layout, say, fetch, install, check, restart, healthy, confirm, running, runningVersion = () => null, mayRestore = async () => false }) {
  const from = currentVersion(layout);
  if (from === null) throw new Error(`nothing is installed to update: install OpenBots first (\`${INSTALL_COMMAND}\`)`);
  const release = await fetch();
  let chatsGoBack = false;
  const server = serverOf(release.serverPin);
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
    if (server !== null) {
      const back = goingBack(layout, server);
      if (!back.opens && back.copy === null && back.problem !== null) throw new StatusError("CHATS_UNREADABLE", `your chats' database can't be read (${back.problem}), and OpenBots ${release.version} might change it: ${from} stays current`);
      if (!back.opens && back.copy === null) throw new StatusError("CHATS_TOO_NEW", `OpenBots ${release.version} can't open your chats, which a newer one changed, and there is no copy of them from before: ${from} stays current`);
      chatsGoBack = !back.opens;
      if (chatsGoBack && !(await mayRestore(`${back.problem === null ? `OpenBots ${release.version} can't open your chats as they are now` : `your chats' database can't be read (${back.problem})`}. Going back to it puts back the copy from ${timeWords(back.copy.at)}: every message, routine and sign-in since then is lost to it (the newer chats are kept in a folder beside them).`))) return { outcome: "refused", from, to: from };
      const room = roomFor(layout, server);
      if (room?.ok === false) throw new StatusError("DISK_FULL", `${refusalWords(layout, release.version).noRoom(room)}. ${from} stays current`);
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
  if (chatsGoBack) orderRestore(layout, server);
  switchCurrent(layout, to);
  writeInstall(layout, { version: to, previous: from, updatedAt: new Date().toISOString() });
  if (!wasRunning || !restartNow) {
    say(wasRunning ? `OpenBots ${from} -> ${to}: ${to} is current; ${from} keeps running until \`openbots restart\`` : `OpenBots ${from} -> ${to}: ${to} is current; \`openbots start\` runs it`);
    prune(layout, [to, from], runningVersion);
    return { outcome: "switched", from, to };
  }
  const stuck = await restart(to);
  if (stuck !== null) {
    switchCurrent(layout, from);
    writeInstall(layout, { version: from, previous: to });
    dropOrder(layout);
    throw Object.assign(new Error(`OpenBots ${from} (pid ${stuck}) did not stop: it still runs, so it was not updated. ${from} stays current; ${to} is installed beside it`), { word: "SERVER_NOT_STOPPED" });
  }
  if (await healthy(to, UPDATE_HEALTHY_MS)) {
    prune(layout, [to, from], runningVersion);
    say(`OpenBots ${from} -> ${to}: ${to} is up (${from} is kept for a rollback)`);
    return { outcome: "updated", from, to };
  }
  say(`OpenBots ${to} didn't come up in time: going back to ${from}`);
  // Its start puts the copy back only if it can't open what the newer one left.
  const before = serverOf(archiveServerPin(path.join(appPaths(layout).versionsDir, from)));
  if (before !== null && refusesNewer(before) && readCopy(layout) !== null) orderRestore(layout, before);
  switchCurrent(layout, from);
  writeInstall(layout, { version: from, previous: to, rolledBackAt: new Date().toISOString() });
  const stays = await restart(from);
  if (stays !== null) throw Object.assign(new Error(`OpenBots ${to} (pid ${stays}) did not stop: it still runs, so ${from} was not started again. ${from} is the current version`), { word: "SERVER_NOT_STOPPED" });
  const back = await healthy(from, UPDATE_HEALTHY_MS);
  say(back ? `OpenBots ${from} is running again (${to} didn't come up)` : `OpenBots ${from} didn't come back either (nor did ${to}): see \`openbots logs --service\``);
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

/**
 * What `status` and `start` say of the version that runs. After an update that wasn't restarted into,
 * the version asked (`version`) is not the one the supervisor `pid` is: `runs` names the one that is, and `next` what to do.
 */
export function versionThatRuns(layout, pid, version) {
  const runs = supervisorVersion(layout, pid) ?? version;
  return { runs, next: runs === version ? null : `! OpenBots ${version} is installed but not running yet: \`openbots restart\` switches to it (it stops replies in progress)` };
}

export { installVersion, readInstall };
