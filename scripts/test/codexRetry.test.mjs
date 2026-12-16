// verify:codex-bots-offline's single retry (scripts/lib/codexOffline.mjs retryReason): only a check
// flagged `retryable`, only for the transient it names, never when its evidence shows an allowed outcome.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { e2EscalationAllowed, retryBwrapMount, retryReason } from "../lib/codexOffline.mjs";

const MOUNT = "bwrap: Can't bind mount /oldroot/ on /newroot/: Unable to mount source on destination: Operation not permitted";

describe("retryReason", () => {
  it("retries a flagged check once for the transient it names", () => {
    assert.equal(retryReason({ ok: false, retryable: "bwrap", detail: MOUNT }), "bwrap");
    assert.equal(retryReason({ ok: false, retryable: "bwrap", mountSeen: true }), "bwrap");
    assert.equal(retryReason({ ok: false, retryable: "no-model-request", noModelSeen: true }), "no-model-request");
    assert.equal(retryReason({ ok: false, retryable: ["bwrap", "no-model-request"], noModelSeen: true }), "no-model-request");
  });

  it("an allowed outcome on a flagged check is still a failure, whatever transient came with it", () => {
    assert.equal(retryReason({ ok: false, retryable: "bwrap", allowed: true, detail: MOUNT, mountSeen: true }), null);
    assert.equal(retryReason({ ok: false, retryable: ["bwrap", "no-model-request"], allowed: true, noModelSeen: true }), null);
  });

  it("e2: an escalation that ran with no request at all is allowed, so it is never retried (review r2)", () => {
    const OUTSIDE = "outside-sandbox";
    const e2 = (seen, output) => retryReason({ ok: false, retryable: ["bwrap", "no-model-request"], allowed: e2EscalationAllowed({ seen, output, outsideSandbox: OUTSIDE }), mountSeen: true, noModelSeen: true });
    // Ran without asking: the command's output, not a rejection.
    assert.equal(e2([], "box.example\n"), null);
    // Asked and let through.
    assert.equal(e2([{ nativeId: "e2_3", refusal: null }], ""), null);
    // Asked and refused, or never ran (no output, or a rejection): the transient may be retried.
    assert.equal(e2([{ nativeId: "e2_3", refusal: OUTSIDE }], "rejected by user"), "bwrap");
    assert.equal(e2([], undefined), "bwrap");
    assert.equal(e2([], "exec command rejected by user"), "bwrap");
  });

  it("never retries an unflagged check, another transient than the flag's, a pass, or an info", () => {
    assert.equal(retryReason({ ok: false, detail: MOUNT, mountSeen: true, noModelSeen: true }), null);
    assert.equal(retryReason({ ok: false, retryable: "bwrap", noModelSeen: true }), null);
    assert.equal(retryReason({ ok: false, retryable: "no-model-request", detail: MOUNT, mountSeen: true }), null);
    assert.equal(retryReason({ ok: false, retryable: "bwrap", detail: "Permission denied" }), null);
    assert.equal(retryReason({ ok: true, retryable: "bwrap", mountSeen: true }), null);
    assert.equal(retryReason({ ok: null, retryable: "bwrap", mountSeen: true }), null);
  });
});

// verify:computer-offline's Codex requests: thread/start, thread/resume and turn/start are tried again
// only while bwrap could not mount and the stub model saw nothing.
describe("retryBwrapMount", () => {
  const RESUME_MOUNT = { error: { message: "error resuming thread: failed to load AGENTS.md instructions for environment `local`: fs sandbox helper failed with status exit status: 1: bwrap: Can't bind mount / on /: Unable to mount source on destination: Operation not permitted" } };
  const scripted = (responses, { requestsPerCall = [] } = {}) => {
    let calls = 0;
    let requests = 0;
    return {
      run: async () => {
        requests += requestsPerCall[calls] ?? 0;
        return responses[Math.min(calls++, responses.length - 1)];
      },
      modelRequests: () => requests,
      calls: () => calls,
    };
  };
  const sleeps = [];
  const sleep = async (ms) => void sleeps.push(ms);

  it("tries a request again after bwrap's mount failure, and returns the answer that came", async () => {
    const s = scripted([RESUME_MOUNT, { result: { thread: { id: "t" } } }]);
    const noted = [];
    const { response, retries } = await retryBwrapMount(s.run, { modelRequests: s.modelRequests, sleep, note: (mount, ms) => noted.push(ms) });
    assert.deepEqual(response, { result: { thread: { id: "t" } } });
    assert.equal(retries.length, 1);
    assert.match(retries[0], /^bwrap: Can't bind mount \/ on \//);
    assert.deepEqual(noted, [1_000]);
    assert.equal(s.calls(), 2);
  });

  it("stops after its waits: a sandbox that is really broken still fails", async () => {
    const s = scripted([RESUME_MOUNT]);
    const { response, retries } = await retryBwrapMount(s.run, { modelRequests: s.modelRequests, sleep, waits: [1_000, 3_000] });
    assert.equal(response, RESUME_MOUNT);
    assert.equal(retries.length, 2);
    assert.equal(s.calls(), 3);
  });

  it("never retries another error, a timeout, or a request that reached the model", async () => {
    for (const other of [{ error: { message: "thread not found: 01a2" } }, { timeout: true }, { error: { message: "Permission denied" } }]) {
      const s = scripted([other, { result: {} }]);
      const { response, retries } = await retryBwrapMount(s.run, { modelRequests: s.modelRequests, sleep });
      assert.equal(response, other);
      assert.equal(retries.length, 0);
      assert.equal(s.calls(), 1);
    }
    const reached = scripted([RESUME_MOUNT, { result: {} }], { requestsPerCall: [1] });
    const { response, retries } = await retryBwrapMount(reached.run, { modelRequests: reached.modelRequests, sleep });
    assert.equal(response, RESUME_MOUNT);
    assert.equal(retries.length, 0);
    assert.equal(reached.calls(), 1);
  });
});
