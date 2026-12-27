// The red canary's one issue (scripts/canary-issue.mjs, .github/workflows/t3-canary.yml `notice`): what
// is opened, commented and closed, that the untrusted error line stays harmless text, and that the job
// holding the write token runs nothing of upstream's. A stand-in `gh` on PATH: no request leaves.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { cleanLine, firstErrorLine, ISSUE_AUTHOR, ISSUE_TITLE, MAX_LINE, report } from "../canary-issue.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCRIPT = path.join(ROOT, "scripts", "canary-issue.mjs");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-canary-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const RUN = "https://github.com/o/r/actions/runs/12";
const ESC = "\u001b";

/** A tracker in memory: `api` as report() calls it, and what it did. */
function tracker(issues = []) {
  const writes = [];
  const api = (method, route, body) => {
    if (method === "GET") return issues.filter((issue) => issue.state === "open");
    writes.push({ method, route, body });
    if (method === "POST" && route.endsWith("/issues")) issues.push({ number: issues.length + 1, state: "open", user: { login: ISSUE_AUTHOR }, ...body });
    if (method === "PATCH") Object.assign(issues.find((issue) => route.endsWith(`/issues/${issue.number}`)), body);
    return {};
  };
  const run = (result, firstError = "") => report({ result, firstError, runUrl: RUN, repo: "o/r", api });
  return { issues, writes, run };
}

describe("the red canary's issue", () => {
  it("opens one, stays quiet on the same error, comments when it changes, closes on a pass", () => {
    const t = tracker();
    assert.equal(t.run("success"), "nothing");
    assert.equal(t.run("failure", "a.ts(1,1): error TS1: x"), "opened");
    assert.equal(t.run("failure", "a.ts(1,1): error TS1: x"), "unchanged");
    assert.equal(t.writes.length, 1);
    assert.equal(t.run("failure", "b.ts(1,1): error TS2: y"), "commented");
    assert.match(t.writes[1].body.body, /^The first error changed: `b\.ts\(1,1\): error TS2: y`\nRun: https:/);
    // The change is remembered: the next run with it is quiet, and going back is a change again.
    assert.equal(t.run("failure", "b.ts(1,1): error TS2: y"), "unchanged");
    assert.equal(t.run("failure", "a.ts(1,1): error TS1: x"), "commented");
    assert.equal(t.run("success"), "closed");
    assert.equal(t.issues.length, 1);
    assert.equal(t.issues[0].state, "closed");
    // Red again: a new issue, never a closed one written to.
    assert.equal(t.run("failure", "a.ts(1,1): error TS1: x"), "opened");
    assert.equal(t.issues.length, 2);
  });

  it("says so when there is no error line, or the run was cut off", () => {
    const t = tracker();
    assert.equal(t.run("failure", ""), "opened");
    assert.match(t.issues[0].body, /`no error line found in the log`/);
    assert.equal(t.run("cancelled", "ignored"), "commented");
    assert.match(t.writes.at(-2).body.body, /`the canary was cancelled or ran out of time`/);
  });

  it("never takes someone else's issue, or a pull request, with the same title for its own", () => {
    const theirs = { number: 1, state: "open", title: ISSUE_TITLE, body: "", user: { login: "someone" } };
    const pull = { number: 2, state: "open", title: ISSUE_TITLE, body: "", user: { login: ISSUE_AUTHOR }, pull_request: {} };
    const t = tracker([theirs, pull]);
    assert.equal(t.run("success"), "nothing");
    assert.equal(t.run("failure", "x: error TS1: y"), "opened");
    assert.deepEqual([theirs.body, pull.body], ["", ""]);
  });

  it("refuses a repo, run address or result that isn't one, before any request", () => {
    const api = () => assert.fail("no request");
    const good = { result: "failure", firstError: "", runUrl: RUN, repo: "o/r", api };
    assert.throws(() => report({ ...good, repo: "o/r/../x" }), /GH_REPO/);
    assert.throws(() => report({ ...good, runUrl: "https://evil.example/actions/runs/1" }), /CANARY_RUN_URL/);
    assert.throws(() => report({ ...good, result: "skipped" }), /result/);
  });
});

