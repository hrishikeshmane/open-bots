// @vitest-environment jsdom
/**
 * A routine's row in the Bot panel (qa-5 F2). In the narrow panel a running routine's row reads
 * "Tomorrow's meeti…": the name and the when share one line and the when keeps its room
 * (`panelRowColumns`, a recorded layout rule kept as is). What the cut hides stays reachable whole:
 * to a mouse in the row's title, to a screen reader in the row's name (its words are in the DOM,
 * only drawn cut), and to a finger by tapping the row, which opens the routine's dialog with its
 * name as the title and when it runs in words.
 */
import type { RoutineView } from "@open-bots/t3-adapter";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(HTMLElement.prototype as { getAnimations?: () => Animation[] }).getAnimations ??= () => [];
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;

const NAME = "Tomorrow's meetings, with a prep note for each";
const NOW = Date.parse("2026-12-15T16:31:00Z");
const routine: RoutineView = {
  id: "r1",
  title: NAME,
  prompt: "Look at tomorrow's calendar and write a prep note for each meeting.",
  enabled: true,
  schedule: { type: "daily", timeOfDay: "16:30", weekdays: [1, 2, 3, 4, 5] },
  projectId: "p1" as never,
  threadId: "home" as never,
  threadMode: "existing" as never,
  model: { instanceId: "claude-bots", model: "claude-sonnet-5-5" },
  runtimeMode: "supervised",
  nextRunAt: "2026-12-16T16:30:00Z",
  lastRunAt: "2026-12-15T16:30:00Z",
  lastRunStatus: "running",
  lastRunError: null,
  runCount: 3,
  createdAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-01T10:00:00Z",
  createdBy: "user",
  creationSource: "web",
};
const LIST = { key: "routines" };
vi.mock("@effect/atom-react", () => ({ useAtomValue: (atom: unknown) => (atom === LIST ? { status: "ready", routines: [routine] } : null) }));
vi.mock("../../connection/client", () => ({ t3: { routines: { listAtom: () => LIST, upsert: {}, remove: {}, setEnabled: {} }, thread: { chatOutlineAtom: () => null } } }));
vi.mock("../../connection/hooks", () => ({ useServerInfo: () => null }));
vi.mock("../../connection/control", () => ({ useIsPhoneCredential: () => false }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: "desktop", pathname: "/bots/scout", setDetailsOpen: vi.fn() }) }));
vi.mock("../../lib/events", () => ({ useBotEvents: () => new Map(), removeEventTrigger: vi.fn(), saveEventRoutine: vi.fn(), useEventSources: () => ({ sources: [] }) }));
vi.mock("../../lib/limits", () => ({ refreshBotLimits: vi.fn(), useBotLimits: () => ({ status: "error" }), formatWhen: () => "", keepPaused: vi.fn(), raiseAndResume: vi.fn() }));
vi.mock("../../lib/routineChips", () => ({ editUnfinished: () => false }));
vi.mock("../../lib/routineClock", () => ({ installZone: () => "UTC", useRoutineClock: () => ({ status: "loading" }), forgetRoutineClock: vi.fn(), saveRoutine: vi.fn() }));
vi.mock("../../lib/proactive", () => ({ useProactive: () => ({ status: "loading" }) }));
vi.mock("../../lib/bots", () => ({ botModelProblem: () => null }));
vi.mock("../../lib/codexBots", () => ({ runRoutineNowChecked: vi.fn() }));
vi.mock("../../lib/commands", () => ({ runCommand: vi.fn() }));
vi.mock("../../lib/routineLog", () => ({ recordRoutineCreated: vi.fn() }));
vi.mock("../connection/launcher", () => ({ useHostModels: () => null }));
vi.mock("./intents", () => ({ clearRoutineIntent: vi.fn(), scrollToRequest: vi.fn(), useRoutineIntent: () => null }));
vi.mock("./fold", () => ({ useDetailsAttention: () => undefined }));
vi.mock("./panelNav", () => ({ setPanelPlace: vi.fn() }));
const bot = { slug: "scout", environmentId: "env", projectId: "p1", workspaceRoot: "/bots/scout", homeThread: { id: "home" }, name: "Scout", role: null, description: null, shape: null, color: null, model: routine.model };
vi.mock("./useSelectedBot", () => ({ useSelectedBot: () => ({ status: "ready", bot }) }));
vi.mock("./ui", async (importOriginal) => ({ ...(await importOriginal<typeof import("./ui")>()), browserZone: () => "UTC", useMinuteNow: () => NOW }));

const { RoutinesSection } = await import("./RoutinesSection");

let root: Root | null = null;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  host.remove();
  document.body.innerHTML = "";
});

const row = () => document.querySelector<HTMLButtonElement>("[data-testid=routine-row]")!;
/** The row's accessible name: a button named by its content (it has no aria-label). */
const nameOf = (element: HTMLElement) => element.textContent!.replace(/\s+/g, " ").trim();

describe("a running routine's row in the panel", () => {
  it("keeps its whole name and when for a mouse, a screen reader and a finger", async () => {
    root = createRoot(host);
    await act(async () => root!.render(createElement(RoutinesSection, { selection: { kind: "bot", slug: "scout" }, variant: "panel" } as never)));
    expect(row().dataset.marker).toBe("running");
    // The layout rule stays: the name is drawn cut when the panel is narrow.
    expect(row().querySelector("[data-testid=routine-name]")!.className).toMatch(/\btruncate\b/);
    expect(row().getAttribute("aria-label")).toBeNull();

    // A mouse: the title has the name and when it runs, whole.
    expect(row().title.startsWith(`${NAME}: `)).toBe(true);
    expect(row().title).toMatch(/4:30\s?PM/);

    // A screen reader: the row's name is its words, all of them.
    const spoken = nameOf(row());
    expect(spoken).toContain(NAME);
    expect(spoken).toMatch(/Weekdays 4:30\s?PM/);
    expect(spoken).toContain("Running");

    // A finger: a tap opens its dialog, named by the whole name, saying when it runs in words.
    expect(document.querySelector("[role=dialog]")).toBeNull();
    await act(async () => row().click());
    const dialog = document.querySelector<HTMLElement>("[role=dialog]")!;
    expect(dialog).not.toBeNull();
    const titleId = dialog.getAttribute("aria-labelledby");
    expect(titleId && document.getElementById(titleId)?.textContent).toBe(NAME);
    expect(document.querySelector("[data-testid=routine-sentence]")!.textContent).toMatch(/4:30\s?PM/);
  });
});
