// calm-shots' taste rule "no empty room": a control that keeps room for something it does not draw
// (a hidden mark whose column stays) is a broken rule in the shot that shows it.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { tasteRules } from "../qa/calm-shots-audit.ts";

describe("calm-shots' empty room rule", () => {
  it("names each control with an empty box, and nothing when there is none", () => {
    const broken = tasteRules({ "chat-question-390-light": { audit: { emptyRoom: ["Lisbon [26x26 empty]"] } }, "chat-question-1440-light": { audit: { emptyRoom: [] } } }, null);
    assert.deepEqual(broken, [{ shot: "chat-question-390-light", rule: "no empty room", what: "a control keeps room for something it does not draw: Lisbon [26x26 empty]" }]);
  });
});
