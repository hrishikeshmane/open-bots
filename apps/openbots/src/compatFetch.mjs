// What T3 Code needs on a host whose glibc is too old for it (Amazon Linux 2 ships 2.26; T3's
// single-executable app needs 2.28), fetched by the launcher itself (fresh-install QA FI-07): no
// T3 install, no root, no pip. Both downloads are pinned by sha256 and cached in
// $OPEN_BOTS_CACHE_DIR (else $XDG_CACHE_HOME/openbots, else ~/.cache/openbots):
//   - glibc 2.36 and the GCC 12 runtime from Debian bookworm (libc6, libgcc-s1, libstdc++6,
//     libatomic1), from deb.debian.org, else the same files by content address on
//     snapshot.debian.org; the shared libraries are flattened into <state>/compat/glibc-bookworm-<arch>;
//   - patchelf 0.19.1.0, the static binary in its PyPI wheel, into <state>/tools/patchelf-0.19.1.0/bin.
// runtime.mjs then copies T3's executable and points its ELF interpreter and RPATH at that glibc.
// Unpacking a .deb needs `tar` with xz (every Linux has both). Offline: OPEN_BOTS_GLIBC_DIR and
// OPEN_BOTS_PATCHELF name copies you provide.
//
// Run as a script by runtime.mjs (which is synchronous): node compatFetch.mjs glibc <dir> | patchelf <dir>
// [--offline]. `--offline` (the server's start, which never downloads) takes the cache only.
import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import * as zlib from "node:zlib";

import { childReason } from "./childReason.mjs";
import { downloadFetch, proxyNote } from "./downloadFetch.mjs";
import { StatusError } from "./statusWords.mjs";

/** Debian bookworm, checked against bookworm's main/binary-<arch>/Packages (SHA256) on 2026-10-16. */
export const GLIBC_RUNTIMES = Object.freeze({
  x64: {
    triplet: "x86_64-linux-gnu",
    loader: "ld-linux-x86-64.so.2",
    packages: [
      { name: "libc6", version: "2.36-9+deb12u14", path: "pool/main/g/glibc/libc6_2.36-9+deb12u14_amd64.deb", size: 2759320, sha256: "ba4f88f73dbc3ae9055f3c20f4523bfdbaf1ad13ff95e258924f77d20b4fbedf", sha1: "c534c6c7f912b61ca26b7cf4082235a0343b8751" },
      { name: "libgcc-s1", version: "12.2.0-14+deb12u1", path: "pool/main/g/gcc-12/libgcc-s1_12.2.0-14+deb12u1_amd64.deb", size: 49856, sha256: "3016e62cb4b7cd8038822870601f5ed131befe942774d0f745622cc77d8a88f7", sha1: "c72798568b9086ecacf3d46e420c6d90b78ce50d" },
      { name: "libstdc++6", version: "12.2.0-14+deb12u1", path: "pool/main/g/gcc-12/libstdc++6_12.2.0-14+deb12u1_amd64.deb", size: 612604, sha256: "5cd3171216d4ab0fc911cfe9c35509bf2dd8f47761c43b7f6a4296701551a24d", sha1: "b1d2dc0cd7bcd57fa4b1ea6dd27a40384d45b937" },
      { name: "libatomic1", version: "12.2.0-14+deb12u1", path: "pool/main/g/gcc-12/libatomic1_12.2.0-14+deb12u1_amd64.deb", size: 9376, sha256: "fbd4e154a6b444229ea002cc209df099209c0adc09102e5fd21239a3d2b55e2d", sha1: "51df84ebc749ee14542a77b065bede43edbc3cd0" },
    ],
  },
  arm64: {
    triplet: "aarch64-linux-gnu",
    loader: "ld-linux-aarch64.so.1",
    packages: [
      { name: "libc6", version: "2.36-9+deb12u14", path: "pool/main/g/glibc/libc6_2.36-9+deb12u14_arm64.deb", size: 2324660, sha256: "01f4330719fd4f65580e16ea5a0527f372fca750e8f588d26deaf09f2d3b1cf4", sha1: "85af57bf1f9fa075163e51c99d9536154c21ab7e" },
      { name: "libgcc-s1", version: "12.2.0-14+deb12u1", path: "pool/main/g/gcc-12/libgcc-s1_12.2.0-14+deb12u1_arm64.deb", size: 34816, sha256: "576926b283613db80168ddf76380a3bd877602778cf0d226caa7bfbfa71eacf3", sha1: "6534755fbb89e7bd0ef86c53fce6f34b4f7bfbd4" },
      { name: "libstdc++6", version: "12.2.0-14+deb12u1", path: "pool/main/g/gcc-12/libstdc++6_12.2.0-14+deb12u1_arm64.deb", size: 556608, sha256: "26e138c677a985775331373828a6c286c551ff397cb735d00e2383cb273d1cb2", sha1: "d0ab5371c1259b637436b4e61381e47385386650" },
      { name: "libatomic1", version: "12.2.0-14+deb12u1", path: "pool/main/g/gcc-12/libatomic1_12.2.0-14+deb12u1_arm64.deb", size: 9568, sha256: "1693aa13ce2b30d061a519fc28b77b9bab8c8e45804ced5969d99821e1bc2159", sha1: "8305bb913b3f823413cb7b2bb350271a6e994d82" },
    ],
  },
});

