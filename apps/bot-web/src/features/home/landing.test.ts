import { describe, expect, it } from "vite-plus/test";

import { landingBot } from "./landing";

describe("landingBot", () => {
  it("opens the starred Bot wherever it sits", () => {
    expect(landingBot({ order: [{ slug: "level-check" }, { slug: "openbot", primary: true }], records: [] })).toBe("openbot");
  });

  it("opens the sidebar's first Bot when none is starred", () => {
    expect(landingBot({ order: [{ slug: "openbot" }, { slug: "level-check" }], records: [{ slug: "level-check" }, { slug: "openbot" }] })).toBe("openbot");
  });

  it("falls back to the directory while the sidebar's order is unknown, skipping hidden Bots", () => {
    expect(landingBot({ order: [], records: [{ slug: "old", hidden: true }, { slug: "scout" }] })).toBe("scout");
  });

  it("opens nothing without a Bot", () => {
    expect(landingBot({ order: [], records: [{ slug: "old", hidden: true }] })).toBeNull();
  });
});
