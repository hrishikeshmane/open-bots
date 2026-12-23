// @vitest-environment jsdom
/**
 * A task done (design-2): a row that arrives in Done today while the page is open gets one check
 * beside its time. A page that opens on finished work shows none, and neither does a failure.
 */
import { Atom } from "effect/reactivity";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const asked = vi.hoisted(() => [] as Array<string>);
const tasks = vi.hoisted(() => ({ value: { ready: true, settled: true, unreachable: false, waiting: [] as Array<unknown>, working: [] as Array<unknown>, done: [] as Array<unknown>, waitingCount: 0, botsWaiting: 0, next: null, askPreview: (task: { readonly key: string }) => void asked.push(task.key) } }));
vi.mock("./useTasks", () => ({ useTasks: () => tasks.value, useMinute: () => Math.floor(Date.parse("2026-12-13T10:30:00Z") / 60_000), chatIdOf: () => chat.id }));
const chat = vi.hoisted(() => ({ id: null as string | null }));
vi.mock("./actions", () => ({ setTasksEnvironment: () => undefined, allowOnce: vi.fn(), answerOption: vi.fn(), stopWork: vi.fn(), taskPath: () => "/" }));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: "desktop" }) }));
// One directory, as the app's store hands every reader the same one.
const directory = vi.hoisted(() => ({ records: [], environmentId: null }));
vi.mock("../../lib/bots", () => ({ botName: (_record: unknown, slug: string) => slug, useBotDirectory: () => directory }));
vi.mock("../roster/parts", () => ({ RosterAvatar: () => null }));
vi.mock("../roster/previews", () => ({ usePreviewScope: () => undefined }));
const held = vi.hoisted(() => ({ note: null as unknown, place: undefined as unknown, takeBack: vi.fn() }));
vi.mock("../../connection/client", () => ({ t3: { thread: { interrupt: { label: "interrupt" }, chatOutlineAtom: () => Atom.make(null), heldEdits: { subscribe: () => () => undefined, version: () => 0, note: () => held.note, place: () => held.place, takeBack: held.takeBack } } } }));
const navigated = vi.hoisted(() => [] as Array<unknown>);
vi.mock("@tanstack/react-router", () => ({ Link: (props: { children?: unknown }) => createElement("a", null, props.children as never), useNavigate: () => (to: unknown) => void navigated.push(to) }));

const { SETTLE_MS, TasksPage } = await import("./TasksPage");
const { buildTasks } = await import("@open-bots/bot-kit/tasks");

const at = Date.parse("2026-12-13T10:20:00Z");
const base = { slug: "travel-planner", threadId: null, room: null, line: "Comparing the venues", at, routineId: null };
const working = { ...base, key: "work:t1", runId: "run-1" };
const done = (outcome: "ok" | "failed" | "quiet") => ({ ...base, key: "done:t1", line: "Lisbon wins on price and dates.", outcome, unread: true });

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
  tasks.value = { ...tasks.value, waiting: [], working: [], done: [], waitingCount: 0, unreachable: false, settled: true };
  asked.length = 0;
});
const draw = () => act(() => root.render(createElement(TasksPage)));
const check = () => host.querySelector("[data-testid=task-done-check]");

describe("Tasks while the computer can't be reached (#143's question)", () => {
  it("never says you're all caught up: it says it shows what was saved and can't check for new tasks", () => {
    draw();
    expect(host.querySelector("[data-testid=tasks-empty]")?.textContent).toBe("You're all caught up. Nothing needs you right now.");
    tasks.value = { ...tasks.value, unreachable: true };
    draw();
    expect(host.textContent).not.toContain("caught up");
    expect(host.textContent).not.toContain("Nothing needs you");
    expect(host.querySelector("[data-testid=tasks-empty]")).toBeNull();
    expect(host.querySelector("[data-testid=tasks-empty-offline]")?.textContent).toBe("Offline · showing what was saved" + "Can't check for new tasks until your computer is back.");
  });

  it("with saved rows, says the same in place of \"Nothing needs you right now\"", () => {
    tasks.value = { ...tasks.value, done: [done("ok")] };
    draw();
    expect(host.querySelector("[data-testid=tasks-nothing-waits]")?.textContent).toBe("Nothing needs you right now.");
    tasks.value = { ...tasks.value, unreachable: true };
    draw();
    expect(host.querySelector("[data-testid=tasks-nothing-waits]")?.textContent).toBe("Offline · showing what was saved");
    expect(host.querySelector("[data-testid=task-row]")).not.toBeNull();
  });
});

