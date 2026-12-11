import { describe, expect, it } from "vite-plus/test";

import { formatContextWindowTokens } from "./ContextWindowMeter";

describe("formatContextWindowTokens (T3 #49207)", () => {
  it("rounds exact half-step token counts up in both units", () => {
    expect([1_149, 1_150, 1_151, 9_950, 999_499, 999_500, 9_950_000].map(formatContextWindowTokens)).toEqual([
      "1.1k",
      "1.2k",
      "1.2k",
      "10k",
      "999k",
      "1m",
      "10m",
    ]);
  });

  it("says 0 for no count and keeps small counts whole", () => {
    expect([null, Number.NaN, 0, 999].map(formatContextWindowTokens)).toEqual(["0", "0", "0", "999"]);
  });
});
