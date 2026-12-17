import { describe, expect, it } from "vite-plus/test";

import { leastUsedBot } from "./capacity.ts";

describe("leastUsedBot: the Bot the lock-down's delete link opens", () => {
  it("is the one used least recently, a never-used one first, by name when they tie", () => {
    expect(leastUsedBot([{ slug: "b", usedAt: 30 }, { slug: "a", usedAt: 10 }, { slug: "c", usedAt: 20 }], null)).toBe("a");
    expect(leastUsedBot([{ slug: "a", usedAt: 10 }, { slug: "z", usedAt: null }, { slug: "y", usedAt: null }], null)).toBe("y");
    expect(leastUsedBot([{ slug: "m", usedAt: 5 }, { slug: "k", usedAt: 5 }], null)).toBe("k");
  });

  it("is never the primary Bot, and none when only it is left", () => {
    expect(leastUsedBot([{ slug: "chief", usedAt: null }, { slug: "notes", usedAt: 50 }], "chief")).toBe("notes");
    expect(leastUsedBot([{ slug: "chief", usedAt: 1 }], "chief")).toBeNull();
    expect(leastUsedBot([], null)).toBeNull();
  });
});
