// @vitest-environment jsdom
/**
 * The page, the sidebar's Tasks row and the tab's badge all read `useTasks`: a preview
 * arriving rebuilds the tasks once for the three of them, and the time zone is read once a minute,
 * not on every render (a 517-row scroll spent a fifth of its time building the same list three times);
 * and while previews arrive one after another, the tasks follow them at most every PREVIEW_BATCH_MS.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const calls = vi.hoisted(() => ({ builds: 0, zones: 0, refused: [] as Array<unknown> }));
const previews = vi.hoisted(() => ({ version: 0, listeners: new Set<() => void>() }));
const state = vi.hoisted(() => {
  const at = "2026-12-13T10:20:00Z";
  const chat = (index: number) => ({ id: `c${index}`, projectId: "p-1", status: "idle", pendingRuntimeRequest: null as { id: string; kind: string; createdAt: string } | null, lastError: null, latestRunCompletedAt: at, lastVisitedAt: null, activityRunStatus: null, activeRunId: null, latestRunStartedAt: at, latestUserMessageAt: null });
  return {
    shell: { threads: Array.from({ length: 40 }, (_, index) => chat(index)) },
    directory: { environmentId: "env-1", status: "ready", records: [{ slug: "ana", project: { id: "p-1" }, homeThread: { id: "c0" } }] },
    open: { status: "ready", records: [] },
    rooms: { rooms: [] },
    channels: { list: null },
    routines: { routines: [] },
    launcher: null as { instanceId: string; signInRefused: { at: string } | null } | null,
  };
});

vi.mock("@open-bots/bot-kit/tasks", async (actual) => {
  const real = (await actual()) as typeof import("@open-bots/bot-kit/tasks");
  return {
    ...real,
    buildTasks: (input: Parameters<typeof real.buildTasks>[0]) => {
      calls.builds += 1;
      calls.refused.push(input.signInRefused);
      return real.buildTasks(input);
    },
  };
});
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => state.routines }));
vi.mock("../../connection/client", () => ({ t3: { routines: { listAtom: () => "routines" } } }));
vi.mock("../../connection/hooks", () => ({ useShellState: () => state.shell, useServerInfo: () => null }));
vi.mock("../../lib/bots", () => ({ botName: (record: { slug: string }) => record.slug, useBotDirectory: () => state.directory }));
vi.mock("../../lib/handoffs", () => ({ useOpenHandoffs: () => state.open }));
vi.mock("../../lib/rooms", () => ({ useRooms: () => state.rooms }));
vi.mock("../channels/store", () => ({ useChannels: () => state.channels }));
vi.mock("../connection/health", () => ({ useComputerUnreachable: () => false }));
vi.mock("../connection/launcher", () => ({ useLauncher: () => state.launcher, launcherInfo: (probe: unknown) => probe }));
vi.mock("../details/ui", () => ({
  browserZone: () => {
    calls.zones += 1;
    return "UTC";
  },
}));
vi.mock("../roster/previews", () => ({
  cachedPreview: () => undefined,
  requestPreview: () => undefined,
  previewVersion: () => previews.version,
  subscribePreviews: (listener: () => void) => {
    previews.listeners.add(listener);
    return () => previews.listeners.delete(listener);
  },
}));

const { PREVIEW_BATCH_MS, useTasks } = await import("./useTasks");

/** One reader of the hook, as the page, the sidebar's row and the badge are. */
function Reader() {
  const tasks = useTasks();
  return createElement("span", { "data-done": tasks.done.length, "data-waiting": tasks.waitingCount });
}

let root: Root;
let host: HTMLDivElement;
// The hook's build and its batch are module-wide (every reader shares them): each test starts a
// minute later on a shell of its own, as a later page would.
let minute = 0;
beforeEach(() => {
  minute += 1;
  vi.useFakeTimers({ now: Date.parse("2026-12-13T10:30:00Z") + minute * 60_000, toFake: ["Date", "setTimeout", "clearTimeout"] });
  state.shell = { threads: [...state.shell.threads] };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  calls.builds = 0;
  calls.zones = 0;
  calls.refused = [];
  state.launcher = null;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const arrive = () =>
  act(() => {
    previews.version += 1;
    for (const listener of previews.listeners) listener();
  });

const three = () => act(() => root.render(createElement("div", null, createElement(Reader), createElement(Reader), createElement(Reader))));
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

describe("useTasks with three readers", () => {
  it("builds the tasks once per preview arriving, not once per reader", () => {
    three();
    expect(host.querySelector("span")?.dataset.done).toBe("40");
    expect(calls.builds).toBe(1);
    for (let index = 0; index < 5; index += 1) {
      wait(PREVIEW_BATCH_MS);
      arrive();
    }
    expect(calls.builds).toBe(6);
  });

  it("reads the time zone once a minute per reader, not on every render", () => {
    three();
    for (let index = 0; index < 5; index += 1) {
      wait(PREVIEW_BATCH_MS);
      arrive();
    }
    expect(calls.builds).toBe(6);
    expect(calls.zones).toBe(3);
  });
});

describe("useTasks while previews arrive one after another (a long list drawing its rows)", () => {
  it("follows a preview at once after a quiet spell, then at most once every PREVIEW_BATCH_MS", () => {
    three();
    wait(PREVIEW_BATCH_MS);
    arrive();
    expect(calls.builds).toBe(2);
    // Ten more within the window: none rebuilds now; the last one is built at the window's end.
    for (let index = 0; index < 10; index += 1) {
      wait(5);
      arrive();
    }
    expect(calls.builds).toBe(2);
    wait(PREVIEW_BATCH_MS);
    expect(calls.builds).toBe(3);
    wait(PREVIEW_BATCH_MS * 5);
    expect(calls.builds).toBe(3);
  });
});

describe("useTasks' shared build keeps every input it is made from", () => {
  it("a card held for the sidebar's grace shows once the hold ends (the build follows the hold)", () => {
    three();
    const card = { ...state.shell.threads[1]!, id: "c-card", status: "running", pendingRuntimeRequest: { id: "q-held", kind: "user_input", createdAt: new Date(Date.now()).toISOString() } };
    state.shell = { threads: [...state.shell.threads, card] };
    three();
    expect(host.querySelector("span")?.dataset.waiting).toBe("0");
    wait(1_100);
    expect([...host.querySelectorAll("span")].map((span) => span.dataset.waiting)).toEqual(["1", "1", "1"]);
  });

  it("after every reader has gone, a new page follows previews again", () => {
    three();
    act(() => root.render(createElement("div")));
    previews.version += 1;
    three();
    const built = calls.builds;
    wait(PREVIEW_BATCH_MS);
    arrive();
    expect(calls.builds).toBe(built + 1);
  });
});

describe("useTasks and the launcher", () => {
  it("hands Tasks the refused sign-in the launcher read (Claude's own code), with the Bots' instance", () => {
    three();
    expect(calls.refused.at(-1)).toBeNull();
    state.launcher = { instanceId: "claude-bots", signInRefused: { at: "2026-12-13T10:25:00.000Z" } };
    wait(60_000);
    three();
    expect(calls.refused.at(-1)).toEqual({ at: "2026-12-13T10:25:00.000Z", instanceId: "claude-bots" });
  });
});