/** patchelf 0.19.1.0 from PyPI (the wheel's sha256 is PyPI's own digest for that file). */
export const PATCHELF_VERSION = "0.19.1.0";
export const PATCHELF_WHEELS = Object.freeze({
  x64: {
    url: "https://files.pythonhosted.org/packages/e7/03/afd9bdd2ba5f96997196109f25dadbe5141bc6e70dffd85f3f84cc85d69c/patchelf-0.19.1.0-py3-none-manylinux1_x86_64.manylinux_2_5_x86_64.musllinux_1_1_x86_64.whl",
    sha256: "a8f6331ccf40c345507279f755f4a38c2cb00b9efda746fd43c17713cce0aba4",
  },
  arm64: {
    url: "https://files.pythonhosted.org/packages/cc/e6/1c78ad10adfc4b00a642ab518c246dd88dc826d641eb31faca5eaddc8b97/patchelf-0.19.1.0-py3-none-manylinux2014_aarch64.manylinux_2_17_aarch64.musllinux_1_1_aarch64.whl",
    sha256: "b5c3dec03b89db2bb0df301d316360847eeaf72c6fb6ddde0227326655edabb4",
  },
});
const PATCHELF_ENTRY = `patchelf-${PATCHELF_VERSION}.data/scripts/patchelf`;

/** Where downloads are kept between installs and state dirs. */
export function cacheDir(env = process.env, home = os.homedir()) {
  if (env.OPEN_BOTS_CACHE_DIR) return path.resolve(env.OPEN_BOTS_CACHE_DIR);
  return path.join(env.XDG_CACHE_HOME ? path.resolve(env.XDG_CACHE_HOME) : path.join(home, ".cache"), "openbots");
}

const sha256Of = (buffer) => crypto.createHash("sha256").update(buffer).digest("hex");

/** The most a pinned download may be (the largest today, libc6, is 2.7 MB). */
export const MAX_DOWNLOAD_BYTES = 64 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/** A response body, refused past `max` bytes (by Content-Length first, then as it streams). */
async function readCapped(response, max, url) {
  const declared = Number(response.headers?.get?.("content-length") ?? NaN);
  if (Number.isFinite(declared) && declared > max) throw new Error(`${url} is ${declared} bytes, more than the ${max} allowed`);
  const reader = response.body?.getReader?.();
  if (!reader) {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > max) throw new Error(`${url} is more than the ${max} bytes allowed`);
    return buffer;
  }
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel().catch(() => {});
      throw new Error(`${url} is more than the ${max} bytes allowed`);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

