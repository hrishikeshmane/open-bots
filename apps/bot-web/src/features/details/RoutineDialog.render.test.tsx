// @vitest-environment jsdom
/**
 * The routine dialog says what the server will do: an interval past the Bot's cap says the
 * cap pauses it (a warning, not a refusal), "Catch up on start" off says a server back within
 * 10 minutes still runs the slot late, and a zone typed in lower case is kept by its
 * canonical name.
 */
import type { RoutineClockInfo } from "@open-bots/bot-kit/control";
import { NEW_ROUTINE_DRAFT, type RoutineClock, type RoutineDraft } from "@open-bots/bot-kit/routines";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { RoutineDialog } from "./RoutineDialog";
import type { DetailsBot } from "./useDetailsBot";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../../connection/client", () => ({ t3: { routines: {} } }));
vi.mock("../../connection/hooks", () => ({ useServerInfo: () => null }));
vi.mock("../../lib/bots", () => ({ botModelProblem: () => null }));
vi.mock("../../lib/codexBots", () => ({ runRoutineNowChecked: vi.fn() }));
vi.mock("../../lib/commands", () => ({ runCommand: vi.fn() }));
vi.mock("../../lib/events", () => ({ removeEventTrigger: vi.fn(), saveEventRoutine: vi.fn(), useEventSources: () => ({ sources: [] }) }));
vi.mock("../../lib/routineLog", () => ({ recordRoutineCreated: vi.fn() }));
vi.mock("../../lib/routineClock", () => ({ forgetRoutineClock: vi.fn(), installZone: () => "UTC", saveRoutine: vi.fn() }));
vi.mock("../connection/launcher", () => ({ useHostModels: () => null }));
vi.mock("./ui", () => ({ browserZone: () => "UTC" }));

const bot = {
  slug: "scout",
  environmentId: "env-1",
  projectId: "project-1",
  workspaceRoot: "/bots/scout",
  homeThread: { id: "thread-1" },
  name: "Scout",
  role: null,
  description: null,
  shape: null,
  color: null,
  model: null,
} as unknown as DetailsBot;
const clockInfo: RoutineClockInfo = { version: 1, serverTimeZone: "UTC", timeZone: "UTC", routines: {} };
const clock = { basis: "local", label: "UTC", note: "" } as unknown as RoutineClock;

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.replaceChildren();
});

function open(draft: Partial<RoutineDraft>, capLimit?: { readonly cap: number; readonly others: number }) {
  act(() =>
    root.render(
      createElement(RoutineDialog, {
        bot,
        routine: null,
        open: true,
        onOpenChange: () => {},
        clock,
        wait: undefined,
        nowMs: Date.parse("2026-10-14T16:00:00.000Z"),
        onJump: () => {},
        onDone: () => {},
        clockInfo,
        prefill: { draft: { ...NEW_ROUTINE_DRAFT, title: "Check", prompt: "Look", ...draft }, source: null, zone: "UTC" },
        capLimit,
      }),
    ),
  );
}

const dialogText = () => document.querySelector("[data-testid=routine-dialog]")?.textContent ?? "";

