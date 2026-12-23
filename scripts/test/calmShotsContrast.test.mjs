// calm-shots' taste rule "text contrast": words under WCAG AA contrast (the page's audit lists them)
// are a broken rule, so --strict fails, and the finding names both colours.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { tasteRules } from "../qa/calm-shots-audit.ts";

describe("calm-shots' contrast rule", () => {
  it("names each text under the limit with its colours, and nothing when there is none", () => {
    const low = { text: "Off", ratio: 3.61, size: 12, ink: "#7f7f87", on: "#f4f4f5", at: "span[provider-headline]" };
    const broken = tasteRules({ "settings-usage-1440-light": { audit: { lowContrast: [low] } }, "settings-usage-1440-dark": { audit: { lowContrast: [] } } }, null);
    assert.deepEqual(broken, [{ shot: "settings-usage-1440-light", rule: "text contrast", what: '"Off": 3.61:1 (#7f7f87 on #f4f4f5) in span[provider-headline]' }]);
  });
});
