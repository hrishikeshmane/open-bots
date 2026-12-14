// OpenBots' prebuilt sandbox tools: static bwrap and socat for Linux hosts that have none
// (docs/guide/sandbox-without-root.md). scripts/sandbox-tools/build.mjs builds them in a pinned
// container from pinned sources and writes their provenance (sandbox-tools-build.json). That file
// is SELF-REPORTED (what the build script says it did; it is copied into sandbox-tools.json to
// read, never trusted): the trust root is this release's pin of the binaries' sha256, here.
// `openbots tools install --from <source>` takes them only when every byte matches the pin, then
// records them exactly as `openbots tools record` does (toolsCli.mjs recordTools: <state>/tools/bin,
// sandbox-tools.json), so the launcher's own checks (sandbox.mjs: the sha256 on every probe, the
// bwrap version floor, the namespace and relay trials) apply unchanged.
//
// A source is a local directory, a file:// URL of one, or an https:// URL (each file at
// <url>/bwrap, <url>/socat, <url>/sandbox-tools-build.json; https only, redirects included, size
// capped). The package carries the pinned build itself (`sandbox-tools/linux-<arch>/`: the two
// binaries, the build manifest and its SHA256SUMS, from scripts/sandbox-tools/build.mjs), so
// `tools install` and setup need no download: that dir is the default source (bundledToolsDir),
// checked against the pin exactly like any other. `--from` still names another copy; there is no
// public download host (`url` is null).
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { cacheDir, fetchHttps, fetchPinned } from "./compatFetch.mjs";
import { downloadFetch } from "./downloadFetch.mjs";
import { StatusError } from "./statusWords.mjs";

/** The build's provenance file beside the binaries (scripts/sandbox-tools/build.mjs). */
export const BUILD_MANIFEST = "sandbox-tools-build.json";
const MAX_TOOL_BYTES = 16 * 1024 * 1024;
const MAX_BUILD_MANIFEST_BYTES = 256 * 1024;
/** The pinned builds this package carries, one dir per architecture (`linux-x64`). */
export const BUNDLED_TOOLS_ROOT = fileURLToPath(new URL("../sandbox-tools/", import.meta.url));

/**
 * The prebuilt tools this release takes, per Node architecture. From scripts/sandbox-tools/build.mjs
 * (sources.json: bubblewrap 0.13.1 and socat 1.8.1.3, static-pie against musl in Alpine 3.24.2),
 * built twice in fresh containers with the same bytes. Rebuild and update both pins together.
 */
export const PREBUILT_SANDBOX_TOOLS = Object.freeze({
  x64: Object.freeze({
    url: null,
    tools: Object.freeze({
      bwrap: Object.freeze({ version: "bubblewrap 0.13.1", size: 149928, sha256: "e6761302a3a52ec86d19d789661f25cfed160efc98104675a90019e764ba41e7" }),
      socat: Object.freeze({ version: "socat version 1.8.1.3 on 14 Oct 2026 00:00:00", size: 597240, sha256: "f88ac9b8a508fa8cf1d202c6a2abddaac90ab384492d2a87603a46289536dc63" }),
    }),
    sources: Object.freeze([
      "bubblewrap 0.13.1 (sha256 0e85c8702248b8dd64144f594147553650cdd0e4c951690345faace79c217c4d)",
      "socat 1.8.1.3 (sha256 06602ffd591e98c75b3dc1d66f0f19136cc666b0b2d95caad987d6ab2cb28097)",
    ]),
    builder: "public.ecr.aws/docker/library/alpine:3.24.2@sha256:d56c381f961d307a21b3ca004cf1e3910f106644aefb1f43e654c8a56c4fd395",
  }),
});

const sha256 = (buffer) => crypto.createHash("sha256").update(buffer).digest("hex");

/**
 * The dir of the prebuilt tools this package carries for `arch` on Linux, or null (another OS or
 * architecture, or a package without them). Only a source: what is in it still has to hash to the pin.
 */
export function bundledToolsDir({ arch = process.arch, platform = process.platform, root = BUNDLED_TOOLS_ROOT } = {}) {
  if (platform !== "linux") return null;
  const dir = path.join(root, `linux-${arch}`);
  return fs.existsSync(path.join(dir, "bwrap")) && fs.existsSync(path.join(dir, "socat")) ? dir : null;
}

/**
 * Where `from` points: `{ kind: "dir", dir, label }` (a path, relative to `cwd`, or a file:// URL) or
 * `{ kind: "https", base, label }`. Plain http and other schemes are refused: the pin would still
 * catch other bytes, but nothing should depend on that alone.
 */
export function parseToolsSource(from, { cwd = process.cwd() } = {}) {
  if (typeof from !== "string" || from.trim() === "") throw new Error("no source for the prebuilt tools");
  const text = from.trim();
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(text)?.[1]?.toLowerCase();
  if (scheme === "https") {
    const base = new URL(text.endsWith("/") ? text : `${text}/`);
    if (base.username || base.password) throw new Error("a download URL with a user name or password in it is refused");
    return { kind: "https", base, label: base.href };
  }
  if (scheme === "http") throw new Error(`${text}: plain http is refused; use an https:// URL or a local directory`);
  let dir;
  if (scheme === "file") dir = fileURLToPath(text);
  else if (scheme !== undefined && scheme.length > 1) throw new Error(`${text}: not a directory, a file:// URL or an https:// URL`);
  else dir = path.resolve(cwd, text);
  let stat;
  try {
    stat = fs.statSync(dir);
  } catch (error) {
    throw new Error(`${dir}: ${error.code === "ENOENT" ? "no such directory" : error.message}`);
  }
  if (!stat.isDirectory()) throw new Error(`${dir} is not a directory (it should hold bwrap, socat and ${BUILD_MANIFEST})`);
  return { kind: "dir", dir, label: dir };
}

