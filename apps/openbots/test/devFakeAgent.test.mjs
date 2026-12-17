import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { fakeAgentEnv } from "../src/cli/devFakeAgent.mjs";

describe("the dev stack's fake agent", () => {
  it("keeps its sessions in the stack's own state, never the shared temp dir", () => {
    assert.deepEqual(fakeAgentEnv("/state", {}), { OPEN_BOTS_FAKE_STATE_DIR: "/state/fake-agent" });
  });

  it("leaves a folder the launcher's own environment names (a test's own) as it is", () => {
    assert.deepEqual(fakeAgentEnv("/state", { OPEN_BOTS_FAKE_STATE_DIR: "/scratch/fake-sessions" }), {});
  });
});
