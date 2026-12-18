// calm-shots' taste rule "no key hints on touch": a shortcut chip on a control at a touch shape is
// a broken rule (the page's audit lists them only where the main pointer is coarse).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { tasteRules } from "../qa/calm-shots-audit.ts";

describe("calm-shots' key hints rule", () => {
  it("names each shortcut chip a touch shot shows on a control, and nothing when there is none", () => {
    const broken = tasteRules({ "palette-1024x768-touch-dark": { audit: { keyHints: ["Chief of Staff [Ctrl 1]"] } }, "palette-1440-dark": { audit: { keyHints: [] } } }, null);
    assert.deepEqual(broken, [{ shot: "palette-1024x768-touch-dark", rule: "no key hints on touch", what: "a shortcut chip a finger can't press: Chief of Staff [Ctrl 1]" }]);
  });
});
