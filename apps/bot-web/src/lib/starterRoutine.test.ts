/**
 * Turn on for a starter routine saves the existing routine through saveRoutine (the dialog's
 * path), on the template's time and the owner's clock, and marks its offer only once it saved.
 */
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { saveRoutine, markOffer } = vi.hoisted(() => ({
  saveRoutine: vi.fn(async (_input: unknown) => ({ ok: true as boolean, value: { id: "task-1" }, warning: null, error: "" })),
  markOffer: vi.fn(async () => ({ ok: true, value: undefined })),
}));
vi.mock("./routineClock", () => ({ saveRoutine }));
vi.mock("./bots", () => ({ markOffer }));

const { turnOnStarter } = await import("./starterRoutine");

const target = { environmentId: "env-1", projectId: "p-1", homeThreadId: "t-1", model: { instanceId: "fake", model: "default" } } as never;
const offer = { routineId: "morning-brief", taskId: "task-1", title: "Morning brief", when: { kind: "daily" as const, time: "07:30", weekdays: [1, 2, 3, 4, 5] }, zone: null };
const task = { title: "Morning brief", prompt: "Prepare my morning brief.", threadId: "t-1" as never };

beforeEach(() => {
  saveRoutine.mockClear();
  markOffer.mockClear();
});

describe("turnOnStarter", () => {
  it("saves the existing routine on, at the template's time in the install's zone, then marks the offer", async () => {
    const result = await turnOnStarter({ slug: "chief", target, offer, task, zone: "Europe/Berlin" });
    expect(result.ok).toBe(true);
    expect(saveRoutine).toHaveBeenCalledTimes(1);
    expect(saveRoutine.mock.calls[0]![0]).toMatchObject({
      slug: "chief",
      id: "task-1",
      source: null,
      zone: "Europe/Berlin",
      when: { kind: "daily", time: "07:30", weekdays: [1, 2, 3, 4, 5] },
      draft: { title: "Morning brief", prompt: "Prepare my morning brief.", enabled: true, cadence: "daily", time: "07:30" },
    });
    expect(markOffer).toHaveBeenCalledWith("chief", "starter-morning-brief", "dismissed");
  });

  it("keeps a template's own zone and a fresh-chat routine fresh", async () => {
    await turnOnStarter({ slug: "chief", target, offer: { ...offer, zone: "Asia/Tokyo" }, task: { ...task, threadId: null }, zone: "Europe/Berlin" });
    expect(saveRoutine.mock.calls[0]![0]).toMatchObject({ zone: "Asia/Tokyo", draft: { runsIn: "fresh-chat" } });
  });

  it("refuses what the form would (an empty prompt) and marks nothing when the save fails", async () => {
    expect(await turnOnStarter({ slug: "chief", target, offer, task: { ...task, prompt: " " }, zone: "UTC" })).toEqual({ ok: false, error: "Say what it should do each time." });
    expect(saveRoutine).not.toHaveBeenCalled();
    saveRoutine.mockResolvedValueOnce({ ok: false, value: { id: "" }, warning: null, error: "Not saved" });
    expect((await turnOnStarter({ slug: "chief", target, offer, task, zone: "UTC" })).ok).toBe(false);
    expect(markOffer).not.toHaveBeenCalled();
  });
});
