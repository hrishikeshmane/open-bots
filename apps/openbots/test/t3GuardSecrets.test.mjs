import assert from "node:assert/strict";
import { before, describe, it } from "node:test";

import { T3_DENIED_TOOLS, T3_GUARDED_TOOLS } from "../src/control/botsSettings.mjs";
import { loadPermissionsKit } from "../src/control/permissions.mjs";
import { decide, guardAllowRead } from "../src/control/t3Guard/index.mjs";
import * as secrets from "../src/control/t3Guard/secrets.mjs";

const ctxFor = ({ level = "important", origin = "owner", subagent = false, nativeAgent = false } = {}) => ({
  botId: "alpha",
  projectId: "p-alpha",
  threadId: "t-alpha",
  runId: "run-a",
  origin,
  subagent,
  nativeAgent,
  level,
});

const ask = (extra = {}) => ({ label: "OpenAI API key", reason: "To run the summarizer script", delivery: "file", ...extra });

describe("T3 guard: secrets (B-DESIGN §3 B4)", () => {
  let permissions;
  before(async () => (permissions = await loadPermissionsKit()));
  // The policy as it runs once the tool opens (TOOLS is empty while it is closed).
  const opened = { secrets: { ...secrets, TOOLS: ["request_secret"] } };
  const verdict = (input, ctx = {}) => decide({ tool: "request_secret", input }, ctxFor(ctx), { permissions, groups: opened });

  it("keeps request_secret closed: its file lands in a dir every Bot shares, so no sandbox read is re-allowed", () => {
    assert.deepEqual([...secrets.TOOLS], []);
    assert.deepEqual([...secrets.SANDBOX_ALLOW_READ], []);
    assert.deepEqual([...secrets.VERIFY_CASES], []);
    assert.ok(T3_DENIED_TOOLS.includes("mcp__t3-code__request_secret"));
    assert.ok(!T3_GUARDED_TOOLS.includes("mcp__t3-code__request_secret"));
    assert.deepEqual(guardAllowRead({ t3Home: "/x/t3home" }, { secrets }), []);
  });

  // Each pin: a call that keeps it, and one that breaks it. expect: "none" (runs), "ask" (T3's card), "deny".
  const TABLE = [
    // File delivery only.
    { pin: "file delivery", input: ask(), expect: "none", why: "a file for the Bot's own commands" },
    { pin: "file delivery", input: ask({ placeholder: "sk-…", timeoutMs: 600_000, clientRequestId: "openai-1" }), expect: "none", why: "with the optional fields" },
    { pin: "file delivery", input: ask({ delivery: "secretRef" }), level: "everything", expect: "deny", why: "a secretRef (only a webhook routine takes one)" },
    { pin: "file delivery", input: ask({ delivery: undefined }), level: "everything", expect: "deny", why: "no delivery: T3's default is a secretRef" },
    { pin: "file delivery", input: { label: "Key", reason: "r" }, level: "everything", expect: "deny", why: "delivery left out" },
    { pin: "file delivery", input: ask({ delivery: "FILE" }), level: "everything", expect: "deny", why: "a spelling T3 does not take" },
    // The owner gets the card: no pasted value that skips it.
    { pin: "a card", input: ask({ reason: "" }), expect: "none", why: "no value: T3 shows the card" },
    { pin: "a card", input: ask({ value: "sk-live-123" }), level: "everything", expect: "deny", why: "a pasted value (no card, and the model already holds it)" },
    { pin: "a card", input: ask({ value: "" }), level: "everything", expect: "deny", why: "an empty pasted value" },
    // Owner runs only.
    { pin: "owner run", input: ask(), origin: "owner", level: "ask", expect: "none", why: "the owner's chat at Ask every time (the card is the consent)" },
    { pin: "owner run", input: ask(), origin: "routine", level: "everything", expect: "deny", why: "a routine run (nobody there to answer)" },
    { pin: "owner run", input: ask(), origin: "handoff", level: "everything", expect: "deny", why: "a handoff run" },
    { pin: "owner run", input: ask(), origin: "channel", level: "everything", expect: "deny", why: "a Slack or Telegram chat" },
    { pin: "owner run", input: ask(), origin: "unknown", level: "everything", expect: "deny", why: "an origin OpenBots can't tell" },
    { pin: "owner run", input: ask(), subagent: true, level: "everything", expect: "deny", why: "a T3 helper thread" },
    { pin: "owner run", input: ask(), nativeAgent: true, level: "everything", expect: "deny", why: "a Claude subagent inside the session" },
    // Another machine (index.mjs denies it before check).
    { pin: "this machine", input: ask({ environmentId: "env-2" }), level: "everything", expect: "deny", why: "another machine" },
  ];

  for (const row of TABLE) {
    it(`${row.pin}: ${row.why} → ${row.expect}`, async () => {
      const answer = await verdict(row.input, { level: row.level, origin: row.origin, subagent: row.subagent, nativeAgent: row.nativeAgent });
      assert.equal(answer.decision, row.expect, JSON.stringify(answer));
      if (row.expect !== "deny") assert.equal(answer.action, "secret-card");
      else assert.match(answer.reason, /\S/);
    });
  }

  it("every pin has a call that keeps it and one that breaks it", () => {
    for (const pin of new Set(TABLE.map((row) => row.pin).filter((pin) => pin !== "this machine"))) {
      assert.ok(TABLE.some((row) => row.pin === pin && row.expect !== "deny"), `${pin}: an allowed call`);
      assert.ok(TABLE.some((row) => row.pin === pin && row.expect === "deny"), `${pin}: a denied call`);
    }
  });

  it("secret-card runs at every level: the card itself asks the owner", async () => {
    for (const level of ["ask", "important", "everything"]) assert.equal((await verdict(ask(), { level })).decision, "none", level);
  });

  it("while closed, even an in-bounds call is denied before the policy runs", async () => {
    assert.equal((await decide({ tool: "request_secret", input: ask() }, ctxFor(), { permissions, groups: { secrets } })).decision, "deny");
  });

  it("denies any other tool sent to this group", async () => {
    assert.equal((await decide({ tool: "html_render", input: {} }, ctxFor(), { permissions, groups: { secrets: { ...secrets, TOOLS: ["html_render"] } } })).decision, "deny");
  });
});
