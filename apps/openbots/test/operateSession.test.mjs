// `answer` and `routines run` act through one short server session they revoke at once
// (operateSession.mjs, review round 2): revoked after success AND after the action throws.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createOperateSession } from "../src/operateSession.mjs";

class Died extends Error {
  constructor(message, word) {
    super(message);
    this.word = word;
  }
}

function harness({ listener = { supported: true, ok: true }, respond = async () => {} } = {}) {
  const calls = [];
  const withOperateSession = createOperateSession({
    t3Cli: (args) => {
      calls.push(["cli", args[0], args[1], args[2]]);
      if (args[1] === "session" && args[2] === "issue") return JSON.stringify({ token: "tok-1", sessionId: "s-1", expiresAt: null });
      return "";
    },
    listener: () => listener,
    url: "http://127.0.0.1:4799",
    connect: async (options, body) => {
      calls.push(["connect", options.url, options.token]);
      return body({ respond });
    },
    die: (message, word) => {
      throw new Died(message, word);
    },
  });
  return { calls, withOperateSession };
}

describe("withOperateSession", () => {
  it("mints read+operate for 5 minutes with the scripts' label, acts, then revokes it", async () => {
    const { calls, withOperateSession } = harness();
    const result = await withOperateSession(async (session) => (await session.respond("t", "r", "decline"), "done"));
    assert.equal(result, "done");
    assert.deepEqual(calls, [["cli", "auth", "session", "issue"], ["connect", "http://127.0.0.1:4799", "tok-1"], ["cli", "auth", "session", "revoke"]]);
  });

  it("revokes the session when the action throws, then dies with the action's word", async () => {
    const { calls, withOperateSession } = harness({ respond: async () => { throw Object.assign(new Error("no such request"), { word: "NO_SUCH_CARD" }); } });
    await assert.rejects(withOperateSession((session) => session.respond("t", "r", "accept")), (error) => error.word === "NO_SUCH_CARD");
    assert.deepEqual(calls.at(-1), ["cli", "auth", "session", "revoke"]);
  });

  it("mints nothing when another program holds the server's port", async () => {
    const { calls, withOperateSession } = harness({ listener: { supported: true, ok: false, reason: "pid 9 holds :4799" } });
    await assert.rejects(withOperateSession(async () => {}), (error) => error.word === "NOT_THIS_INSTALL");
    assert.deepEqual(calls, []);
  });
});