describe("Tasks: a task done", () => {
  it("checks a row that finishes while the page is open, and keeps the check", () => {
    tasks.value = { ...tasks.value, working: [working] };
    draw();
    expect(check()).toBeNull();
    tasks.value = { ...tasks.value, working: [], done: [done("ok")] };
    draw();
    expect(check()?.getAttribute("aria-label")).toBe("Just finished");
    tasks.value = { ...tasks.value };
    draw();
    expect(check()).not.toBeNull();
  });

  it("shows no check for work that was done before the page opened", () => {
    tasks.value = { ...tasks.value, done: [done("ok")] };
    draw();
    expect(host.querySelector("[data-testid=task-row]")).not.toBeNull();
    expect(check()).toBeNull();
  });

  // A load draws in steps (the chats, then routines and the handoff ledger): a row of a later step was there all along.
  it("shows no check for a row that arrives while the page is still loading", () => {
    const routineDone = { ...done("ok"), key: "routine:brief", routineId: "brief", line: "Morning brief" };
    tasks.value = { ...tasks.value, done: [done("ok")], settled: false };
    draw();
    tasks.value = { ...tasks.value, done: [done("ok"), routineDone], settled: true };
    draw();
    expect(host.querySelectorAll("[data-testid=task-row]").length).toBe(2);
    expect(check()).toBeNull();
    expect(host.querySelector(".enter-rise")).toBeNull();
    tasks.value = { ...tasks.value, working: [working] };
    draw();
    tasks.value = { ...tasks.value, working: [], done: [{ ...done("ok"), key: "done:t2" }, done("ok"), routineDone] };
    draw();
    expect(check()?.closest("[data-task-key]")?.getAttribute("data-task-key")).toBe("done:t2");
  });

  it("shows no check for a run that didn't finish", () => {
    tasks.value = { ...tasks.value, working: [working] };
    draw();
    tasks.value = { ...tasks.value, working: [], done: [done("failed")] };
    draw();
    expect(check()).toBeNull();
  });
});

describe("Tasks: a row that leaves", () => {
  // Its space closes over --duration-exit, sliding the rows below up; under reduced motion (the
  // computer's setting or Settings › Motion › Reduced, theme.css's motion-reduce variant) only the
  // fade may run, so the rows below take their places at once.
  it("closes its space with motion, and only fades under reduced motion", () => {
    const other = { ...working, key: "work:t2", runId: "run-2", line: "Booking the train" };
    tasks.value = { ...tasks.value, working: [working, other] };
    draw();
    tasks.value = { ...tasks.value, working: [other] };
    draw();
    const slot = host.querySelector<HTMLElement>('[data-task-slot="work:t1"]');
    expect(slot?.dataset.leaving).toBe("collapse");
    const classes = slot?.className.split(/\s+/) ?? [];
    expect(classes).toContain("grid-rows-[0fr]");
    expect(classes).toContain("transition-[grid-template-rows,opacity]");
    expect(classes).toContain("motion-reduce:transition-opacity");
  });
});

describe("Tasks: Stop under a finger (QA d-08)", () => {
  it("keeps its 28px look and grows a 44px-tall hit area only for a coarse pointer", () => {
    tasks.value = { ...tasks.value, working: [working] };
    draw();
    const stop = host.querySelector("[data-testid=task-stop]")!;
    expect(stop.className).toMatch(/\bh-7\b/);
    expect(stop.className).toMatch(/pointer-coarse:after:min-h-11/);
    expect(stop.className).toMatch(/\brelative\b/);
  });
});

