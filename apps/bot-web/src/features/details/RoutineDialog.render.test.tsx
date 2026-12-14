// @vitest-environment jsdom
/**
 * The routine dialog says what the server will do (qa-2): an interval past the Bot's cap says the
 * cap pauses it (d-01, a warning, not a refusal), "Catch up on start" off says a server back within
 * 10 minutes still runs the slot late (d-18), and a zone typed in lower case is kept by its
 * canonical name (d-05).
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
    // Plain words: the zone and that it isn't this browser's; no "UTC time" twice, no server clock (qa-2 d-17).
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
      expect(dialog.querySelector(`[data-testid=${id}]`)?.className, id).toMatch(/max-md:after:-inset-3\.5/);
    }
    expect(dialog.className).toMatch(/max-md:\[&>button\[aria-label=Close\]\]:size-11/);
    expect(dialog.querySelector("[data-testid=routine-time]")?.closest(".w-32")?.className).toMatch(/max-md:w-38/);
  });
});
