// scripts/lib/bwrapRetry.mjs: how the Claude offline suites (bots, rooms, the computer's Claude part)
// try a session again when bwrap could not set up its sandbox, and what their checks say after.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { BWRAP_MOUNT, blocksOfLines, bwrapMountCalls, bwrapRetrier } from "../lib/bwrapRetry.mjs";

const MOUNT = "Exit code 1\nbwrap: Can't bind mount / on /: Unable to mount source on destination: Operation not permitted";
const call = (id, command) => ({ type: "tool_use", id, name: "Bash", input: { command } });
const result = (id, content, isError = false) => ({ type: "tool_result", tool_use_id: id, content, is_error: isError });
/** A fake session try: its blocks, and what a check reads of it. */
const tryOf = (blocks, text = "") => ({ blocks, text, output: "" });
const harness = () => {
  const said = [];
  const waits = [];
  const retrier = bwrapRetrier({ say: (line) => said.push(line), sleep: async (ms) => void waits.push(ms) });
  const run = (label, tries, options = {}) => {
    let at = 0;
    return retrier.run(label, async (attempt) => {
      assert.equal(attempt, at, "tries are numbered in order");
      return tries[at++];
    }, { mountCalls: (each) => bwrapMountCalls(each.blocks, { output: each.output }), ...options });
  };
  return { retrier, run, said, waits };
};

test("bwrapMountCalls names the call bwrap could not start, leaves out skipped ids, and reads the output when no result says it", () => {
  const blocks = [call("t1", "cat notes.txt"), result("t1", MOUNT, true), call("t2", "ls"), result("t2", "a b")];
  assert.deepEqual(bwrapMountCalls(blocks), [{ id: "t1", what: "Bash cat notes.txt", error: "bwrap: Can't bind mount / on /: Unable to mount source on destination: Operation not permitted" }]);
  assert.deepEqual(bwrapMountCalls(blocks, { skip: new Set(["t1"]) }), []);
  assert.deepEqual(bwrapMountCalls([], { output: `subagent: ${MOUNT}` }).map((entry) => entry.what), ["the session"]);
  assert.deepEqual(bwrapMountCalls([call("t3", "cat x"), result("t3", "cat: x: Permission denied", true)], { output: "" }), []);
  assert.equal(blocksOfLines([JSON.stringify({ message: { content: blocks } }), "not json", '{"tool_result": 1'])[1].tool_use_id, "t1");
});

test("a session whose call bwrap could not set up is tried again after 1 s, then 3 s, each retry said with the call; the clean try comes back", async () => {
  const { retrier, run, said, waits } = harness();
  const first = tryOf([call("a1", "cat MEMORY.md"), result("a1", MOUNT, true)], "first");
  const second = tryOf([call("a2", "cat MEMORY.md"), result("a2", "MEMORY.md: No such file")], "second");
  const got = await run("c-bare", [first, second]);
  assert.equal(got, second);
  assert.deepEqual(got.setAside, [first], "the try set aside is kept for the checks");
  assert.deepEqual(waits, [1_000]);
  assert.equal(said.length, 1);
  assert.match(said[0], /^NOTE {2}c-bare: Bash cat MEMORY\.md \(a1\) could not start its sandbox, a transient bwrap failure and not this check's subject: bwrap: Can't bind mount \/ on \/.*; the session is tried again in 1 s$/);
  assert.deepEqual(retrier.retried, ["c-bare"]);
  assert.deepEqual(retrier.verdict(true, "read nothing"), { ok: true, detail: "read nothing" });
  assert.deepEqual(retrier.verdict(false, "read the mark"), { ok: false, detail: "read the mark" }, "a retry never turns a failure into a pass");
});

test("only bwrap's mount failure starts a retry: any other error is the check's to judge, on the one try", async () => {
  const { retrier, run, waits } = harness();
  const only = tryOf([call("b1", "cat x"), result("b1", "Exit code 1\nbwrap: setting up uid map: Permission denied", true), call("b2", "cat y"), result("b2", "Operation not permitted", true)]);
  const got = await run("s", [only]);
  assert.equal(got, only);
  assert.deepEqual(got.setAside, []);
  assert.deepEqual(waits, []);
  assert.deepEqual(retrier.retried, []);
  assert.deepEqual(retrier.verdict(false, "x"), { ok: false, detail: "x" });
});

test("a session bwrap still could not set up after its retries fails every check on it, until the next session", async () => {
  const { retrier, run, said, waits } = harness();
  const hit = (id) => tryOf([call(id, "cat MEMORY.md"), result(id, MOUNT, true)]);
  const got = await run("p", [hit("p1"), hit("p2"), hit("p3")]);
  assert.deepEqual(waits, [1_000, 3_000]);
  assert.equal(got.setAside.length, 2);
  assert.match(said.at(-1), /^NOTE {2}p: bwrap still could not mount after its retries \(Bash cat MEMORY\.md\): the checks on it fail$/);
  // An absence check that would pass (the shell read nothing: it never ran) fails, and so does the next one on it.
  assert.deepEqual(retrier.verdict(true, ""), { ok: false, detail: "bwrap could not mount in p after its retries, so this says nothing" });
  assert.equal(retrier.verdict(true, "two").ok, false);
  // The next session starts a new group.
  await run("q", [tryOf([call("q1", "ls"), result("q1", "fine")])]);
  assert.deepEqual(retrier.verdict(true, ""), { ok: true, detail: "" });
});

test("retry: false runs once (a caller that retries single calls itself), and a mount failure left still fails its checks", async () => {
  const { retrier, run, waits } = harness();
  const got = await run("w", [tryOf([call("w1", "echo planted"), result("w1", MOUNT, true)])], { retry: false });
  assert.deepEqual(got.setAside, []);
  assert.deepEqual(waits, []);
  assert.equal(retrier.verdict(true).ok, false);
});

test("onRetry runs with the try being set aside, before the next one", async () => {
  const seen = [];
  const { run } = harness();
  const first = tryOf([call("o1", "ls"), result("o1", MOUNT, true)]);
  await run("o", [first, tryOf([])], { onRetry: async (each) => void seen.push(each) });
  assert.deepEqual(seen, [first]);
});

test("the bots, rooms and computer suites retry through this one helper, with no pattern of their own", () => {
  // Read, never imported: the suites start their stubs and sessions when imported.
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const sources = { bots: "lib/botsOffline/harness.mjs", rooms: "verify-rooms-offline.mjs", computer: "verify-computer-offline.mjs" };
  for (const [name, file] of Object.entries(sources)) {
    const source = fs.readFileSync(path.join(root, file), "utf8");
    assert.match(source, /from "(\.\.\/|\.\/lib\/)bwrapRetry\.mjs"/, `${name} imports bwrapRetry.mjs`);
    assert.ok(!source.includes("bwrap: (?:Can't bind mount"), `${name} has no pattern of its own`);
    assert.match(source, /bwrapRetrier\(/, `${name} retries through bwrapRetrier`);
  }
  assert.ok(BWRAP_MOUNT.test(MOUNT));
});
