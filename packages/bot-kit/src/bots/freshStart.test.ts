import { describe, expect, it } from "vite-plus/test";

import { earlierHomeTitle, isEarlierHomeTitle, MAX_PREVIOUS_THREADS, planFreshStart } from "./freshStart.ts";

const state = { slug: "tofu", projectId: "p1", homeThreadId: "home-1", previousThreadIds: [] as ReadonlyArray<string>, chatThreadIds: ["side-1"], updatedAt: "2026-10-01T00:00:00.000Z", grants: [{ app: "gmail" }] };
const routines = [
  { id: "r-home", projectId: "p1", threadId: "home-1", enabled: true },
  { id: "r-paused", projectId: "p1", threadId: "home-1", enabled: false },
  { id: "r-fresh", projectId: "p1", threadId: null, enabled: true },
  { id: "r-other-bot", projectId: "p2", threadId: "home-1", enabled: true },
  { id: "r-side", projectId: "p1", threadId: "side-1", enabled: true },
];
const now = "2026-10-21T10:00:00.000Z";
const nowMs = Date.parse(now);

describe("planFreshStart", () => {
  it("moves the home to the new chat, keeps the old one as earlier, lists only the home-bound routines", () => {
    const plan = planFreshStart({ state, expectHome: "home-1", newThreadId: "home-2", routines, now, timeZone: "Europe/London" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.nextState.homeThreadId).toBe("home-2");
    expect(plan.nextState.previousThreadIds).toEqual(["home-1"]);
    // Everything else stays: side chats, grants.
    expect(plan.nextState.chatThreadIds).toEqual(["side-1"]);
    expect(plan.nextState.grants).toEqual([{ app: "gmail" }]);
    expect(plan.nextState.updatedAt).toBe("2026-10-21T10:00:00.000Z");
    // The paused one moves too (and stays paused: withThread keeps it); fresh-chat, side-chat and other Bots' don't.
    expect(plan.routinesToMove).toEqual(["r-home", "r-paused"]);
    expect(plan.earlierTitle).toBe("Before 21 Oct");
    expect(plan.alreadyDone).toBe(false);
  });

  it("is idempotent: the same request after it went through plans only what's left", () => {
    const first = planFreshStart({ state, expectHome: "home-1", newThreadId: "home-2", routines, now });
    if (!first.ok) throw new Error("planned");
    const again = planFreshStart({ state: first.nextState, expectHome: "home-1", newThreadId: "home-2", routines, now });
    expect(again).toMatchObject({ ok: true, alreadyDone: true, previousThreadId: "home-1", routinesToMove: ["r-home", "r-paused"] });
    if (!again.ok) return;
    // The state is not appended twice.
    expect(again.nextState.previousThreadIds).toEqual(["home-1"]);
    const moved = routines.map((routine) => (routine.threadId === "home-1" && routine.projectId === "p1" ? { ...routine, threadId: "home-2" } : routine));
    expect(planFreshStart({ state: first.nextState, expectHome: "home-1", newThreadId: "home-2", routines: moved, now })).toMatchObject({ ok: true, alreadyDone: true, routinesToMove: [] });
  });

  it("refuses when the home moved meanwhile, the same chat, an earlier home, or no home", () => {
    expect(planFreshStart({ state, expectHome: "home-0", newThreadId: "home-2", routines, now })).toMatchObject({ ok: false, code: "home-changed" });
    expect(planFreshStart({ state, expectHome: "home-1", newThreadId: "home-1", routines, now })).toMatchObject({ ok: false, code: "same-chat" });
    expect(planFreshStart({ state: { ...state, previousThreadIds: ["home-0"] }, expectHome: "home-1", newThreadId: "home-0", routines, now })).toMatchObject({ ok: false, code: "earlier-chat" });
    expect(planFreshStart({ state: { ...state, homeThreadId: null }, expectHome: "home-1", newThreadId: "home-2", routines, now })).toMatchObject({ ok: false, code: "no-home" });
    // A second switch from another tab, after the first: its expected home is gone.
    const first = planFreshStart({ state, expectHome: "home-1", newThreadId: "home-2", routines, now });
    if (!first.ok) throw new Error("planned");
    expect(planFreshStart({ state: first.nextState, expectHome: "home-1", newThreadId: "home-3", routines, now })).toMatchObject({ ok: false, code: "home-changed" });
  });

  it("keeps BotState's bound", () => {
    const full = { ...state, previousThreadIds: Array.from({ length: MAX_PREVIOUS_THREADS }, (_, index) => `old-${index}`) };
    expect(planFreshStart({ state: full, expectHome: "home-1", newThreadId: "home-2", routines, now })).toMatchObject({ ok: false, code: "too-many" });
  });
});

describe("earlierHomeTitle", () => {
  it("says the day of the switch, short, in the owner's zone", () => {
    expect(earlierHomeTitle(nowMs, "UTC")).toBe("Before 21 Oct");
    // 23:30 in New York is the next day in UTC.
    expect(earlierHomeTitle(Date.parse("2026-10-22T03:30:00Z"), "America/New_York")).toBe("Before 21 Oct");
    expect(earlierHomeTitle(Date.parse("2026-09-03T12:00:00Z"), "UTC")).toBe("Before 3 Sep");
    expect(earlierHomeTitle(nowMs, "Not/AZone")).toMatch(/^Before \d{1,2} [A-Z][a-z]{2}$/);
  });

  it("recognises its own titles only", () => {
    expect(isEarlierHomeTitle("Before 21 Oct")).toBe(true);
    expect(isEarlierHomeTitle("Before the trip")).toBe(false);
    expect(isEarlierHomeTitle("Tofu")).toBe(false);
  });
});
