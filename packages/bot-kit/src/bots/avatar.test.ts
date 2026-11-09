import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { AVATAR_SHAPES, BotAvatar, LEGACY_AVATAR_SHAPES } from "../domain/index.ts";
import { BOT_COLORS, currentShape, lookFor } from "./avatar.ts";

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