describe("the error line is untrusted text", () => {
  it("is one line, without escape codes, control or invisible characters, or a backtick, and cut", () => {
    assert.equal(cleanLine(`${ESC}[31mred${ESC}[0m\r\n@someone\u0000\u0007 \u202Eabc\u200B`), "red @someone abc");
    assert.equal(cleanLine("a\u2028b\u2029c\u0085d"), "a b c d");
    assert.equal(cleanLine("`` ` @someone"), "'' ' @someone");
    assert.equal(Array.from(cleanLine("😀".repeat(500))).length, MAX_LINE);
    assert.equal(cleanLine(undefined), "");
  });

  it("can't leave its inline code, in the issue or a comment", () => {
    const hostile = "error TS1: ` @someone [x](https://evil.example) <img src=x>\n\n# big `";
    const t = tracker();
    t.run("failure", hostile);
    t.run("failure", `${hostile} again`);
    for (const { body } of t.writes) {
      const line = body.body.split("\n").find((entry) => entry.includes("@someone"));
      assert.match(line, /^(?:First error|The first error changed): `[^`]*`$/);
      assert.equal(body.body.split("\n").filter((entry) => entry.includes("evil.example")).length, 1);
      assert.ok(!/^#/m.test(body.body));
    }
  });

  it("can't pose as the remembered line", () => {
    const real = tracker();
    real.run("failure", "error TS1: next");
    const mark = /<!-- canary-line:\w+ -->/.exec(real.issues[0].body)[0];
    const t = tracker();
    t.run("failure", `error TS1: ${mark}`);
    assert.equal(t.run("failure", "error TS1: next"), "commented");
  });
});

describe("the first error of a log", () => {
  it("is the first type error, else the first failed test without its time, else the script's own last word", () => {
    assert.equal(firstErrorLine("ok\nError: boom\nsrc/a.ts(1,2): error TS1: x\nsrc/b.ts(1,2): error TS2: y\n"), "src/a.ts(1,2): error TS1: x");
    assert.equal(firstErrorLine(`Error: boom\n${ESC}[31m  ✖ breaks (12.5ms)${ESC}[39m\n✖ later (1ms)`), "✖ breaks");
    assert.equal(firstErrorLine("✖ failing tests:\n[openbots] error: typecheck failed (exit 1)."), "[openbots] error: typecheck failed (exit 1).");
    assert.equal(firstErrorLine("✔ errors map to safe fields\nall good"), "");
  });

  it("goes to GITHUB_OUTPUT as exactly one line, a missing log too", () => {
    const log = path.join(dir, "canary.log");
    fs.writeFileSync(log, "a.ts(1,1): error TS1: x\rfirst_error=forged\nother=forged\n");
    const run = (file) => spawnSync(process.execPath, [SCRIPT, "first-error", file], { encoding: "utf8" });
    assert.equal(run(log).stdout, "first_error=a.ts(1,1): error TS1: x first_error=forged\n");
    assert.equal(run(path.join(dir, "none.log")).stdout, "first_error=\n");
  });
});

describe("through gh", () => {
  it("the line reaches gh only as JSON on stdin, never as an argument", () => {
    const bin = path.join(dir, "bin");
    fs.mkdirSync(bin);
    const record = path.join(dir, "gh.ndjson");
    fs.writeFileSync(
      path.join(bin, "gh"),
      `#!${process.execPath}\nconst fs = require("node:fs");\nconst args = process.argv.slice(2);\nconst input = args.includes("--input") ? fs.readFileSync(0, "utf8") : "";\nfs.appendFileSync(${JSON.stringify(record)}, JSON.stringify({ args, input }) + "\\n");\nconsole.log(args.includes("GET") ? "[]" : "{}");\n`,
      { mode: 0o755 },
    );
    const touched = path.join(dir, "touched");
    const line = `error TS1: $(touch ${touched}) \`touch ${touched}\` '; touch ${touched} #`;
    const result = spawnSync(process.execPath, [SCRIPT, "report"], {
      encoding: "utf8",
      env: { ...process.env, PATH: bin, CANARY_RESULT: "failure", CANARY_FIRST_ERROR: line, CANARY_RUN_URL: RUN, GH_REPO: "o/r", GH_TOKEN: "stand-in" },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, "canary issue: opened\n");
    const calls = fs.readFileSync(record, "utf8").trim().split("\n").map((entry) => JSON.parse(entry));
    assert.deepEqual(calls.map(({ args }) => args), [
      ["api", "--method", "GET", "repos/o/r/issues?state=open&creator=github-actions%5Bbot%5D&per_page=100"],
      ["api", "--method", "POST", "repos/o/r/issues", "--input", "-"],
    ]);
    assert.equal(JSON.parse(calls[1].input).title, ISSUE_TITLE);
    assert.ok(JSON.parse(calls[1].input).body.includes("error TS1: $(touch"));
    assert.ok(!fs.existsSync(touched));
  });
});

describe("the workflow", () => {
  const text = fs.readFileSync(path.join(ROOT, ".github", "workflows", "t3-canary.yml"), "utf8");
  const canary = text.slice(text.indexOf("\n  canary:\n"), text.indexOf("\n  notice:\n"));
  const notice = text.slice(text.indexOf("\n  notice:\n"));

  it("the job that runs upstream's code holds no write token, and hands over only the line", () => {
    assert.doesNotMatch(canary, /permissions:|GH_TOKEN|github\.token|secrets\./);
    assert.match(canary, /outputs:\n(?: {6}#.*\n)* {6}first_error: \$\{\{ steps\.first-error\.outputs\.first_error \}\}\n {4}env:/);
  });

  it("the job that can write runs our one script and nothing else, on main only", () => {
    assert.match(notice, /needs: canary\n {4}if: always\(\) && github\.ref == 'refs\/heads\/main'\n/);
    assert.deepEqual([...notice.matchAll(/\brun: (.*)/g)].map((match) => match[1]), ["node scripts/canary-issue.mjs report"]);
    assert.deepEqual([...notice.matchAll(/\buses: ([\w/-]+)@/g)].map((match) => match[1]), ["actions/checkout"]);
    assert.match(notice, /submodules: false/);
    // Untrusted: through the environment, never into a script's text.
    assert.match(notice, /CANARY_FIRST_ERROR: \$\{\{ needs\.canary\.outputs\.first_error \}\}/);
    assert.equal(notice.split("needs.canary.outputs").length, 2);
  });
});
