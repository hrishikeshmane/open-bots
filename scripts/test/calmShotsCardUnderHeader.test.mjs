// calm-shots' taste rule "card under the header": a card docked in the composer that lies over a
// control of the chat's header is a broken rule in the shot that shows it.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { tasteRules } from "../qa/calm-shots-audit.ts";

describe("calm-shots' card under the header rule", () => {
  it("names each control a card lies over, and nothing when there is none", () => {
    const broken = tasteRules({ "handoff-under-line-844x390-dark": { audit: { overHeader: ["Chief of Staff: show panel (by 40 px)"] } }, "handoff-844x390-dark": { audit: { overHeader: [] } } }, null);
    assert.deepEqual(broken, [{ shot: "handoff-under-line-844x390-dark", rule: "card under the header", what: "a docked card lies over Chief of Staff: show panel (by 40 px)" }]);
  });
});