describe("Tasks: an edit allowed while a command runs", () => {
  it("says what it waits for on its row, with Take it back in place of Allow once; then where the file goes now", async () => {
    const edit = { requestId: "a", requestKind: "file-change", appName: null, tool: { kind: "file_change", id: "t", paths: ["/b/scout/a.md"], failed: false } };
    tasks.value = { ...tasks.value, waiting: [{ ...base, key: "wait:a", requestId: "a", other: null, line: "Wants to edit a file", kind: "approval", detail: edit }], waitingCount: 1 } as never;
    chat.id = "t1";
    held.note = { kind: "waiting", command: "npm run build", threadId: "t2" };
    try {
      draw();
      expect(host.querySelector("[data-testid=held-edit-command]")?.textContent).toBe("npm run build");
      expect(host.querySelector("[data-testid=task-allow]")).toBeNull();
      await act(async () => host.querySelector<HTMLElement>("[data-testid=held-edit-take-back]")!.click());
      expect(held.takeBack).toHaveBeenCalledWith(directory.environmentId, "t1", "a");
      expect(navigated).toEqual([]);
      act(() => root.unmount());
      root = createRoot(host);
      held.note = { kind: "moved", place: "/else/a.md" };
      held.place = "/else/a.md";
      draw();
      expect(host.querySelector("[data-testid=approval-leads-to]")?.textContent).toContain("/else/a.md");
      expect(host.querySelector("[data-testid=task-allow]")).not.toBeNull();
    } finally {
      chat.id = null;
      held.note = null;
      held.place = undefined;
    }
  });
});

describe("Tasks: a focused row's key hints are not in the buttons' names", () => {
  it("names Stop \"Stop\" with its key as aria-keyshortcuts, not \"Stop S\"", async () => {
    tasks.value = { ...tasks.value, working: [working] };
    draw();
    const row = host.querySelector<HTMLElement>("[data-testid=task-row]")!;
    await act(async () => row.focus());
    const stop = host.querySelector<HTMLElement>("[data-testid=task-stop]")!;
    const kbd = stop.querySelector("kbd");
    expect(kbd?.textContent).toBe("S");
    expect(kbd?.getAttribute("aria-hidden")).toBe("true");
    expect(stop.getAttribute("aria-keyshortcuts")).toBe("S");
  });

  it("names Allow once \"Allow once\" and an answer by its words, not \"Allow once Y\" or \"AKyoto\"", async () => {
    const waitingRow = { ...base, key: "wait:a", requestId: "a", other: null, line: "Wants to run a command" };
    const command = { requestId: "a", requestKind: "command", appName: null, tool: { kind: "command", id: "t", command: "npm test", program: null, exitCode: null, failed: false, outputOmitted: false, workspacePreparation: false } };
    const question = { requestId: "q", requestKind: "user_input", appName: null, tool: null, questions: [{ id: "venue", header: "Venue", question: "Which venue?", options: [{ label: "Kyoto", description: "", value: "Kyoto" }], multiSelect: false, allowCustomAnswer: true, required: true, initialAnswer: null }] };
    tasks.value = { ...tasks.value, waiting: [{ ...waitingRow, kind: "approval", detail: command }, { ...waitingRow, key: "wait:q", requestId: "q", kind: "question", detail: question }], waitingCount: 2 } as never;
    draw();
    const [first] = host.querySelectorAll<HTMLElement>("[data-testid=task-row]");
    await act(async () => first!.focus());
    const allow = host.querySelector<HTMLElement>("[data-testid=task-allow]")!;
    expect(allow.querySelector("kbd")?.getAttribute("aria-hidden")).toBe("true");
    expect(allow.getAttribute("aria-keyshortcuts")).toBe("Y");
    const letter = host.querySelector<HTMLElement>("[data-testid=task-option] > span");
    expect(letter?.textContent).toBe("A");
    expect(letter?.getAttribute("aria-hidden")).toBe("true");
  });
});

describe("Tasks while this page can't reach the computer", () => {
  // The page over the real derive (bot-kit buildTasks): a Bot at work, one with a question.
  const NOW = Date.parse("2026-12-13T10:30:00Z");
  const shell = (id: string, projectId: string, patch: Record<string, unknown>) => ({ id, projectId, status: "idle", pendingRuntimeRequest: null, lastError: null, latestRunCompletedAt: null, lastVisitedAt: null, activityRunStatus: null, activeRunId: null, latestRunStartedAt: null, ...patch });
  const from = (unreachable: boolean) => ({
    ready: true,
    ...buildTasks({
      now: NOW,
      bots: [
        { slug: "travel-planner", name: "Travel Planner", projectId: "p-1", homeThreadId: "home-1" },
        { slug: "inbox", name: "Inbox", projectId: "p-2", homeThreadId: "home-2" },
      ],
      chats: [shell("home-1", "p-1", { status: "running", activeRunId: "run-1", latestRunStartedAt: "2026-12-13T10:20:00Z" }), shell("home-2", "p-2", { status: "running", activeRunId: "run-2", pendingRuntimeRequest: { id: "q1", kind: "user_input", createdAt: "2026-12-13T10:25:00Z" } })],
      unreachable,
    }),
  });

  it("lists nobody under Working and offers no Stop; what waits on you stays", () => {
    tasks.value = { ...tasks.value, ...from(true) } as never;
    draw();
    expect(host.querySelector("[data-testid=tasks-working]")).toBeNull();
    expect(host.querySelector("[data-testid=task-stop]")).toBeNull();
    expect(host.textContent).not.toContain("Working");
    expect(host.querySelector("[data-testid=tasks-waiting] [data-testid=task-row]")).not.toBeNull();
  });

  it("lists it under Working again when the computer is back", () => {
    tasks.value = { ...tasks.value, ...from(false) } as never;
    draw();
    expect(host.querySelectorAll("[data-testid=tasks-working] [data-testid=task-row]")).toHaveLength(1);
    expect(host.querySelector("[data-testid=task-stop]")).not.toBeNull();
  });
});

