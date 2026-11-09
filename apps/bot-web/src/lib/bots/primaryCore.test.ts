import { lookAheadSource } from "@open-bots/bot-kit/bots";
import type { RoutineClockInfo } from "@open-bots/bot-kit/control";
import { describe, expect, it } from "vite-plus/test";

import { lookAheadRoutineId, lookAheadToggles, primarySlugOf } from "./primaryCore";

const entry = (botId: string, source: string | null) => ({ botId, timeZone: "UTC", when: { kind: "daily", time: "08:30", weekdays: [1, 2, 3, 4, 5] }, source, baseRunCount: 0, wrote: null, state: null, catchUp: false, savedAt: null });
const info = {
  timeZone: "UTC",
  serverTimeZone: "UTC",
  routines: {
    "task-ada": entry("ada", lookAheadSource("ada")),
    "task-bea": entry("bea", lookAheadSource("bea")),
    "task-brief": entry("ada", "proposal:item-1:0"),
    // Another Bot's card source can't name ada's routine.
    "task-odd": entry("cy", lookAheadSource("ada")),
  },
} as unknown as RoutineClockInfo;

describe("the primary Bot in bot-web", () => {
  it("finds a Bot's Look ahead routine by its card, and only its own", () => {
    expect(lookAheadRoutineId(info, "ada")).toBe("task-ada");
    expect(lookAheadRoutineId(info, "cy")).toBeNull();
    expect(lookAheadRoutineId(null, "ada")).toBeNull();
  });

  it("Remove as primary turns the Look ahead routine off (setEnabled, never a delete); starring turns nothing on", () => {
    expect(lookAheadToggles(info, ["ada"])).toEqual([{ id: "task-ada", enabled: false }]);
    expect(lookAheadToggles(info, [])).toEqual([]);
    // A Bot with no Look ahead routine: nothing to turn (its chat offers one instead).
    expect(lookAheadToggles(info, ["cy"])).toEqual([]);
  });

  it("reads one star from the directory, the newest when two say so", () => {
    const record = (slug: string, primary: boolean, updatedAt: string) => ({ slug, state: { primary, updatedAt } }) as never;
    expect(primarySlugOf([record("ada", false, "2026-10-21T08:00:00Z"), { slug: "x", state: null } as never])).toBeNull();
    expect(primarySlugOf([record("ada", true, "2026-10-21T08:00:00Z"), record("bea", true, "2026-10-21T09:00:00Z")])).toBe("bea");
  });
});
