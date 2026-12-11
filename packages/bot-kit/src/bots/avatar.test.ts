import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { AVATAR_COUNTERPARTS, AVATAR_FAMILIES, AVATAR_FAMILY, AVATAR_SHAPES, BotAvatar } from "../domain/index.ts";
import { BOT_COLORS, botColor, currentColor, currentShape, lookFor, SHAPE_NAMES } from "./avatar.ts";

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
    const own = AVATAR_SHAPES[2]!;
    expect(lookFor("bot-1", { shape: own, color: "#123456" })).toEqual({ shape: own, color: "#123456" });
    expect(lookFor("bot-1", { color: "#123456" })).toEqual({ shape: lookFor("bot-1").shape, color: "#123456" });
    expect(lookFor("bot-1", { shape: "nonsense" }).shape).toBe(lookFor("bot-1").shape);
  });

  it("offers the shipped family, and draws the other family's character as its counterpart", () => {
    expect(AVATAR_SHAPES).toEqual(AVATAR_FAMILIES[AVATAR_FAMILY]);
    const other = AVATAR_FAMILY === "pixel" ? "flat" : "pixel";
    for (const shape of AVATAR_FAMILIES[other]) {
      expect(AVATAR_SHAPES).toContain(currentShape(shape));
      expect(lookFor("bot-1", { shape }).shape).toBe(AVATAR_COUNTERPARTS[shape]);
    }
    for (const shape of AVATAR_SHAPES) expect(currentShape(shape)).toBe(shape);
    expect(currentShape("hasOwnProperty")).toBe(null);
  });

  it("gives every character of each family a counterpart in the other", () => {
    for (const [family, other] of [["pixel", "flat"], ["flat", "pixel"]] as const) {
      for (const shape of AVATAR_FAMILIES[family]) expect(AVATAR_FAMILIES[other] as ReadonlyArray<string>, shape).toContain(AVATAR_COUNTERPARTS[shape]);
    }
    expect(Object.keys(SHAPE_NAMES).toSorted()).toEqual([...AVATAR_FAMILIES.pixel, ...AVATAR_FAMILIES.flat].toSorted());
  });
});

describe("the stored look", () => {
  const decode = Schema.decodeUnknownSync(BotAvatar);
  it("accepts every character of both families, and nothing else", () => {
    for (const shape of [...AVATAR_FAMILIES.pixel, ...AVATAR_FAMILIES.flat]) expect(decode({ shape, color: "#8a6cf0" }).shape).toBe(shape);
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
