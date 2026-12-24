// The managed Executor on a Linux whose glibc is older than it needs (2.35; Amazon Linux 2 has
// 2.26), with no container: the same pinned release, checked by sha256 and unpacked as usual
// (executorFetch.mjs), then every executable in it that has an ELF interpreter (`executor`, the
// `workerd` app runtime it spawns, the bundled git, and its local telemetry collector `executor-collector`,
// without which `executor serve` stops at startup) gets its interpreter and RPATH pointed at the
// pinned Debian bookworm glibc 2.36 the server's own compat already uses (compatFetch.mjs; the same
// <state>/compat tree and patchelf as runtime.mjs, `patchElf`), in the staging dir, before its trial.
//
// Patched copies, not `ld-linux --library-path`: Executor is a compiled Bun program that reads
// itself through /proc/self/exe (the loader, when started that way), and it starts workerd and git
// by path, which would load the system's old glibc again.
//
// The RPATH lists the compat glibc first, then the system's own library dirs: git's https helper
// needs libcurl and libz, which the system has and the pinned glibc set doesn't.
import * as fs from "node:fs";
import * as path from "node:path";

import { cacheDir, fetchGlibcRuntime, fetchPatchelf, glibcInCache, PATCHELF_VERSION, patchelfInCache } from "./compatFetch.mjs";
import { childAnswer } from "./control/childAnswer.mjs";
import { compatStep, loaderName, patchElf, patchElfAside } from "./runtime.mjs";

const PT_INTERP = 3;
const MULTIARCH = Object.freeze({ x64: "x86_64-linux-gnu", arm64: "aarch64-linux-gnu" });

/** The system library dirs after the compat glibc in a patched RPATH (Red Hat and Debian layouts). */
export function systemLibDirs(arch = process.arch) {
  const triple = MULTIARCH[arch];
  return ["/lib64", "/usr/lib64", ...(triple ? [`/lib/${triple}`, `/usr/lib/${triple}`] : [])];
}

/** Whether `file` is a 64-bit little-endian ELF with a PT_INTERP program header (a dynamically linked executable). */
export function hasInterpreter(file) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const head = Buffer.alloc(64);
    if (fs.readSync(fd, head, 0, 64, 0) < 64) return false;
    if (head.readUInt32BE(0) !== 0x7f454c46 || head[4] !== 2 || head[5] !== 1) return false;
    const phoff = Number(head.readBigUInt64LE(32));
    const phentsize = head.readUInt16LE(54);
    const phnum = head.readUInt16LE(56);
    if (phentsize < 4 || phnum > 4096) return false;
    const table = Buffer.alloc(phentsize * phnum);
    if (fs.readSync(fd, table, 0, table.length, phoff) < table.length) return false;
    for (let i = 0; i < phnum; i += 1) if (table.readUInt32LE(i * phentsize) === PT_INTERP) return true;
    return false;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** Every regular file under `dir` that is an ELF executable with an interpreter, relative and sorted. Links are not followed (unpack refuses them). */
export function interpreterFiles(dir) {
  const found = [];
  const walk = (at) => {
    for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
      const file = path.join(at, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile() && fs.statSync(file).size > 64 && hasInterpreter(file)) found.push(path.relative(dir, file));
    }
  };
  walk(dir);
  return found.sort();
}

/**
 * Patches every interpreter-bearing executable under `dir` (a staging copy of the checked release)
 * to load `glibc`. Returns the relative paths patched; throws naming the first that fails.
 */
export function patchExecutorTree(dir, { glibc, patchelf, patch = patchElf, libDirs = systemLibDirs() }) {
  const files = interpreterFiles(dir);
  if (!files.includes("executor")) throw new Error("the Executor release has no dynamically linked `executor` to patch");
  for (const rel of files) {
    try {
      patch(patchelf, glibc, path.join(dir, rel), { libDirs });
    } catch (error) {
      throw new Error(`could not point ${rel} at OpenBots' system libraries: ${error.message}`);
    }
  }
  return files;
}

/**
 * patchExecutorTree for the launcher's own process: it serves its API while apps get ready, and
 * patchelf rewrites two programs of over 100 MB (0.6 s a call, seconds on a busy disk). One program
 * after the other, in the same order, and the first that fails ends it.
 */
