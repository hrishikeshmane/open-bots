/** An own icon's tile follows the variant it shows (dark glyph on white, light glyph on a dark tile). */
import { describe, expect, it } from "vite-plus/test";
import { ownIconTileClass } from "./parts";

describe("ownIconTileClass", () => {
  it("puts a dark variant on T3's card tile, dark in light theme too", () => {
    const tile = ownIconTileClass({ url: "/v1/executor/icons/notion-dark.svg", theme: "dark" });
    expect(tile).toContain("bg-card");
    expect(tile).toContain("light:bg-neutral-900");
    expect(tile).not.toContain("bg-white");
    expect(tile).toContain("dark:ring-1 dark:ring-border-soft");
  });

  it("keeps a light or unthemed variant on white, in dark theme too", () => {
    for (const theme of ["light", null] as const) {
      const tile = ownIconTileClass({ url: "/v1/executor/icons/x.svg", theme });
      expect(tile).toContain("bg-white");
      expect(tile).not.toContain("bg-card");
      expect(tile).toContain("dark:ring-1 dark:ring-border-soft");
    }
  });
});
