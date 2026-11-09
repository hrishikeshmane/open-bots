/**
 * saveRoutine never leaves a routine running without its launcher record (review of
 * feat/routine-proposals: a once reminder without one repeats): the T3 row is written paused, the
 * record saved, then the row resumed; a failure in between deletes a new row.
 */
import { NEW_ROUTINE_DRAFT, type RoutineWhen } from "@open-bots/bot-kit/routines";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { calls, control, runCommand } = vi.hoisted(() => {
  const calls: Array<[string, unknown]> = [];
  const info = { version: 1, serverTimeZone: "UTC", timeZone: "Europe/Berlin", routines: {} };
  const control = {
    put: { ok: true as boolean, error: "" },
    client: {
      // GET /v1/routines/clock, read as the launcher stream's topic.
      read: async () => ({ ok: true, value: info }),
      setRoutineZone: async () => ({ ok: true, value: info }),
      putRoutineClock: async (id: string, entry: unknown) => {
        calls.push(["put", { id, entry }]);
        return control.put.ok ? { ok: true, value: info } : { ok: false, status: 503, error: control.put.error };
      },
      deleteRoutineClock: async (id: string) => {
        calls.push(["forget", id]);
        return { ok: true, value: info };
      },
      claimProposal: async () => ({ ok: true, value: { claimed: true, expiresInMs: 120_000 } }),
      releaseProposal: async (source: string) => {
        calls.push(["release", source]);
        return { ok: true, value: { released: true } };
      },
    },
  };
  const runCommand = vi.fn(async (command: { label: string }, input: Record<string, unknown>) => {
    calls.push([command.label, input]);
    if (command.label === "upsert") return { ok: true, value: { id: "scheduled-task:1", title: input.title, enabled: input.enabled, runCount: 0, threadId: "t-1", schedule: input.schedule } };
    if (command.label === "set-enabled") return { ok: true, value: { id: input.id, title: "x", enabled: input.enabled, runCount: 0, threadId: "t-1" } };
    return { ok: true, value: undefined };
  });
  return { calls, control, runCommand };
});

vi.mock("../connection/client", () => ({ t3: { routines: { upsert: { label: "upsert" }, setEnabled: { label: "set-enabled" }, remove: { label: "remove" } } } }));
vi.mock("../connection/control", () => ({
  launcherControlClient: () => control.client,
  readLauncherControl: () => ({ environmentId: "env-1", url: "http://127.0.0.1:1", token: "t" }),
  useLauncherControl: () => null,
}));
vi.mock("./commands", () => ({ runCommand }));
vi.mock("./routineLog", () => ({ recordRoutineCreated: () => undefined }));

const { createFromCard, refreshRoutineClock, saveRoutine } = await import("./routineClock");

const target = { environmentId: "env-1", projectId: "p-1", homeThreadId: "t-1", model: { instanceId: "fake", model: "default" } } as never;
const once: RoutineWhen = { kind: "once", at: "2099-01-01T09:00" };
const input = { slug: "chief", target, draft: { ...NEW_ROUTINE_DRAFT, title: "Call Ana", prompt: "Remind me.", cadence: "once" as const, at: once.kind === "once" ? once.at : "" }, when: once, zone: "Europe/Berlin" };

beforeEach(async () => {
  calls.length = 0;
  control.put = { ok: true, error: "" };
  await refreshRoutineClock();
  calls.length = 0;
});

describe("saveRoutine", () => {
  it("writes the T3 row paused, then the record, then resumes it", async () => {
    const result = await saveRoutine(input);
    expect(result.ok).toBe(true);
    expect(calls.map(([kind]) => kind)).toEqual(["upsert", "put", "set-enabled"]);
    expect((calls[0]![1] as { enabled: boolean }).enabled).toBe(false);
    expect((calls[2]![1] as { enabled: boolean }).enabled).toBe(true);
  });

  it("deletes a new row when the launcher doesn't keep its record (a once reminder must never repeat)", async () => {
    control.put = { ok: false, error: "the launcher is restarting" };
    const result = await saveRoutine(input);
    expect(result).toEqual({ ok: false, error: "Not created: your computer didn't keep its time (the launcher is restarting)." });
    expect(calls.map(([kind]) => kind)).toEqual(["upsert", "put", "remove"]);
  });

  it("leaves an edited routine paused when its record can't be saved, and says so", async () => {
    control.put = { ok: false, error: "disk full" };
    const result = await saveRoutine({ ...input, id: "scheduled-task:1" });
    expect(result).toEqual({ ok: false, error: "Saved paused: your computer didn't keep its time (disk full). Save again to resume it." });
    expect(calls.map(([kind]) => kind)).toEqual(["upsert", "put"]);
  });

  it("gives a card back when its create fails", async () => {
    control.put = { ok: false, error: "nope" };
    const result = await createFromCard({ ...input, source: "proposal:item-1:0" });
    expect(result.ok).toBe(false);
    expect(calls.map(([kind]) => kind)).toEqual(["upsert", "put", "remove", "release"]);
  });
});
