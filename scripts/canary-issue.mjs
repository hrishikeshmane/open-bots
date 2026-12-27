#!/usr/bin/env node
// Makes a red server canary get noticed (.github/workflows/t3-canary.yml): one open issue while it is red.
//
//   node scripts/canary-issue.mjs first-error <log>   the canary job, on a failure: prints
//                                                     `first_error=<line>` for $GITHUB_OUTPUT
//   node scripts/canary-issue.mjs report              the notice job: opens, comments on or closes the
//                                                     issue. Reads CANARY_RESULT (the job's result),
//                                                     CANARY_FIRST_ERROR, CANARY_RUN_URL, GH_REPO, GH_TOKEN
//
// The canary job runs upstream's code, so nothing it hands over is trusted: the line is cleaned and cut
// again here, shown only as inline code (no @name, link or markup in it works), and reaches `gh` as
// JSON on stdin, never in an argument or a shell. Node built-ins only: this job installs nothing.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

export const ISSUE_TITLE = "The server canary is red";
/** Who opens it: the workflow's own token. Anyone can open an issue with this title; only this one is ours. */
export const ISSUE_AUTHOR = "github-actions[bot]";
export const MAX_LINE = 200;
const NO_LINE = "no error line found in the log";
const NOT_FINISHED = "the canary was cancelled or ran out of time";

/** `text` as one harmless line: no escape codes, control or invisible characters, no backtick, at most MAX_LINE characters. */
export function cleanLine(text) {
  const line = String(text ?? "")
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\p{Cf}/gu, "")
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ")
    .replaceAll("`", "'")
    .trim();
  const characters = Array.from(line);
  return characters.length > MAX_LINE ? `${characters.slice(0, MAX_LINE - 1).join("")}…` : line;
}

// The most telling kind first; within a kind, the first in the log.
const KINDS = [/\berror TS\d+:/, /^(?:✖|×|not ok\b|FAIL\b)(?! failing tests)/, /^\[openbots\] error:/, /^(?:npm error|npm ERR!|ERR_PNPM|Error: ERR_PNPM|[A-Za-z]*Error:)/];

/** The first error line of a job's log, without what changes on every run (a test's duration). */
export function firstErrorLine(log) {
  const lines = String(log)
    .split("\n")
    .map((line) => cleanLine(line).replace(/ \(?\d+(?:\.\d+)?m?s\)?$/, ""));
  for (const kind of KINDS) {
    const found = lines.find((line) => kind.test(line));
    if (found !== undefined) return found;
  }
  return "";
}

const markOf = (line) => createHash("sha256").update(line).digest("hex").slice(0, 16);
// Anchored to the end: the line above it is untrusted and could hold a mark of its own.
const MARK = /<!-- canary-line:([0-9a-f]{16}) -->\s*$/;

function issueBody(line, runUrl) {
  return [
    "The canary compiles and tests OpenBots against the newest server code, so a break is seen before a bump.",
    "",
    `First error: \`${line}\``,
    `Run: ${runUrl}`,
    "",
    "The workflow keeps this one issue: it comments when the first error changes and closes it when a run passes. How to bump: docs/dev/t3-bump.md.",
    "",
    `<!-- canary-line:${markOf(line)} -->`,
  ].join("\n");
}

/** What to do: `api(method, path, body?)` answers parsed JSON. Returns the action's name. */
export function report({ result, firstError, runUrl, repo, api }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? "")) throw new Error("GH_REPO must be owner/name");
  if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/\d+$/.test(runUrl ?? "")) throw new Error("CANARY_RUN_URL is not a run's address");
  if (!["success", "failure", "cancelled"].includes(result)) throw new Error(`the canary's result is ${JSON.stringify(result)}, not one this reports`);
  const issues = api("GET", `repos/${repo}/issues?state=open&creator=${encodeURIComponent(ISSUE_AUTHOR)}&per_page=100`);
  const open = issues.find((issue) => issue.title === ISSUE_TITLE && issue.user?.login === ISSUE_AUTHOR && issue.pull_request === undefined);
  if (result === "success") {
    if (open === undefined) return "nothing";
    api("POST", `repos/${repo}/issues/${open.number}/comments`, { body: `The canary passes again: ${runUrl}` });
    api("PATCH", `repos/${repo}/issues/${open.number}`, { state: "closed", state_reason: "completed" });
    return "closed";
  }
  const line = result === "cancelled" ? NOT_FINISHED : cleanLine(firstError) || NO_LINE;
  if (open === undefined) {
    api("POST", `repos/${repo}/issues`, { title: ISSUE_TITLE, body: issueBody(line, runUrl) });
    return "opened";
  }
  if (MARK.exec(open.body ?? "")?.[1] === markOf(line)) return "unchanged";
  api("POST", `repos/${repo}/issues/${open.number}/comments`, { body: `The first error changed: \`${line}\`\nRun: ${runUrl}` });
  api("PATCH", `repos/${repo}/issues/${open.number}`, { body: issueBody(line, runUrl) });
  return "commented";
}

/** `gh api` with the body as JSON on stdin. */
function ghApi(method, route, body) {
  const out = execFileSync("gh", ["api", "--method", method, route, ...(body === undefined ? [] : ["--input", "-"])], {
    encoding: "utf8",
    input: body === undefined ? "" : JSON.stringify(body),
    maxBuffer: 32 * 1024 * 1024,
    stdio: ["pipe", "pipe", "inherit"],
  });
  return JSON.parse(out);
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, file] = process.argv.slice(2);
  if (command === "first-error" && file !== undefined) {
    console.log(`first_error=${fs.existsSync(file) ? firstErrorLine(fs.readFileSync(file, "utf8")) : ""}`);
  } else if (command === "report") {
    const { CANARY_RESULT: result, CANARY_FIRST_ERROR: firstError, CANARY_RUN_URL: runUrl, GH_REPO: repo } = process.env;
    console.log(`canary issue: ${report({ result, firstError, runUrl, repo, api: ghApi })}`);
  } else {
    console.error("usage: canary-issue.mjs first-error <log> | report");
    process.exit(2);
  }
}
