// A model choice the launcher hands T3 again (a Bot's Slack or handoff chat, a room seat, a routine):
// instance, model and the options T3 keeps with it (the effort), never dropped, never unchecked.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { modelChoiceOf } from "../src/limits/models.mjs";

describe("modelChoiceOf", () => {
  it("keeps the effort a Bot's home chat runs on", () => {
    assert.deepEqual(modelChoiceOf({ instanceId: "claude-bots", model: "claude-sonnet-5-5", options: [{ id: "effort", value: "medium" }] }), {
      instanceId: "claude-bots",
      model: "claude-sonnet-5-5",
      options: [{ id: "effort", value: "medium" }],
    });
    assert.deepEqual(modelChoiceOf({ instanceId: "codex-bots", model: "gpt-6.1-sol", options: [{ id: "reasoningEffort", value: "medium" }, { id: "fastMode", value: true }] }).options, [
      { id: "reasoningEffort", value: "medium" },
      { id: "fastMode", value: true },
    ]);
  });

  it("sends no options when there are none, and nothing else the record carries", () => {
    assert.deepEqual(modelChoiceOf({ instanceId: "fake", model: "default", name: "Fake", extra: 1 }), { instanceId: "fake", model: "default" });
    assert.deepEqual(modelChoiceOf({ instanceId: "fake", model: "default", options: [] }), { instanceId: "fake", model: "default" });
  });

  it("drops an option that isn't a short id and value, and keeps at most eight", () => {
    const options = [{ id: "effort", value: "medium" }, { id: "bad id", value: "x" }, { id: "x", value: "a".repeat(65) }, { id: "n", value: 3 }, null, "effort"];
    assert.deepEqual(modelChoiceOf({ instanceId: "fake", model: "default", options }).options, [{ id: "effort", value: "medium" }]);
    const many = Array.from({ length: 12 }, (_, index) => ({ id: `o${index}`, value: "v" }));
    assert.equal(modelChoiceOf({ instanceId: "fake", model: "default", options: many }).options.length, 8);
  });

  it("is null for anything that isn't a model", () => {
    for (const value of [null, undefined, "claude", {}, { instanceId: "x" }, { model: "y" }]) assert.equal(modelChoiceOf(value), null);
  });
});