describe("Tasks with many rows (517 rows drew every one)", () => {
  // 200 waiting on you (or `waitingRows`) and the rest done today: 2,000 rows.
  const many = (waitingRows = 200) => {
    const waiting = Array.from({ length: waitingRows }, (_, index) => ({ ...base, key: `wait:${index}`, kind: "sign-in", requestId: `r${index}`, other: null, detail: null, line: `Waiting ${index}` }));
    const doneRows = Array.from({ length: 2000 - waitingRows }, (_, index) => ({ ...base, key: `done:${index}`, line: `Done ${index}`, outcome: "ok", unread: false }));
    tasks.value = { ...tasks.value, waiting, done: doneRows, waitingCount: waitingRows };
  };
  const rows = () => [...host.querySelectorAll<HTMLElement>("[data-testid=task-row]")];
  const press = (key: string) => act(() => void (document.activeElement ?? host).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));

  it("draws the rows near the view, not all 2,000, under every heading, with the whole count", () => {
    many();
    draw();
    expect(rows().length).toBeGreaterThan(5);
    expect(rows().length).toBeLessThanOrEqual(100);
    expect(host.querySelector("[data-testid=tasks-waiting-count]")?.textContent).toBe("200");
    expect(host.querySelector("[data-testid=tasks-page]")?.getAttribute("data-waiting")).toBe("200");
    expect(host.querySelector("[data-testid=tasks-list]")?.getAttribute("data-rows")).toBe("2000");
    expect(host.querySelector("[data-testid=tasks-done] h2")?.textContent).toBe("Done today");
    expect(host.querySelector("[data-testid=tasks-waiting] h2")?.textContent).toContain("Waiting on you");
  });

  it("asks for the previews of the rows it draws only", () => {
    many();
    draw();
    expect(asked.length).toBeGreaterThan(0);
    expect(new Set(asked).size).toBeLessThanOrEqual(100);
    expect(new Set(asked)).toEqual(new Set(rows().map((row) => row.dataset.taskKey)));
  });

  it("End reaches the last row and focuses it; Home and ↑ come back", () => {
    many();
    draw();
    act(() => rows()[0]!.focus());
    press("End");
    expect((document.activeElement as HTMLElement | null)?.dataset.taskKey).toBe("done:1799");
    expect(rows().length).toBeLessThanOrEqual(100);
    press("ArrowUp");
    expect((document.activeElement as HTMLElement | null)?.dataset.taskKey).toBe("done:1798");
    press("Home");
    expect((document.activeElement as HTMLElement | null)?.dataset.taskKey).toBe("wait:0");
  });

  it("↓ walks past the rows first drawn, one row at a time, across a heading", () => {
    // 30 waiting on you, so the walk crosses into Done today on its way. Each press is a render of
    // the 2,000-row list (about 7 ms in jsdom alone, 20 ms on a loaded machine): the walk goes ten
    // rows past the last one first drawn, not a fixed 250 presses (which took 3.8 to 5.4 s under load).
    many(30);
    draw();
    const order = [...(tasks.value.waiting as Array<{ key: string }>), ...(tasks.value.done as Array<{ key: string }>)].map((task) => task.key);
    const first = rows().map((row) => order.indexOf(row.dataset.taskKey!));
    expect(first.length).toBeLessThan(order.length);
    const goal = Math.max(...first) + 10;
    expect(goal).toBeGreaterThan(30);
    act(() => rows()[0]!.focus());
    for (let step = 1; step <= goal; step += 1) {
      press("ArrowDown");
      expect((document.activeElement as HTMLElement | null)?.dataset.taskKey, `press ${step}`).toBe(order[step]);
    }
    expect(rows().length).toBeLessThanOrEqual(100);
  });

  it("draws every row of a short list (80 or fewer)", () => {
    tasks.value = { ...tasks.value, done: Array.from({ length: 80 }, (_, index) => ({ ...base, key: `done:${index}`, line: `Done ${index}`, outcome: "ok", unread: false })) };
    draw();
    expect(rows()).toHaveLength(80);
  });
});