/**
 * One plain line for a request that got no answer (Node's own is "fetch failed", its reason in
 * `cause`; QA v0.6): "couldn't reach github.com (no network?)".
 */
export function unreachable(host, error, timeoutMs) {
  if (error?.name === "TimeoutError") return `${host} didn't answer in ${Math.round(timeoutMs / 1000)} s`;
  // downloadFetch's words for a request a proxy carried: which proxy (redacted) and what it said.
  if (error?.proxied === true) return `couldn't reach ${host} ${error.message}`;
  const code = error?.cause?.code ?? error?.code;
  return `couldn't reach ${host} (no network?${typeof code === "string" ? ` ${code}` : ""})`;
}

/**
 * The response to a GET of `url` over https only, every redirect followed and checked (one to
 * http, or to anything else, is refused): `{ response, url }`, `url` the one that answered.
 */
export async function openHttps(url, { fetchImpl = downloadFetch, timeoutMs = 120_000 } = {}) {
  let current = new URL(url);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (current.protocol !== "https:") throw new Error(hop === 0 ? `${current.href}: https only` : `${url} redirects to ${current.protocol} (https only)`);
    const response = await fetchImpl(current.href, { signal: AbortSignal.timeout(timeoutMs), redirect: "manual" }).catch((error) => {
      // `unreachable`: no answer at all (the network, a proxy, a timeout), so a caller can say to check the connection.
      throw Object.assign(new Error(unreachable(current.host, error, timeoutMs)), { unreachable: true });
    });
    if (REDIRECTS.has(response.status)) {
      const location = response.headers?.get?.("location");
      if (!location) throw new Error(`${current.href}: HTTP ${response.status} without a Location`);
      current = new URL(location, current);
      continue;
    }
    return { response, url: current.href };
  }
  throw new Error(`${url}: more than ${MAX_REDIRECTS} redirects`);
}

/**
 * GET `url` over https only (openHttps), at most `maxBytes`: `{ status, buffer }`, `buffer` null
 * unless the status is 2xx.
 */
export async function fetchHttps(url, { fetchImpl, maxBytes = MAX_DOWNLOAD_BYTES, timeoutMs = 120_000 } = {}) {
  const { response, url: answered } = await openHttps(url, { fetchImpl, timeoutMs });
  if (!response.ok) return { status: response.status, buffer: null };
  return { status: response.status, buffer: await readCapped(response, maxBytes, answered) };
}

/**
 * The file at `cached` when its sha256 is `sha256`, else downloaded from the first of `urls` that
 * serves those bytes (https only, also after redirects; at most `maxBytes`).
 */
