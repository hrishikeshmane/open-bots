// verify:codex-bots-offline's single retry (scripts/lib/codexOffline.mjs retryReason): only a check
// flagged `retryable`, only for the transient it names, never when its evidence shows an allowed outcome.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { e2EscalationAllowed, retryReason } from "../lib/codexOffline.mjs";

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
