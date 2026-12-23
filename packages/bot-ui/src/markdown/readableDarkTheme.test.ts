import { getResolvedOrResolveTheme } from "@pierre/diffs";
import { describe, expect, it } from "vite-plus/test";

import { resolveDiffThemeName } from "./highlight";
import { LIGHTEST_DARK_CODE_SURFACE, READABLE_DARK_THEME_NAME, readableOnDarkCode } from "./readableDarkTheme";

const channels = (hex: string) => [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255) as [number, number, number];
const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (ink: string, surface: string) => (luminance(ink) + 0.05) / (luminance(surface) + 0.05);
const hue = (hex: string) => {
  const [r, g, b] = channels(hex);
  return (Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) * 180) / Math.PI;
};
/** Every syntax colour of a theme, by the scope that uses it. */
const palette = async (name: string) => {
  const { zed } = await getResolvedOrResolveTheme(name as never, "highlights");
  return new Map(Object.entries(zed!.style.syntax ?? {}).flatMap(([scope, style]) => (typeof style === "string" ? [[scope, style]] : style.color ? [[scope, style.color]] : [])) as Array<[string, string]>);
};

describe("open-bots-dark", () => {
  it("is what dark code is drawn in", () => {
    expect(resolveDiffThemeName("dark")).toBe(READABLE_DARK_THEME_NAME);
  });

  it("draws every syntax colour at 4.5:1 or more on the lightest dark code surface", async () => {
    const low = [...(await palette(READABLE_DARK_THEME_NAME))].filter(([, ink]) => contrast(ink, LIGHTEST_DARK_CODE_SURFACE) < 4.5);
    expect(low).toEqual([]);
  });

  it("moves only pierre-dark's colours under the floor, and keeps their hue", async () => {
    const [ours, theirs] = [await palette(READABLE_DARK_THEME_NAME), await palette("pierre-dark")];
    expect([...ours.keys()]).toEqual([...theirs.keys()]);
    const moved = new Set<string>();
    for (const [scope, ink] of ours) {
      const was = theirs.get(scope)!;
      if (ink === was) continue;
      moved.add(was);
      expect(contrast(was, LIGHTEST_DARK_CODE_SURFACE), `${scope} ${was}`).toBeLessThan(5.2);
      const [r, g, b] = channels(was);
      if (r === g && g === b) expect(new Set(channels(ink)).size).toBe(1);
      else expect(Math.abs(hue(ink) - hue(was)), `${scope} ${was} → ${ink}`).toBeLessThan(2);
    }
    expect([...moved].toSorted()).toEqual(["#636363", "#737373", "#9d6afb", "#ff2e3f"]);
  });

  it("keeps punctuation quieter than comments, as pierre-dark does", async () => {
    const ours = await palette(READABLE_DARK_THEME_NAME);
    expect(contrast(ours.get("punctuation")!, "#000000")).toBeLessThan(contrast(ours.get("comment")!, "#000000"));
  });

  it("leaves a colour it can't read as it is", () => {
    expect(readableOnDarkCode("var(--x)")).toBe("var(--x)");
  });
});
