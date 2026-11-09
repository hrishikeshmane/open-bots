import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { AVATAR_SHAPES, BotAvatar, LEGACY_AVATAR_SHAPES } from "../domain/index.ts";
import { BOT_COLORS, botColor, currentColor, currentShape, lookFor } from "./avatar.ts";

const luminance = (hex: string) => {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const n = Number.parseInt(hex.slice(1), 16);
  return 0.2126 * channel(n >> 16) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

const ids = Array.from({ length: 240 }, (_, index) => `bot-${index}`);

describe("a Bot's look from its id", () => {
  it("is the same every time for the same id", () => {
    for (const id of ids) expect(lookFor(id)).toEqual(lookFor(id));
  });

  it("spreads Bots over every character and nearly every color", () => {
    const looks = ids.map((id) => lookFor(id));
    expect(new Set(looks.map((look) => look.shape))).toEqual(new Set(AVATAR_SHAPES));
    expect(new Set(looks.map((look) => look.color)).size).toBeGreaterThanOrEqual(BOT_COLORS.length - 1);
    const pairs = new Set(looks.map((look) => `${look.shape}${look.color}`));
    expect(pairs.size).toBeGreaterThan(AVATAR_SHAPES.length * BOT_COLORS.length * 0.6);
  });

  it("gives way to the look the Bot chose", () => {
    expect(lookFor("bot-1", { shape: "kit", color: "#123456" })).toEqual({ shape: "kit", color: "#123456" });
    expect(lookFor("bot-1", { color: "#123456" })).toEqual({ shape: lookFor("bot-1").shape, color: "#123456" });
    expect(lookFor("bot-1", { shape: "nonsense" }).shape).toBe(lookFor("bot-1").shape);
  });

  it("draws a first-set shape as its successor", () => {
    expect(lookFor("bot-1", { shape: "squircle" }).shape).toBe("bubble");
    for (const [legacy, successor] of Object.entries(LEGACY_AVATAR_SHAPES)) {
      expect(currentShape(legacy)).toBe(successor);
      expect(AVATAR_SHAPES).toContain(successor);
    }
    expect(currentShape("hasOwnProperty")).toBe(null);
  });
});

describe("the stored look", () => {
  const decode = Schema.decodeUnknownSync(BotAvatar);
  it("accepts every current and first-set shape, and nothing else", () => {
    for (const shape of [...AVATAR_SHAPES, ...Object.keys(LEGACY_AVATAR_SHAPES)]) expect(decode({ shape, color: "#8a6cf0" }).shape).toBe(shape);
    expect(() => decode({ shape: "pumpkin", color: "#8a6cf0" })).toThrow();
  });
});

describe("the palette", () => {
  it("reads as a filled shape on the dark surfaces, and on white for all but the two sunny accents", () => {
    for (const color of BOT_COLORS) {
      for (const dark of ["#0e0e0e", "#121212", "#1f1f1f"]) expect(contrast(color.hex, dark), `${color.name} on ${dark}`).toBeGreaterThanOrEqual(4);
      if (color.id !== "marigold" && color.id !== "lime") expect(contrast(color.hex, "#ffffff"), `${color.name} on white`).toBeGreaterThanOrEqual(3);
    }
  });

  it("draws a first-palette hex as its successor, and keeps a custom one", () => {
    expect(currentColor("#f2763f")).toBe(botColor("#f2763f")?.hex);
    expect(botColor("#F2763F")?.id).toBe("tangerine");
    expect(currentColor("#123456")).toBe("#123456");
    expect(botColor("#123456")).toBeUndefined();
    expect(lookFor("bot-1", { color: "#e8a92a" }).color).toBe(botColor("#e8a92a")!.hex);
  });
});