export async function patchExecutorTreeAside(dir, options) {
  const files = interpreterFiles(dir);
  if (!files.includes("executor")) throw new Error("the Executor release has no dynamically linked `executor` to patch");
  const { glibc, patchelf, patch = patchElfAside, libDirs = systemLibDirs() } = options;
  for (const rel of files) {
    try {
      await patch(patchelf, glibc, path.join(dir, rel), { libDirs });
    } catch (error) {
      throw new Error(`could not point ${rel} at OpenBots' system libraries: ${error.message}`);
    }
  }
  return files;
}

const trialEnv = () => ({ PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", DO_NOT_TRACK: "1", EXECUTOR_DISABLE_ANALYTICS: "1", EXECUTOR_NO_UPDATE_CHECK: "1" });
const firstLine = (text) => String(text ?? "").trim().split("\n")[0].slice(0, 200);

/**
 * The patched release's trial: `executor --version` must say the pinned version, and the app
 * runtime (`workerd --version`, what failed on an old glibc: QA v0.4 bug 4) must start. Awaited, one
 * after the other: the launcher's API answers meanwhile.
 */
export async function compatTrial(binary, want, { run = (file, args) => childAnswer(file, args, { timeout: 30_000, env: trialEnv() }) } = {}) {
  const said = await run(binary, ["--version"]);
  if (String(said.stdout ?? "").trim() !== `executor v${want.version}`) throw new Error(`Executor ${want.version} didn't start with OpenBots' system libraries${said.stderr ? `: ${firstLine(said.stderr)}` : ""}`);
  const dir = path.dirname(binary);
  const workerd = interpreterFiles(dir).find((rel) => path.basename(rel) === "workerd");
  if (!workerd) return;
  const ran = await run(path.join(dir, workerd), ["--version"]);
  if (ran.status !== 0 || !/^workerd /.test(String(ran.stdout ?? "").trim())) throw new Error(`Executor's app runtime didn't start with OpenBots' system libraries${ran.stderr ? `: ${firstLine(ran.stderr)}` : ""}`);
}

/**
 * The pinned glibc 2.36 tree and patchelf for this state root, the ones the server's compat uses
 * (OPEN_BOTS_GLIBC_DIR / OPEN_BOTS_PATCHELF, else <state>/compat/glibc-bookworm-<arch> and
 * <state>/tools/patchelf-<v>): `{ glibc, patchelf }`. What is missing is fetched once, by sha256,
 * from the download cache or the network, and `log` says which.
 */
export async function compatTools(paths, { log = () => {}, env = process.env, arch = process.arch, cache = cacheDir(), fetchGlibc = fetchGlibcRuntime, fetchTool = fetchPatchelf } = {}) {
  const loader = loaderName();
  let glibc;
  if (env.OPEN_BOTS_GLIBC_DIR) {
    glibc = path.resolve(env.OPEN_BOTS_GLIBC_DIR);
    if (!fs.existsSync(path.join(glibc, loader))) throw new Error(`OPEN_BOTS_GLIBC_DIR=${glibc} has no ${loader}`);
  } else {
    glibc = path.join(paths.compatDir ?? path.join(paths.root, "compat"), `glibc-bookworm-${arch}`);
    if (!fs.existsSync(path.join(glibc, loader))) {
      log(`apps need glibc 2.35 and this system's is older: ${compatStep(`glibc 2.36 from Debian bookworm into ${glibc}`, { cached: glibcInCache({ arch, cache }), offline: false })}`);
      await fetchGlibc(glibc, { arch, cache, log });
    }
  }
  let patchelf = env.OPEN_BOTS_PATCHELF || null;
  if (patchelf === null) {
    const dir = path.join(paths.toolsDir ?? path.join(paths.root, "tools"), `patchelf-${PATCHELF_VERSION}`);
    patchelf = path.join(dir, "bin", "patchelf");
    if (!fs.existsSync(patchelf)) {
      log(compatStep(`patchelf ${PATCHELF_VERSION} (PyPI's wheel) into ${dir}`, { cached: patchelfInCache({ arch, cache }), offline: false }));
      patchelf = await fetchTool(dir, { arch, cache, log });
    }
  }
  return { glibc, patchelf };
}
