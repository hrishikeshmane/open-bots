#!/usr/bin/env node
// One-command bootstrap for a fresh clone or a new git worktree:
//   1. check out vendor/t3code at the commit this branch pins (reusing objects
//      from the main checkout when there is one, so worktrees need no network);
//   2. build the glibc compat shim if the host needs it (scripts/lib/compat.mjs);
//   3. mount our packages into T3's workspace and pnpm install (scripts/overlay.mjs);
//   4. the launcher (apps/openbots) has no npm dependencies: a node_modules an earlier pin left
//      (the npm `t3` server, up to T3 .3190) is removed;
//   5. the pinned server: t3-pin.json's release archive, downloaded once into the shared cache
//      (every worktree reuses it; OPEN_BOTS_SERVER_ARCHIVE=<file> instead of a download), checked
//      by sha256 and installed as the dev stack's runtime (docs/hld/t3-runtime-fetch.md);
//   6. check that the submodule, t3-pin.json and the launcher are in lockstep.
//
// Usage: npm run setup   (or: node scripts/setup.mjs [--skip-install])
// First: an older Node stops here with what to install (it can't run what the imports below load).
import "./lib/nodeFloor.mjs";
import * as fs from "node:fs";
import * as path from "node:path";

import { CHECKOUT_NEXT_LINE } from "./lib/checkoutSteps.mjs";
import { compatEnv, needsGlibcCompat } from "./lib/compat.mjs";
import {
  capture,
  checkedOutT3Commit,
  exists,
  fail,
  log,
  recordedT3Commit,
  repoRoot,
  runOrFail,
  t3Root,
} from "./lib/common.mjs";
import { install, link } from "./overlay.mjs";

const T3_URL = "https://github.com/pingdotgg/t3code.git";
const started = Date.now();

function commonGitDir() {
  return path.resolve(repoRoot, capture("git", ["rev-parse", "--git-common-dir"]));
}

/** The main checkout's submodule repository, if this is a linked worktree and it exists. */
function sharedModuleDir() {
  const ownGitDir = path.resolve(repoRoot, capture("git", ["rev-parse", "--git-dir"]));
  const common = commonGitDir();
  if (ownGitDir === common) return null; // main checkout
  const candidate = path.join(common, "modules", "vendor", "t3code");
  return exists(path.join(candidate, "HEAD")) ? candidate : null;
}

function hasCommit(gitDir, sha) {
  return (
    capture("git", ["--git-dir", gitDir, "cat-file", "-t", sha], { allowFailure: true }) === "commit"
  );
}

async function checkoutSubmodule() {
  const wanted = recordedT3Commit();
  if (wanted === null) fail("this checkout does not record a vendor/t3code submodule commit");
  const current = checkedOutT3Commit();
  if (current === wanted) {
    log(`vendor/t3code already at ${wanted.slice(0, 10)}`);
    return;
  }
  if (current !== null) {
    // An existing checkout at another commit: move it (T3 files are never edited).
    log(`moving vendor/t3code from ${current.slice(0, 10)} to ${wanted.slice(0, 10)}`);
    capture("git", ["checkout", "--", "pnpm-lock.yaml"], { cwd: t3Root, allowFailure: true });
    const known = capture("git", ["cat-file", "-t", wanted], { cwd: t3Root, allowFailure: true });
    if (known !== "commit") {
      await runOrFail("git", ["fetch", "--depth", "1", "origin", wanted], { cwd: t3Root });
    }
    await runOrFail("git", ["checkout", "--detach", wanted], { cwd: t3Root });
    return;
  }
  const shared = sharedModuleDir();
  if (shared !== null && hasCommit(shared, wanted)) {
    log("new worktree: cloning vendor/t3code from the main checkout's submodule (no network)");
    await runOrFail("git", [
      "-c",
      "protocol.file.allow=always",
      "-c",
      `submodule.vendor/t3code.url=${shared}`,
      "submodule",
      "update",
      "--init",
      "vendor/t3code",
    ]);
    capture("git", ["remote", "set-url", "origin", T3_URL], { cwd: t3Root });
  } else {
    log("checking out vendor/t3code from GitHub (shallow) …");
    await runOrFail("git", ["submodule", "update", "--init", "--depth", "1", "vendor/t3code"]);
  }
}

/** The launcher has no npm dependencies: a node_modules an earlier pin left (its npm server, 300 MB) goes. */
function cleanLauncher() {
  const modules = path.join(repoRoot, "apps", "openbots", "node_modules");
  if (!fs.existsSync(modules)) return;
  // Safe while the shared dev server runs: it executes a copy in ~/opne-bots-dev/runtime.
  fs.rmSync(modules, { recursive: true, force: true });
  log("removed apps/openbots/node_modules (the server comes from its release archive now)");
}

/** The pinned release archive into the cache and the dev stack's runtime. */
async function installServer() {
  const { resolveLayout } = await import("../apps/openbots/src/paths.mjs");
  const { installServerRuntime } = await import("../apps/openbots/src/runtime.mjs");
  const { offlineArchive } = await import("../apps/openbots/src/serverFetch.mjs");
  try {
    const server = await installServerRuntime(resolveLayout({ dev: true }), { offline: offlineArchive(null), log });
    log(`chat server ${server.version} ${server.installed ? "installed" : "already installed"} (${server.dir})`);
  } catch (error) {
    fail(`the chat server could not be installed: ${error.message}. Offline: OPEN_BOTS_SERVER_ARCHIVE=<its release archive> npm run setup`);
  }
}

const skipInstall = process.argv.includes("--skip-install");
await checkoutSubmodule();
if (needsGlibcCompat()) {
  compatEnv();
  log("old glibc detected: built the compat shim at .cache/compat/libglibc-compat.so");
}
if (skipInstall) link();
else {
  await install();
  cleanLauncher();
  await installServer();
}
await runOrFail(process.execPath, [path.join(repoRoot, "scripts", "check-lockstep.mjs")]);
fs.mkdirSync(path.join(repoRoot, ".cache"), { recursive: true });
log(`setup finished in ${Math.round((Date.now() - started) / 1000)}s`);
log(CHECKOUT_NEXT_LINE);
log("to work on OpenBots: `npm run dev` (a dev server on :4773 with the fake agent + the web app on :5174; AGENTS.md)");