export async function fetchPinned(urls, sha256, cached, { fetchImpl, log = () => {}, maxBytes = MAX_DOWNLOAD_BYTES, offline = false } = {}) {
  try {
    const buffer = fs.readFileSync(cached);
    if (sha256Of(buffer) === sha256) return buffer;
  } catch {
    // not cached
  }
  if (offline) throw new Error(`${path.basename(cached)} is not in ${path.dirname(cached)}, and this step downloads nothing`);
  const failures = [];
  for (const url of urls) {
    try {
      log(`downloading ${url}`);
      const { status, buffer } = await fetchHttps(url, { fetchImpl, maxBytes });
      if (buffer === null) throw new Error(`HTTP ${status}`);
      const got = sha256Of(buffer);
      if (got !== sha256) {
        const note = proxyNote(url);
        throw new StatusError("HASH_MISMATCH", `sha256 ${got.slice(0, 16)}… is not the pinned ${sha256.slice(0, 16)}…${note === "" ? "" : `.${note}`}`);
      }
      fs.mkdirSync(path.dirname(cached), { recursive: true, mode: 0o700 });
      const tmp = `${cached}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, buffer, { mode: 0o600 });
      fs.renameSync(tmp, cached);
      return buffer;
    } catch (error) {
      failures.push(`${url}: ${error.message}`);
    }
  }
  throw new Error(`could not download ${path.basename(cached)}:\n  ${failures.join("\n  ")}`);
}

/** The members of an `ar` archive (a .deb): `[{ name, data }]`. */
export function parseAr(buffer) {
  if (buffer.subarray(0, 8).toString("latin1") !== "!<arch>\n") throw new Error("not an ar archive");
  const out = [];
  let at = 8;
  while (at + 60 <= buffer.length) {
    const header = buffer.subarray(at, at + 60).toString("latin1");
    const name = header.slice(0, 16).trim().replace(/\/$/, "");
    const size = Number(header.slice(48, 58).trim());
    if (!Number.isInteger(size) || size < 0 || header.slice(58, 60) !== "`\n") throw new Error("bad ar header");
    out.push({ name, data: buffer.subarray(at + 60, at + 60 + size) });
    at += 60 + size + (size % 2);
  }
  return out;
}

/** One entry of a zip archive (a wheel), by name. */
export function zipEntry(buffer, wanted) {
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error("not a zip archive");
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(at) !== 0x02014b50) throw new Error("bad zip central directory");
    const method = buffer.readUInt16LE(at + 10);
    const compressed = buffer.readUInt32LE(at + 20);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const local = buffer.readUInt32LE(at + 42);
    const name = buffer.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    if (name === wanted) {
      const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
      const data = buffer.subarray(start, start + compressed);
      if (method === 0) return Buffer.from(data);
      if (method === 8) return zlib.inflateRawSync(data);
      throw new Error(`zip method ${method} is not supported`);
    }
    at += 46 + nameLength + extraLength + commentLength;
  }
  throw new Error(`${wanted} is not in the archive`);
}

/** The runtime pins for this machine's architecture. */
function runtimeFor(arch = process.arch) {
  const runtime = GLIBC_RUNTIMES[arch];
  if (!runtime) throw new Error(`no pinned glibc runtime for ${arch}; set OPEN_BOTS_GLIBC_DIR to a Debian bookworm lib dir`);
  return runtime;
}

/** The file at `cached` holds the pinned bytes (what fetchPinned would take without a download). */
function inCache(cached, sha256) {
  try {
    return sha256Of(fs.readFileSync(cached)) === sha256;
  } catch {
    return false;
  }
}

/** Every pinned glibc package is in the download cache: fetchGlibcRuntime downloads nothing. */
export function glibcInCache({ arch = process.arch, cache = cacheDir(), runtime = GLIBC_RUNTIMES[arch] } = {}) {
  return runtime !== undefined && runtime.packages.every((pkg) => inCache(path.join(cache, "debs", path.basename(pkg.path)), pkg.sha256));
}

/** The pinned patchelf wheel is in the download cache: fetchPatchelf downloads nothing. */
export function patchelfInCache({ arch = process.arch, cache = cacheDir(), wheel = PATCHELF_WHEELS[arch] } = {}) {
  return wheel !== undefined && inCache(path.join(cache, "patchelf", path.basename(wheel.url)), wheel.sha256);
}

/**
 * Fetches the pinned packages and puts their shared libraries, flattened, in `target` (made
 * whole in a temp dir, then renamed), with `openbots-compat.json` naming what is in it.
 */
