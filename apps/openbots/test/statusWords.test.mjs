// Status words (statusWords.mjs): one stable word and next step per failure, never a stack.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { failureText, httpWord, knownWord, nextStep, STATUS_WORDS, StatusError, wordOf } from "../src/statusWords.mjs";

describe("status words", () => {
  it("prints what happened, then the word and its next step, without a stack unless verbose", () => {
    const error = new Error("boom");
    const plain = failureText(error, "INTERNAL");
    assert.equal(plain.lines, `[openbots] error: boom\n[openbots] INTERNAL: ${STATUS_WORDS.INTERNAL}\n`);
    assert.doesNotMatch(plain.lines, /\n\s+at\s/);
    assert.match(failureText(error, "INTERNAL", { verbose: true }).text, /^Error: boom\n\s+at\s/);
    // a child's stderr keeps its message lines, never its stack frames
    assert.equal(failureText("the server's `auth` failed:\nbad session\n    at main (x.js:1:1)", "SERVER_COMMAND_FAILED").text, "the server's `auth` failed:\nbad session");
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
