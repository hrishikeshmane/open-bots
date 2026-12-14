// @vitest-environment jsdom
/**
 * A task done (design-2): a row that arrives in Done today while the page is open gets one check
 * beside its time. A page that opens on finished work shows none, and neither does a failure.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const tasks = vi.hoisted(() => ({ value: { ready: true, unreachable: false, waiting: [] as Array<unknown>, working: [] as Array<unknown>, done: [] as Array<unknown>, waitingCount: 0, botsWaiting: 0, next: null } }));
vi.mock("./useTasks", () => ({ useTasks: () => tasks.value, useMinute: () => Math.floor(Date.parse("2026-12-13T10:30:00Z") / 60_000), chatIdOf: () => null }));
vi.mock("./actions", () => ({ setTasksEnvironment: () => undefined, allowOnce: vi.fn(), answerOption: vi.fn(), stopWork: vi.fn(), taskPath: () => "/" }));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: "desktop" }) }));
vi.mock("../../lib/bots", () => ({ botName: (_record: unknown, slug: string) => slug, useBotDirectory: () => ({ records: [], environmentId: null }) }));
vi.mock("../roster/parts", () => ({ RosterAvatar: () => null }));
vi.mock("../roster/previews", () => ({ usePreviewScope: () => undefined }));
vi.mock("../../connection/client", () => ({ t3: {} }));
vi.mock("@tanstack/react-router", () => ({ Link: (props: { children?: unknown }) => createElement("a", null, props.children as never), useNavigate: () => () => undefined }));

const { TasksPage } = await import("./TasksPage");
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
  tasks.value = { ...tasks.value, working: [], done: [], unreachable: false };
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

  it("shows no check for a run that didn't finish", () => {
    tasks.value = { ...tasks.value, working: [working] };
    draw();
    tasks.value = { ...tasks.value, working: [], done: [done("failed")] };
    draw();
    expect(check()).toBeNull();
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
    tasks.value = from(true) as never;
    draw();
    expect(host.querySelector("[data-testid=tasks-working]")).toBeNull();
    expect(host.querySelector("[data-testid=task-stop]")).toBeNull();
    expect(host.textContent).not.toContain("Working");
    expect(host.querySelector("[data-testid=tasks-waiting] [data-testid=task-row]")).not.toBeNull();
  });

  it("lists it under Working again when the computer is back", () => {
    tasks.value = from(false) as never;
    draw();
    expect(host.querySelectorAll("[data-testid=tasks-working] [data-testid=task-row]")).toHaveLength(1);
    expect(host.querySelector("[data-testid=task-stop]")).not.toBeNull();
  });
});