export async function fetchGlibcRuntime(target, { arch = process.arch, cache = cacheDir(), log = () => {}, fetchImpl, runtime = runtimeFor(arch), offline = false } = {}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-glibc-"));
  const staging = `${target}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.mkdirSync(staging, { recursive: true, mode: 0o755 });
    for (const pkg of runtime.packages) {
      const deb = await fetchPinned(
        [`https://deb.debian.org/debian/${pkg.path}`, `https://snapshot.debian.org/file/${pkg.sha1}`],
        pkg.sha256,
        path.join(cache, "debs", path.basename(pkg.path)),
        { fetchImpl, log, offline },
      );
      const data = parseAr(deb).find((member) => /^data\.tar\.(xz|gz|zst)$/.test(member.name));
      if (!data) throw new Error(`${path.basename(pkg.path)} has no data.tar`);
      const tarball = path.join(work, `${pkg.name}-${data.name}`);
      fs.writeFileSync(tarball, data.data);
      const into = path.join(work, pkg.name);
      fs.mkdirSync(into);
      const flag = data.name.endsWith(".xz") ? "-xJf" : data.name.endsWith(".gz") ? "-xzf" : "--zstd -xf";
      const untar = spawnSync("tar", [...flag.split(" "), tarball, "-C", into], { encoding: "utf8" });
      if (untar.status !== 0) throw new Error(`tar could not unpack ${path.basename(pkg.path)} (it needs xz): ${childReason("tar", untar)}`);
      for (const dir of [path.join(into, "lib", runtime.triplet), path.join(into, "usr", "lib", runtime.triplet)]) {
        if (!fs.existsSync(dir)) continue;
        for (const name of fs.readdirSync(dir)) {
          if (!/\.so(\.|$)/.test(name)) continue;
          const from = path.join(dir, name);
          const to = path.join(staging, name);
          const stat = fs.lstatSync(from);
          if (stat.isSymbolicLink()) fs.symlinkSync(path.basename(fs.readlinkSync(from)), to);
          else if (stat.isFile()) {
            fs.copyFileSync(from, to);
            fs.chmodSync(to, name === runtime.loader ? 0o755 : 0o644);
          }
        }
      }
    }
    if (!fs.existsSync(path.join(staging, runtime.loader))) throw new Error(`the packages held no ${runtime.loader}`);
    fs.writeFileSync(
      path.join(staging, "openbots-compat.json"),
      `${JSON.stringify({ purpose: "glibc 2.36 and the GCC 12 runtime from Debian bookworm, for the server on a host with an older glibc (apps/openbots/src/compatFetch.mjs)", arch, packages: runtime.packages }, null, 2)}\n`,
    );
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    try {
      fs.renameSync(staging, target);
    } catch {
      fs.rmSync(staging, { recursive: true, force: true }); // another process got there first
    }
    return target;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
    if (fs.existsSync(staging)) fs.rmSync(staging, { recursive: true, force: true });
  }
}

/** Fetches the pinned patchelf wheel and puts its static binary at `<dir>/bin/patchelf` (0755). */
export async function fetchPatchelf(dir, { arch = process.arch, cache = cacheDir(), log = () => {}, fetchImpl, wheel = PATCHELF_WHEELS[arch], entry = PATCHELF_ENTRY, offline = false } = {}) {
  if (!wheel) throw new Error(`no pinned patchelf for ${arch}; set OPEN_BOTS_PATCHELF`);
  const archive = await fetchPinned([wheel.url], wheel.sha256, path.join(cache, "patchelf", path.basename(wheel.url)), { fetchImpl, log, offline });
  const binary = zipEntry(archive, entry);
  const staging = `${dir}.tmp-${process.pid}-${Date.now()}`;
  fs.mkdirSync(path.join(staging, "bin"), { recursive: true });
  fs.writeFileSync(path.join(staging, "bin", "patchelf"), binary, { mode: 0o755 });
  try {
    fs.renameSync(staging, dir);
  } catch {
    fs.rmSync(staging, { recursive: true, force: true });
  }
  return path.join(dir, "bin", "patchelf");
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [what, target, flag] = process.argv.slice(2);
  const offline = flag === "--offline";
  const log = (message) => process.stderr.write(`[openbots] ${message}\n`);
  try {
    if (what === "glibc") await fetchGlibcRuntime(target, { log, offline });
    else if (what === "patchelf") await fetchPatchelf(target, { log, offline });
    else throw new Error("usage: compatFetch.mjs glibc <dir> | patchelf <dir> [--offline]");
  } catch (error) {
    log(error.message);
    process.exit(1);
  }
}
