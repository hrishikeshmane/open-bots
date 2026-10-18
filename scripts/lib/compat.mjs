// Host compatibility for old glibc (Amazon Linux 2 ships glibc 2.26).
//
// T3's toolchain ships prebuilt native modules (vite-plus's `vp` and its
// rolldown binding) that reference `fcntl64` and `memfd_create`, which glibc
// only gained in 2.27/2.28. On such hosts we compile a two-function LD_PRELOAD
// shim (scripts/compat/glibc-compat.c) into .cache/compat/ and add it to the
// environment of every process our scripts start. On glibc >= 2.28, macOS and
// musl nothing happens.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const SOURCE = path.join(repoRoot, "scripts", "compat", "glibc-compat.c");
const OUTPUT = path.join(repoRoot, ".cache", "compat", "libglibc-compat.so");

function glibcVersion() {
  if (process.platform !== "linux") return null;
  const header = process.report?.getReport?.().header;
  const version = header?.glibcVersionRuntime;
  return typeof version === "string" ? version : null;
}

export function needsGlibcCompat() {
  if (process.env.OPEN_BOTS_GLIBC_COMPAT === "0") return false;
  if (process.env.OPEN_BOTS_GLIBC_COMPAT === "1") return true;
  const version = glibcVersion();
  if (version === null) return false;
  const [major, minor] = version.split(".").map(Number);
  return major < 2 || (major === 2 && minor < 28);
}

function buildShim() {
  const sourceMtime = fs.statSync(SOURCE).mtimeMs;
  if (fs.existsSync(OUTPUT) && fs.statSync(OUTPUT).mtimeMs >= sourceMtime) return OUTPUT;
  fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
  const compiler = process.env.CC || "cc";
  const result = spawnSync(compiler, ["-shared", "-fPIC", "-O2", "-o", OUTPUT, SOURCE], {
    stdio: "inherit",
  });
  if (result.status !== 0) {
    throw new Error(
      `could not compile ${path.relative(repoRoot, SOURCE)} with ${compiler}. ` +
        "Install a C compiler (e.g. `sudo yum install gcc`) or run on a host with glibc >= 2.28.",
    );
  }
  return OUTPUT;
}

/** Environment additions that make T3's native modules load on this host. */
export function compatEnv() {
  if (!needsGlibcCompat()) return {};
  const shim = buildShim();
  // Always return the full value: callers build environments with LD_PRELOAD
  // scrubbed (apps/openbots/src/env.mjs) and rely on this to put the shim back.
  const existing = (process.env.LD_PRELOAD ?? "").split(/[:\s]+/).filter((entry) => entry && entry !== shim);
  return { LD_PRELOAD: [shim, ...existing].join(":") };
}

