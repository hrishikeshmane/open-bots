import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { BotSlug, SpecId } from "./primitives.ts";
import { isReservedSegment, RESERVED_SEGMENTS, slugify, slugOfSegment, slugSegmentOf, uniqueSlug } from "./slug.ts";

describe("slugify", () => {
  it("makes stable, unique slugs", () => {
    expect(slugify("Chief of Staff!")).toBe("chief-of-staff");
    expect(slugify("Ünïcödé")).toBe("unicode");
    expect(slugify("!!!")).toBe("bot");
    expect(uniqueSlug("chief", new Set(["chief", "chief-2"]))).toBe("chief-3");
  });

  it("yields valid portable ids and local slugs", () => {
    const isSpecId = Schema.is(SpecId);
    const isBotSlug = Schema.is(BotSlug);
    for (const name of ["Chief of Staff!", "  --Inbox  Triage-- ", "x".repeat(80), "Ünïcödé"]) {
      expect(isSpecId(slugify(name)), name).toBe(true);
      expect(isBotSlug(uniqueSlug(slugify(name), new Set([slugify(name)]))), name).toBe(true);
    }
  });

  it("never hands out a reserved URL segment", () => {
    expect(isReservedSegment("New")).toBe(true);
    expect(isReservedSegment("chief")).toBe(false);
    expect([...RESERVED_SEGMENTS]).toEqual(["new", "import", "export", "templates", "archived", "hidden", "settings", "search", "pinned"]);
    expect(uniqueSlug(slugify("New"), new Set())).toBe("new-2");
    expect(uniqueSlug("hidden", new Set(["hidden-2"]))).toBe("hidden-3");
  });
});

describe("a slug's segment in an address", () => {
  it("carries a ~ for a reserved word, so it never opens the system page; every other slug is its own segment", () => {
    for (const word of RESERVED_SEGMENTS) {
      expect(slugSegmentOf(word)).toBe(`~${word}`);
      expect(slugOfSegment(slugSegmentOf(word))).toBe(word);
    }
    expect(slugSegmentOf("chief-of-staff")).toBe("chief-of-staff");
    expect(slugOfSegment("chief-of-staff")).toBe("chief-of-staff");
    expect(slugSegmentOf("new-2")).toBe("new-2");
  });
});
