import { describe, expect, it } from "vite-plus/test";

import { NEW_ROUTINE_DRAFT, rebaseDraft, type RoutineDraft } from "./drafts.ts";

const was: RoutineDraft = { ...NEW_ROUTINE_DRAFT, title: "Trips", prompt: "Look for trips.", time: "08:00", weekdays: [1, 4] };
const now: RoutineDraft = { ...was, title: "Trips and trains", prompt: "Look for trains too.", enabled: false, time: "20:00", weekdays: [6], runsIn: "fresh-chat" };

describe("an open routine form over a routine that changed elsewhere", () => {
  it("follows the routine in everything not edited here", () => {
    expect(rebaseDraft(was, was, now)).toEqual(now);
  });

  it("keeps each field edited here, and only that", () => {
    for (const edited of [{ title: "Mine" }, { prompt: "Mine." }, { runsIn: "fresh-session" as const }]) expect(rebaseDraft({ ...was, ...edited }, was, now)).toEqual({ ...now, ...edited });
    // Paused elsewhere and switched here: the switch made here.
    expect(rebaseDraft({ ...was, enabled: true }, { ...was, enabled: false }, { ...was, enabled: false, title: "New" })).toMatchObject({ enabled: true, title: "New" });
  });

  it("keeps a schedule edited here whole, never one's time on the other's days", () => {
    expect(rebaseDraft({ ...was, time: "06:15" }, was, now)).toMatchObject({ time: "06:15", weekdays: [1, 4], title: now.title });
    expect(rebaseDraft(was, was, now, { keepSchedule: true })).toMatchObject({ time: "08:00", weekdays: [1, 4], title: now.title });
  });
});
