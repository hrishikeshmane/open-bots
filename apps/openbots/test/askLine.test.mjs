// The CLI's one-line questions (src/askLine.mjs): a closed input answers "" (the default) instead of
// leaving a promise that never settles (release-check: uninstall on a closed stdin printed Node's
// "Detected unsettled top-level await" and exited).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as path from "node:path";
import { PassThrough } from "node:stream";
import { describe, it } from "node:test";

import { askLine } from "../src/askLine.mjs";

const sink = () => {
  const out = new PassThrough();
  let text = "";
  out.on("data", (chunk) => (text += chunk));
  return { out, text: () => text };
};

describe("askLine", () => {
  it("returns the line typed", async () => {
    const input = new PassThrough();
    const { out } = sink();
    const answer = askLine("Remove? [y/N] ", { input, output: out });
    input.write("y\n");
    assert.equal(await answer, "y");
  });

  it("answers the default (\"\") when input ends before a line, and ends the prompt's line", async () => {
    const input = new PassThrough();
    const { out, text } = sink();
    const answer = askLine("Remove? [y/N] ", { input, output: out });
    input.end();
    assert.equal(await answer, "");
    assert.match(text(), /Remove\? \[y\/N\] \n$/);
  });

  it("in a process whose stdin is closed, settles: no unsettled top-level await", () => {
    const module = path.join(import.meta.dirname, "..", "src", "askLine.mjs");
    const run = spawnSync(process.execPath, ["--input-type=module", "-e", `const { askLine } = await import(${JSON.stringify(module)}); const a = await askLine("Remove? [y/N] "); console.log("answer=" + JSON.stringify(a));`], { input: "", encoding: "utf8", timeout: 20_000 });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /answer=""/);
    assert.doesNotMatch(run.stderr, /unsettled top-level await/);
  });
});
