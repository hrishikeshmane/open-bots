// @vitest-environment jsdom
/**
 * A task done (design-2): a row that arrives in Done today while the page is open gets one check
 * beside its time. A page that opens on finished work shows none, and neither does a failure.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const tasks = vi.hoisted(() => ({ value: { ready: true, waiting: [] as Array<unknown>, working: [] as Array<unknown>, done: [] as Array<unknown>, waitingCount: 0, botsWaiting: 0, next: null } }));
vi.mock("./useTasks", () => ({ useTasks: () => tasks.value, useMinute: () => Math.floor(Date.parse("2026-12-13T10:30:00Z") / 60_000), chatIdOf: () => null }));
vi.mock("./actions", () => ({ setTasksEnvironment: () => undefined, allowOnce: vi.fn(), answerOption: vi.fn(), stopWork: vi.fn(), taskPath: () => "/" }));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: "desktop" }) }));
vi.mock("../../lib/bots", () => ({ botName: (_record: unknown, slug: string) => slug, useBotDirectory: () => ({ records: [], environmentId: null }) }));
vi.mock("../roster/parts", () => ({ RosterAvatar: () => null }));
vi.mock("../roster/previews", () => ({ usePreviewScope: () => undefined }));
vi.mock("../../connection/client", () => ({ t3: {} }));
vi.mock("@tanstack/react-router", () => ({ Link: (props: { children?: unknown }) => createElement("a", null, props.children as never), useNavigate: () => () => undefined }));

const { TasksPage } = await import("./TasksPage");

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
  tasks.value = { ...tasks.value, working: [], done: [] };
});
const draw = () => act(() => root.render(createElement(TasksPage)));
const check = () => host.querySelector("[data-testid=task-done-check]");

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
