// The dev stack's provider (a checkout only): where the fake agent's entry file is. Kept in a file of
// its own because it is the one thing in the command's groups that reaches into the checkout's
// packages/, which a packed launcher doesn't have (test/kit.test.mjs lets this file alone do it).
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { REPO_ROOT } from "../paths.mjs";

/**
 * The dev server is shared by every git worktree of this repo, so point the
 * fake provider at the *main* checkout's copy (worktrees come and go).
 */
export function fakeAgentPath() {
  const common = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  const mainRoot = common.status === 0 ? path.dirname(common.stdout.trim()) : REPO_ROOT;
  for (const root of [mainRoot, REPO_ROOT]) {
    const candidate = path.join(root, "packages", "fake-agent", "src", "main.ts");
    if (fs.existsSync(candidate) && fs.existsSync(path.join(root, "packages", "fake-agent", "node_modules"))) return candidate;
  }
  return path.join(REPO_ROOT, "packages", "fake-agent", "src", "main.ts");
}

/**
 * The dev server's environment for the fake agent: it keeps each session's history in this stack's
 * own state (`<root>/fake-agent`), never the temp dir every stack on the machine shares; a test that
 * names its own folder (OPEN_BOTS_FAKE_STATE_DIR in the launcher's environment) keeps it.
 */
export function fakeAgentEnv(root, env = process.env) {
  return env.OPEN_BOTS_FAKE_STATE_DIR ? {} : { OPEN_BOTS_FAKE_STATE_DIR: path.join(root, "fake-agent") };
}
