#!/usr/bin/env node
// One-command bootstrap for a fresh clone or a new git worktree:
//   1. check out vendor/t3code at the commit this branch pins (reusing objects
//      from the main checkout when there is one, so worktrees need no network);
//   2. build the glibc compat shim if the host needs it (scripts/lib/compat.mjs);
//   3. mount our packages into T3's workspace and pnpm install (scripts/overlay.mjs);
//   4. npm install the launcher (apps/openbots), which pins the npm `t3` server;
//   5. check that the submodule and the npm `t3` version are in lockstep.
//
// Usage: npm run setup   (or: node scripts/setup.mjs [--skip-install])
import * as fs from "node:fs";
import * as path from "node:path";

import { compatEnv, needsGlibcCompat } from "./lib/compat.mjs";
import {
  capture,
  checkedOutT3Commit,
  exists,
  fail,
  log,
  recordedT3Commit,
  repoRoot,
  run,
  runOrFail,
  t3Root,
} from "./lib/common.mjs";
import { launcherDir, launcherInstallState } from "./lib/launcher.mjs";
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

/**
 * Installs the launcher's exact `t3` and its platform package, only when they
 * are missing or not the pinned version. Re-running `npm install` on an
 * existing tree is unsafe: npm 11 tries to install the other-platform
 * binaries the platform package bundles, fails their platform check, and then
 * drops the platform package itself ("removed 19 packages"). So: skip when
 * intact; otherwise start from an empty node_modules and verify the result.
 */
async function installLauncher() {
  const before = launcherInstallState();
  if (before.ok) {
    log(`launcher already installed (server ${before.pinned})`);
    return;
  }
  log(`installing the launcher (apps/openbots): ${before.reason} …`);
  // Safe while the shared dev server runs: it executes a copy in ~/opne-bots-dev/runtime.
  fs.rmSync(path.join(launcherDir, "node_modules"), { recursive: true, force: true });
  const code = await run("npm", ["install", "--no-audit", "--no-fund", "--prefer-offline", "--loglevel=warn"], {
    cwd: launcherDir,
    gentle: true,
  });
  if (code !== 0) fail("npm install in apps/openbots failed");
  const after = launcherInstallState();
  if (!after.ok) fail(`the launcher install is incomplete after npm install: ${after.reason}`);
  log(`launcher installed (server ${after.pinned})`);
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
  await installLauncher();
}
await runOrFail(process.execPath, [path.join(repoRoot, "scripts", "check-lockstep.mjs")]);
fs.mkdirSync(path.join(repoRoot, ".cache"), { recursive: true });
log(`setup finished in ${Math.round((Date.now() - started) / 1000)}s`);
log("next, to use OpenBots: `npm run build`, then `npm run install-cli` (puts `openbots` in ~/.local/bin), then `openbots start` (README.md)");
log("to work on OpenBots: `npm run dev` (a dev server on :4773 with the fake agent + the web app on :5174; AGENTS.md)");