describe("Tasks while the list scrolls (59-92 ms frames at 517 rows)", () => {
  // 2,000 rows done today, laid out by the window's estimate: jsdom lays nothing out, so every box
  // is drawn at the scroller's offset (the list moves up as the page scrolls) and has no height.
  let scrolled = 0;
  const realRect = HTMLElement.prototype.getBoundingClientRect;
  beforeEach(() => {
    scrolled = 0;
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const top = this.dataset.testid === "tasks-page" ? 0 : -scrolled;
      return { top, bottom: top, left: 0, right: 0, width: 0, height: 0, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
    };
  });
  afterEach(() => {
    HTMLElement.prototype.getBoundingClientRect = realRect;
  });
  const doneRows = (line: (index: number) => string) => Array.from({ length: 2000 }, (_, index) => ({ ...base, key: `done:${index}`, line: line(index), outcome: "ok", unread: false }));
  const keys = () => new Set([...host.querySelectorAll<HTMLElement>("[data-testid=task-row]")].map((row) => row.dataset.taskKey));
  const scrollTo = (y: number) =>
    act(() => {
      const page = host.querySelector<HTMLElement>("[data-testid=tasks-page]")!;
      scrolled = y;
      Object.defineProperty(page, "scrollTop", { configurable: true, get: () => scrolled });
      page.dispatchEvent(new Event("scroll"));
    });

  it("rows passed during a scroll ask for their previews once the list is still, not on the way", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      tasks.value = { ...tasks.value, done: doneRows((index) => `Done ${index}`) };
      draw();
      asked.length = 0;
      for (let step = 1; step <= 40; step += 1) {
        scrollTo(240 * step);
        act(() => void vi.advanceTimersByTime(16));
      }
      expect(asked).toEqual([]);
      act(() => void vi.advanceTimersByTime(SETTLE_MS));
      expect(asked.length).toBeGreaterThan(0);
      expect(new Set(asked)).toEqual(keys());
      expect(keys().has("done:5")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves no settle timer behind when the page closes mid-scroll (it would fire on a page that is gone)", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      tasks.value = { ...tasks.value, done: doneRows((index) => `Done ${index}`) };
      draw();
      const idle = vi.getTimerCount();
      scrollTo(240);
      expect(vi.getTimerCount()).toBeGreaterThan(idle);
      act(() => root.unmount());
      expect(vi.getTimerCount()).toBe(0);
      root = createRoot(host);
    } finally {
      vi.useRealTimers();
    }
  });

  it("moves its window a few rows at a time", () => {
    // Each move draws its new rows in one frame: half a screen of them at once (8 here) and that
    // frame was missed now and then during a wheel. Scrolled 50 px at a time, a move draws a handful.
    tasks.value = { ...tasks.value, done: doneRows((index) => `Done ${index}`) };
    draw();
    let before = keys();
    let most = 0;
    let moves = 0;
    for (let step = 1; step <= 60; step += 1) {
      scrollTo(50 * step);
      const now = keys();
      const added = [...now].filter((key) => !before.has(key)).length;
      if (added > 0) moves += 1;
      most = Math.max(most, added);
      before = now;
    }
    expect(moves).toBeGreaterThan(3);
    expect(most).toBeLessThanOrEqual(6);
  });
});

describe("a done row's outcome", () => {
  it("is said once: after the row's own words, or as its words when it has none (a restart cut the run before a reply)", () => {
    const rows = [
      { ...done("ok"), key: "done:a", outcome: "stopped", line: "" },
      { ...done("failed"), key: "done:b", line: "" },
      { ...done("quiet"), key: "done:c", line: "" },
      { ...done("ok"), key: "done:d", outcome: "stopped" },
      { ...done("failed"), key: "done:e" },
    ];
    tasks.value = { ...tasks.value, done: rows };
    draw();
    const lines = [...host.querySelectorAll<HTMLElement>("[data-testid=task-line]")].map((line) => line.textContent);
    expect(lines).toEqual(["Stopped", "Didn't finish", "Nothing new", "Lisbon wins on price and dates. · Stopped", "Lisbon wins on price and dates. · didn't finish"]);
  });
});