/** A regular file of at most `max` bytes (links followed), else an Error saying why. */
function readBounded(file, max) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch (error) {
    return new Error(`${file}: ${error.code === "ENOENT" ? "missing" : error.message}`);
  }
  if (!stat.isFile()) return new Error(`${file} is not a regular file`);
  if (stat.size > max) return new Error(`${file} is ${stat.size} bytes, more than the ${max} a prebuilt tool can be`);
  return fs.readFileSync(file);
}

/** The body of `url` (compatFetch's https-only, size-capped fetch), or null when it is not there (404). */
async function fetchBounded(url, max, fetchImpl) {
  const { status, buffer } = await fetchHttps(url, { fetchImpl, maxBytes: max, timeoutMs: 60_000 });
  if (status === 404) return null;
  if (buffer === null) throw new Error(`${url}: HTTP ${status}`);
  return buffer;
}

/**
 * The build manifest's word on the binaries, checked against the pin: `{ manifest, problem }`.
 * It is provenance only (the pin is what is trusted), but a manifest that names other hashes
 * describes other binaries, so that is a problem.
 */
export function checkBuildManifest(buffer, pin) {
  if (buffer === null) return { manifest: null, problem: null };
  let manifest;
  try {
    manifest = JSON.parse(buffer.toString("utf8"));
  } catch (error) {
    return { manifest: null, problem: `${BUILD_MANIFEST} is not JSON (${error.message})` };
  }
  for (const [name, want] of Object.entries(pin.tools)) {
    const said = manifest?.tools?.[name]?.sha256;
    if (said !== want.sha256) return { manifest, problem: `${BUILD_MANIFEST} names ${name} sha256 ${String(said).slice(0, 16)}…, not this release's ${want.sha256.slice(0, 16)}…` };
  }
  return { manifest, problem: null };
}

/**
 * The prebuilt binaries from `source` (parseToolsSource), each checked against `pin`, written to
 * `workDir`: `{ files: { bwrap, socat }, manifest }`. Throws, naming the file and both hashes, when
 * any byte differs: those are not the build this release pins (your own build goes through
 * `openbots tools record`).
 */
export async function fetchPrebuiltTools(source, { pin, workDir, fetchImpl = downloadFetch, cache = cacheDir(), log = () => {} }) {
  const files = {};
  for (const [name, want] of Object.entries(pin.tools)) {
    let buffer;
    if (source.kind === "dir") {
      buffer = readBounded(path.join(source.dir, name), MAX_TOOL_BYTES);
      if (buffer instanceof Error) throw buffer;
      const got = sha256(buffer);
      if (got !== want.sha256) {
        throw new StatusError("HASH_MISMATCH", `${path.join(source.dir, name)} has sha256 ${got}, not the ${want.sha256} this release pins for ${want.version}: not OpenBots' prebuilt ${name} (for a build of your own: openbots tools record --${name} <file>)`);
      }
    } else {
      buffer = await fetchPinned([new URL(name, source.base).href], want.sha256, path.join(cache, "sandbox-tools", `${want.sha256.slice(0, 16)}-${name}`), { fetchImpl, log, maxBytes: MAX_TOOL_BYTES });
    }
    const file = path.join(workDir, name);
    fs.writeFileSync(file, buffer, { mode: 0o700 });
    files[name] = file;
  }
  const manifestBytes =
    source.kind === "dir"
      ? (() => {
          const read = readBounded(path.join(source.dir, BUILD_MANIFEST), MAX_BUILD_MANIFEST_BYTES);
          return read instanceof Error ? null : read;
        })()
      : await fetchBounded(new URL(BUILD_MANIFEST, source.base), MAX_BUILD_MANIFEST_BYTES, fetchImpl);
  const { manifest, problem } = checkBuildManifest(manifestBytes, pin);
  if (problem) throw new Error(problem);
  return { files, manifest };
}

/** What `sandbox-tools.json` keeps of a prebuilt install: where from, the pin, the build's own record. */
export function prebuiltOrigin(source, pin, manifest) {
  return {
    from: source.label,
    pinned: Object.fromEntries(Object.entries(pin.tools).map(([name, entry]) => [name, entry.sha256])),
    sources: pin.sources,
    builder: pin.builder,
    build: manifest?.build ? { commit: manifest.build.commit ?? null, image: manifest.build.image ?? null, finishedAt: manifest.build.finishedAt ?? null, reproducible: manifest.build.reproducible ?? null } : null,
  };
}

/** A fresh 0700 scratch dir for the downloaded binaries (the caller removes it). */
export function prebuiltWorkDir(tmpdir = os.tmpdir()) {
  const dir = fs.mkdtempSync(path.join(tmpdir, "openbots-prebuilt-tools-"));
  fs.chmodSync(dir, 0o700);
  return dir;
}
