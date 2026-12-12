#!/usr/bin/env node
// Cuts a release's tag, and checks one. The release workflow builds from the tag, and CI has no
// private-word list, so the scan runs here, where the list is, and the tag says that it did.
//
//   node scripts/release/tag.mjs [--remote github] [--dry-run]
//       On a clean checkout whose HEAD is <remote>/main: checks the launcher, the web app and the
//       desktop app share one version, runs the private-word scan in release mode (it refuses to
//       be skipped and fails without a word list), then makes the annotated tag v<version> whose
//       message records the scan and the commit it ran on. It never pushes: it prints the command.
//
//   node scripts/release/tag.mjs --verify v<version>
//       What the release workflow runs first: the tag is annotated, names this checkout's version,
//       and its message records a scan of the very commit it points at.
//
// The record is a statement by whoever cut the tag, not a proof: anyone who can push a tag can
// write the line. It makes skipping the scan a deliberate act instead of an accident.
import { spawnSync } from "node:child_process";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { releaseVersion } from "./assets.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const SCAN_TRAILER = "Private-Word-Scan";

/** The tag's message: a title, then the record the workflow looks for. */
export const tagMessage = (version, commit) => `OpenBots ${version}\n\n${SCAN_TRAILER}: passed on ${commit}\n`;

/** Why a tag isn't a release tag for `version` at `commit`, or null. `type` is `git cat-file -t`'s word. */
export function tagProblem({ tag, type, message, commit, version }) {
  if (tag !== `v${version}`) return `the tag is ${tag}, but this checkout is OpenBots ${version}: a release's tag is v${version}`;
  if (type !== "tag") return `${tag} is a lightweight tag: cut it with \`node scripts/release/tag.mjs\`, which scans the commit for private words and records that in the tag`;
  const recorded = new RegExp(`^${SCAN_TRAILER}: passed on ([0-9a-f]{40})$`, "m").exec(message)?.[1] ?? null;
  if (recorded === null) return `${tag} doesn't record the private-word scan: cut it with \`node scripts/release/tag.mjs\``;
  if (recorded !== commit) return `${tag} records a scan of ${recorded.slice(0, 12)}, but it points at ${commit.slice(0, 12)}: cut it again on the commit it tags`;
  return null;
}

const git = (args, { allowFailure = false } = {}) => {
  const result = spawnSync("git", args, { cwd: REPO_ROOT, encoding: "utf8" });
  if (result.status !== 0 && !allowFailure) throw new Error(`git ${args.join(" ")} failed: ${result.stderr.trim()}`);
  return result.status === 0 ? result.stdout.trim() : null;
};

function verify(tag) {
  const ref = `refs/tags/${tag}`;
  const type = git(["cat-file", "-t", ref], { allowFailure: true });
  if (type === null) throw new Error(`there is no tag ${tag} in this checkout`);
  const problem = tagProblem({ tag, type, message: type === "tag" ? git(["tag", "-l", "--format=%(contents)", tag]) : "", commit: git(["rev-parse", `${ref}^{commit}`]), version: releaseVersion() });
  if (problem) throw new Error(problem);
  process.stdout.write(`[openbots] ${tag} is OpenBots ${releaseVersion()} and records the private-word scan of its commit\n`);
}

function cut({ remote, dryRun }) {
  const version = releaseVersion();
  const tag = `v${version}`;
  const head = git(["rev-parse", "HEAD"]);
  if (git(["status", "--porcelain"]) !== "") throw new Error("the checkout has uncommitted changes: a release is cut from a clean commit");
  git(["fetch", "--quiet", remote, "main", "--tags"]);
  const main = git(["rev-parse", `${remote}/main`]);
  if (head !== main) throw new Error(`HEAD is ${head.slice(0, 12)}, but ${remote}/main is ${main.slice(0, 12)}: a release is cut from ${remote}/main`);
  if (git(["rev-parse", "--verify", "--quiet", `refs/tags/${tag}`], { allowFailure: true }) !== null) throw new Error(`${tag} exists already: bump the version in apps/openbots, apps/bot-web and apps/desktop first`);
  // Release mode: no list or OPEN_BOTS_PRIVATE_SCAN=skip is a failure, never a pass.
  const scan = spawnSync(process.execPath, [path.join(REPO_ROOT, "scripts", "scan-private.mjs"), "--release"], { cwd: REPO_ROOT, stdio: "inherit" });
  if (scan.status !== 0) throw new Error("the private-word scan didn't pass (above): nothing was tagged");
  if (dryRun) return void process.stdout.write(`[openbots] --dry-run: would tag ${head.slice(0, 12)} as ${tag}\n`);
  git(["tag", "-a", tag, "-m", tagMessage(version, head), head]);
  process.stdout.write(
    [
      `[openbots] tagged ${head.slice(0, 12)} as ${tag}`,
      `[openbots] next: git push ${remote} ${tag}`,
      `[openbots] the release workflow then builds every file and attaches them to a DRAFT release; read it, then: gh release edit ${tag} --draft=false`,
      "",
    ].join("\n"),
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { verify: { type: "string" }, remote: { type: "string", default: "github" }, "dry-run": { type: "boolean", default: false } } });
    if (values.verify !== undefined) verify(values.verify);
    else cut({ remote: values.remote, dryRun: values["dry-run"] });
  } catch (error) {
    process.stderr.write(`[openbots] error: ${error.message}\n`);
    process.exit(1);
  }
}