describe("a row's line (cut at a 20 px text size on a touch tablet)", () => {
  it("is one line by design, unread or not, and its whole words stay a hover, a screen reader and a tap away", () => {
    const long = "Fake agent here (no model was called). You said \"Thanks, that is everything for this week\".";
    tasks.value = { ...tasks.value, working: [{ ...working, line: long }], done: [{ ...done("ok"), key: "done:t2", line: long }] };
    draw();
    const lines = [...host.querySelectorAll<HTMLElement>("[data-testid=task-line]")];
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      // calm-ui: a row's detail is one line, marked so for the eye and for the text-size check.
      expect(line.hasAttribute("data-one-line")).toBe(true);
      expect(line.title).toBe(long);
      expect(line.closest("[data-testid=task-row]")?.getAttribute("aria-label")).toContain(long);
    }
  });
});

describe("Tasks: a run that failed on the sign-in", () => {
  const signedOut = { slug: "travel-planner", threadId: null, room: null, line: "Morning check couldn't run: sign in to Claude again.", at, key: "signed-out:t1", kind: "signed-out", requestId: null, other: null, detail: null, signInRow: "claude" };

  it("waits with its own line and the card's Sign in, to the same Settings row; the page never says nothing needs you", () => {
    tasks.value = { ...tasks.value, waiting: [signedOut], waitingCount: 1 };
    navigated.length = 0;
    draw();
    const row = host.querySelector<HTMLElement>("[data-testid=task-row]");
    expect(row?.getAttribute("data-kind")).toBe("signed-out");
    expect(row?.querySelector("[data-testid=task-line]")?.textContent).toBe("Morning check couldn't run: sign in to Claude again.");
    expect(host.textContent).not.toContain("Nothing needs you");
    const signIn = host.querySelector<HTMLElement>("[data-testid=task-sign-in]");
    expect(signIn?.textContent).toBe("Sign in");
    act(() => signIn!.click());
    expect(navigated).toEqual([{ to: "/settings", hash: "usage", search: { row: "claude" } }]);
  });

  it("says where its Try again is: a chip that opens the chat, whose card has it", () => {
    tasks.value = { ...tasks.value, waiting: [signedOut], waitingCount: 1 };
    navigated.length = 0;
    draw();
    const chips = [...host.querySelectorAll<HTMLElement>("[data-testid=task-row] button")].map((chip) => chip.textContent);
    expect(chips).toEqual(["Sign in", "Open to try again"]);
    // The same place the row itself opens (its chat, at the card).
    act(() => host.querySelector<HTMLElement>("[data-testid=task-row]")!.click());
    act(() => host.querySelector<HTMLElement>("[data-testid=task-retry]")!.click());
    expect(navigated).toHaveLength(2);
    expect(navigated[1]).toEqual(navigated[0]);
  });
});

describe("Tasks: a row the launcher tells of", () => {
  it("only ever opens its chat: no key of its own and no click sends anything", async () => {
    const actions = await import("./actions");
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      for (const kind of ["handoff", "answer", "held"]) {
        const row = { ...base, key: `${kind}:1`, kind, requestId: null, detail: null, other: "inbox" };
        tasks.value = { ...tasks.value, waiting: [row], waitingCount: 1 };
        draw();
        const node = host.querySelector<HTMLElement>(`[data-task-key="${kind}:1"]`)!;
        expect(node.closest("[data-launcher-fed]")).not.toBeNull();
        expect(node.querySelector("button")).toBeNull();
        act(() => node.focus());
        vi.setSystemTime(Date.now() + 1_000);
        navigated.length = 0;
        for (const key of ["y", "s", "a", "b", " "]) act(() => void node.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
        expect(navigated).toEqual([]);
        act(() => void node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
        act(() => node.click());
        expect(navigated).toEqual([{ href: "/" }, { href: "/" }]);
      }
    } finally {
      vi.useRealTimers();
    }
    for (const send of [actions.allowOnce, actions.answerOption, actions.stopWork]) expect(send).not.toHaveBeenCalled();
  });
});
