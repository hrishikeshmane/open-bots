// Status words (statusWords.mjs): one stable word and next step per failure, never a stack.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { failureText, httpWord, knownWord, nextStep, STATUS_WORDS, StatusError, wordOf } from "../src/statusWords.mjs";

describe("status words", () => {
  it("prints what happened, then the word and its next step, without a stack unless verbose", () => {
    const error = new Error("boom");
    const plain = failureText(error, "INTERNAL");
    assert.equal(plain.lines, `[openbots] error: boom\n[openbots] ${STATUS_WORDS.INTERNAL} (INTERNAL)\n`);
    assert.doesNotMatch(plain.lines, /\n\s+at\s/);
    assert.match(failureText(error, "INTERNAL", { verbose: true }).text, /^Error: boom\n\s+at\s/);
    // a child's stderr keeps its message lines, never its stack frames
    assert.equal(failureText("the server's `auth` failed:\nbad session\n    at main (x.js:1:1)", "SERVER_COMMAND_FAILED").text, "the server's `auth` failed:\nbad session");
  });

  it("says the next step once, on the word's line: the message keeps only what happened", () => {
    const said = (message, word) => failureText(message, word).text;
    assert.equal(said("this install isn't running: `openbots start` first", "SERVER_NOT_RUNNING"), "this install isn't running");
    assert.equal(said("this install isn't running (it was stopped); `openbots start` starts it", "SERVER_NOT_RUNNING"), "this install isn't running (it was stopped)");
    assert.equal(said("this install (~/x) hasn't started yet; start it first (`npm run openbots -- start`)", "SERVER_NOT_RUNNING"), "this install (~/x) hasn't started yet", "the dev stack's spelling");
    assert.equal(said("OpenBots isn't set up on this computer yet: `openbots setup` sets it up and opens it", "SERVER_MISSING"), "OpenBots isn't set up on this computer yet");
    assert.equal(said("the service x didn't come up within 2 minutes. See ~/log (`openbots logs --service`)", "SERVICE_FAILED"), "the service x didn't come up within 2 minutes. See ~/log", "a closing aside");
    assert.equal(said("the disk holding ~/s is full, so the server couldn't save anything: free up some space on it, then run this again", "DISK_FULL"), "the disk holding ~/s is full, so the server couldn't save anything", "no command, the step's own words");
    assert.equal(failureText(new Error("remote access is off: `openbots url` turns it on"), "REMOTE_OFF").lines, `[openbots] error: remote access is off\n[openbots] ${STATUS_WORDS.REMOTE_OFF} (REMOTE_OFF)\n`);
  });

  it("keeps a clause that says more than the word's step", () => {
    const kept = (message, word) => assert.equal(failureText(message, word).text, message);
    kept('unknown command "strat": did you mean `openbots start`?', "USAGE"); // another command
    kept("predates pairing tickets: `openbots restart` updates it, then pair again", "SERVER_UNHEALTHY"); // a sequence
    kept("this install isn't running: `openbots start` first, then `openbots url`", "SERVER_NOT_RUNNING");
    kept("no paired browser has session s1: `openbots sessions` lists them (the launcher's own sessions are never revoked here)", "NO_SUCH_SESSION"); // an aside
    kept("was never started, so there is nothing to restart: use `openbots start` (with --port, --web-port and --control-port to pick its ports).", "NOTHING_TO_RESTART"); // options
    kept("isn't running; `openbots start` starts it, or drop --port (this install runs on :4774)", "SERVER_NOT_RUNNING");
    kept("--port is not a port: \"99999\"", "USAGE"); // what happened, no step
    kept("`openbots start` first", "SERVER_NOT_RUNNING"); // no clause: nothing would be left
    kept(": `openbots start` first", "SERVER_NOT_RUNNING");
    kept("the server's `auth` failed:\nerror: `openbots start` first", "SERVER_NOT_RUNNING"); // a child's lines, as they came
    kept("isn't running: `openbots start` with --port 4774", "SERVER_NOT_RUNNING"); // an option the step doesn't name
    kept("the server (pid 5: `openbots status` names it) didn't answer", "SERVER_NOT_RUNNING"); // a ": " inside parentheses
    assert.equal(failureText("`echo (` broke: `openbots start` first", "SERVER_NOT_RUNNING").text, "`echo (` broke", "a ( inside code opens nothing");
  });

  it("BAD_MANIFEST's next step is one that works: a packed tarball, never \"a checkout\" (QA P3-3)", () => {
    assert.match(STATUS_WORDS.BAD_MANIFEST, /npm run pack/);
    assert.match(STATUS_WORDS.BAD_MANIFEST, /openbots skills install` from the unpacked tarball/);
    assert.doesNotMatch(STATUS_WORDS.BAD_MANIFEST, /writes it in a checkout/);
  });

  it("never prints an unknown word: a typo is INTERNAL", () => {
    assert.equal(knownWord("NOPE"), "INTERNAL");
    assert.equal(nextStep("NOPE"), STATUS_WORDS.INTERNAL);
    assert.equal(new StatusError("NOPE", "x").word, "INTERNAL");
  });

  it("takes an error's own word, then an UPPER_SNAKE code the table has, then the fallback", () => {
    assert.equal(wordOf(new StatusError("HASH_MISMATCH", "x"), "UPDATE_FAILED"), "HASH_MISMATCH");
    assert.equal(wordOf({ code: "NO_SUCH_BOT" }, "INTERNAL"), "NO_SUCH_BOT");
    assert.equal(wordOf({ code: "ENOENT" }, "UPDATE_FAILED"), "UPDATE_FAILED");
  });

  it("gives every launcher API error a word: its own, a known code's, else its HTTP status's", () => {
    assert.equal(httpWord(404, { error: "not found" }), "NOT_FOUND");
    assert.equal(httpWord(403, { error: "x", code: "local_only" }), "LOCAL_ONLY");
    assert.equal(httpWord(409, { error: "x", code: "not_paired" }), "CHANNEL_NOT_PAIRED");
    assert.equal(httpWord(400, { error: "x", word: "NEEDS_USER_APPROVAL" }), "NEEDS_USER_APPROVAL");
    assert.equal(httpWord(500, { error: "internal error" }), "INTERNAL");
  });

  it("words the owner reads say OpenBots' names only", () => {
    for (const [word, next] of Object.entries(STATUS_WORDS)) {
      assert.match(word, /^[A-Z][A-Z_]+$/);
      assert.doesNotMatch(next, /\bT3\b|\bthread/i, word);
    }
  });
});
