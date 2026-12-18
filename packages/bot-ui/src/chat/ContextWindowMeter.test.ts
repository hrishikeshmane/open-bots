import { describe, expect, it } from "vite-plus/test";

import { formatContextWindowTokens, meterShowsArc } from "./ContextWindowMeter";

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

describe("meterShowsArc", () => {
  it("is true once the arc is at least as long as the ring is thick (2π·9.75·p/100 ≥ 3: from about 4.9%)", () => {
    expect([0, 0.01, 1, 4.8].map((percent) => meterShowsArc(percent))).toEqual([false, false, false, false]);
    expect([4.9, 5, 40, 100, 140].map((percent) => meterShowsArc(percent))).toEqual([true, true, true, true, true]);
  });

  it("is false with no percentage to draw (the provider gave no window), and follows the stroke", () => {
    expect([null, Number.NaN].map((percent) => meterShowsArc(percent))).toEqual([false, false]);
    // A thinner ring has an arc sooner: 2π·10.75·p/100 ≥ 1 from about 1.5%.
    expect([meterShowsArc(1.4, 1), meterShowsArc(1.5, 1)]).toEqual([false, true]);
  });
});