describe("RoutineDialog", () => {
  it("warns that the cap pauses an interval past it, in the proposal cards' words (d-01)", () => {
    open({ cadence: "interval", every: 15, everyUnit: "minutes" }, { cap: 48, others: 0 });
    expect(dialogText()).toContain("96 runs a day, each one a turn on the Bot's model. That's past this Bot's cap: the cap pauses its routines at 48.");
  });

  it("says nothing of the cap within it", () => {
    open({ cadence: "interval", every: 1, everyUnit: "hours" }, { cap: 48, others: 2 });
    expect(dialogText()).toContain("24 runs a day, each one a turn on the Bot's model");
    expect(dialogText()).not.toContain("the cap pauses");
  });

  it("says a slot the server was down for still runs if it is back within 10 minutes (d-18)", () => {
    open({ cadence: "daily" });
    expect(document.querySelector("[data-testid=routine-catch-up-hint]")?.textContent).toBe(
      "If the computer is off at its time, that run is skipped, unless OpenBots is back within 10 minutes: then it runs late.",
    );
  });

  it("keeps a zone typed in lower case by its canonical name (d-05)", () => {
    open({ cadence: "daily" });
    const input = document.querySelector<HTMLInputElement>("[data-testid=routine-zone-input]")!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setValue.call(input, "europe/paris");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    // Plain words: the zone and that it isn't this browser's; no "UTC time" twice, no server clock.
    expect(dialogText()).toContain("Times are in Europe/Paris, not this browser's zone (UTC).");
    expect(dialogText()).not.toMatch(/europe\/paris|server's clock/);
    act(() => {
      input.focus();
      input.blur();
    });
    expect(input.value).toBe("Europe/Paris");
  });

  it("on a phone a finger hits 44px: its switches grow an invisible area, Close is 44px, the time field fits \"AM\" (d-12)", () => {
    open({ cadence: "daily" });
    const dialog = document.querySelector("[data-testid=routine-dialog]")!;
    for (const id of ["routine-catch-up", "routine-fresh-chat", "routine-enabled"]) {
      expect(dialog.querySelector(`[data-testid=${id}]`)?.className, id).toMatch(/touch:after:-inset-3\.5/);
    }
    expect(dialog.className).toMatch(/touch:\[&>button\[aria-label=Close\]\]:size-11/);
    expect(dialog.querySelector("[data-testid=routine-time]")?.closest(".w-32")?.className).toMatch(/max-md:w-38/);
  });
});

describe("a routine changed elsewhere while its dialog is open", () => {
  const routine = (over: Record<string, unknown> = {}) =>
    ({ id: "r1", title: "Trip check", prompt: "Look for trips.", enabled: true, schedule: { type: "daily", timeOfDay: "08:00", weekdays: [1, 4] }, projectId: "project-1", threadId: "thread-1", threadMode: "existing", model: null, runtimeMode: "supervised", nextRunAt: "2026-10-15T08:00:00Z", lastRunAt: null, lastRunStatus: null, lastRunError: null, runCount: 0, createdAt: "2026-10-01T10:00:00Z", updatedAt: "2026-10-01T10:00:00Z", createdBy: "user", creationSource: "web", ...over }) as never;
  /** The launcher's record of it: its own time zone and "Catch up on start". */
  const clockOf = (timeZone: string, catchUp = false, time = "08:00"): RoutineClockInfo => ({ ...clockInfo, routines: { r1: { botId: "chief", timeZone, when: { kind: "daily", time, weekdays: [1, 4] }, source: null, baseRunCount: 0, wrote: null, state: null, catchUp, savedAt: "2026-10-01T10:00:00Z" } } }) as never;
  const show = (value: never, clockInfo: RoutineClockInfo = clockOf("UTC")) => act(() => root.render(createElement(RoutineDialog, { bot: { ...bot, model: { instanceId: "claude-bots", model: "m" } } as unknown as DetailsBot, clock, wait: undefined, nowMs: Date.parse("2026-10-14T16:00:00.000Z"), onJump: () => {}, onDone: () => {}, onOpenChange: () => {}, clockInfo, prefill: null, routine: value, open: true })));
  const field = (id: string) => document.querySelector<HTMLInputElement>(`[data-testid=${id}]`)!;
  const type = (id: string, value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(id), value);
      field(id).dispatchEvent(new Event("input", { bubbles: true }));
    });

  it("saves this tab's change over the other's, never the old words back", async () => {
    const { saveRoutine } = await import("../../lib/routineClock");
    vi.mocked(saveRoutine).mockResolvedValue({ ok: false, error: "stop here" } as never);
    show(routine());
    type("routine-time", "06:15");
    // Another tab renames it and pauses it.
    show(routine({ title: "Trips and trains", enabled: false }));
    expect(field("routine-title").value).toBe("Trips and trains");
    expect(field("routine-time").value).toBe("06:15");
    await act(async () => document.querySelector<HTMLButtonElement>("[data-testid=routine-save]")!.click());
    expect(vi.mocked(saveRoutine).mock.lastCall![0].draft).toMatchObject({ title: "Trips and trains", time: "06:15", weekdays: [1, 4], enabled: false });
  });

  it("keeps what you typed, and a schedule you changed is kept whole", () => {
    show(routine());
    type("routine-title", "My name for it");
    type("routine-time", "06:15");
    show(routine({ title: "Trips and trains", schedule: { type: "daily", timeOfDay: "20:00", weekdays: [6] } }));
    expect(field("routine-title").value).toBe("My name for it");
    expect(field("routine-time").value).toBe("06:15");
    expect(dialogText()).toContain("Mon, Thu at 6:15 AM");
  });

  it("follows the zone and the catch-up it was not edited in, and keeps the ones you changed", () => {
    const catchUp = () => document.querySelector("[data-testid=routine-catch-up]")!.getAttribute("aria-checked");
    show(routine());
    show(routine({ title: "Moved" }), clockOf("Europe/Berlin", true));
    expect(field("routine-zone-input").value).toBe("Europe/Berlin");
    expect(catchUp()).toBe("true");
    act(() => document.querySelector<HTMLElement>("[data-testid=routine-catch-up]")!.click());
    type("routine-zone-input", "Asia/Tokyo");
    // Another tab moves it to a time in its own zone: this one's zone was chosen for the time shown here.
    show(routine({ title: "Moved again", schedule: { type: "daily", timeOfDay: "20:00", weekdays: [6] } }), clockOf("Europe/Paris", true, "20:00"));
    expect(field("routine-title").value).toBe("Moved again");
    expect(field("routine-zone-input").value).toBe("Asia/Tokyo");
    expect(field("routine-time").value).toBe("08:00");
    expect(catchUp()).toBe("false");
  });
});

describe("the routine dialog closing", () => {
  const routine = {
    id: "r1",
    title: "Trip check",
    prompt: "Look for trips.",
    enabled: true,
    schedule: { type: "daily", timeOfDay: "08:00", weekdays: [1, 4] },
    projectId: "project-1",
    threadId: "thread-1",
    threadMode: "existing",
    model: null,
    runtimeMode: "supervised",
    nextRunAt: "2026-10-15T08:00:00Z",
    lastRunAt: null,
    lastRunStatus: null,
    lastRunError: null,
    runCount: 0,
    createdAt: "2026-10-01T10:00:00Z",
    updatedAt: "2026-10-01T10:00:00Z",
    createdBy: "user",
    creationSource: "web",
  } as never;

  it("gives the focus back to the routine's own row, though the panel lets go of the routine as it closes", async () => {
    const panel = document.createElement("div");
    panel.dataset.testid = "bot-panel";
    panel.innerHTML = `<button data-testid="routine-new">New routine</button><button data-routine-id="r1" data-testid="routine-row">Trip check</button>`;
    document.body.append(panel);
    const props = { bot, clock, wait: undefined, nowMs: Date.parse("2026-10-14T16:00:00.000Z"), onJump: () => {}, onDone: () => {}, onOpenChange: () => {}, clockInfo, prefill: null };
    act(() => root.render(createElement(RoutineDialog, { ...props, routine, open: true })));
    // The panel (RoutinesSection) closes it by forgetting which routine was open.
    act(() => root.render(createElement(RoutineDialog, { ...props, routine: null, open: false })));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect((document.activeElement as HTMLElement | null)?.dataset.testid).toBe("routine-row");
  });
});
