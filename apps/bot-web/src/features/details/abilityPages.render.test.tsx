// @vitest-environment jsdom
/**
 * Bot settings › Routines, Helpers, Pages and Skills: each page's card says what the ability is,
 * whether this Bot has it (Claude Bots only, while the launcher's guard is ready; skills never),
 * and, where its permission level decides, whether it asks first, with the way to change that.
 * Helpers lists every helper the Bot started with the one thing to do about each; Pages its Pages.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let level: string | null = "important";
let guard: "ok" | "missing" | null = "ok";
let instanceId = "claude-bots";
let threads: ReadonlyArray<Record<string, unknown>> | undefined = [];
const runCommand = vi.fn(async () => ({ ok: true }));
const interrupt = { name: "interrupt" };

vi.mock("@open-bots/t3-adapter", () => ({ BOTS_PROVIDER_INSTANCE_ID: "claude-bots" }));
vi.mock("../../lib/permissions", () => ({ useBotPermissionLevel: () => level }));
vi.mock("../connection/launcher", () => ({ useLauncher: () => ({}), launcherInfo: () => (guard === null ? null : { t3Guard: guard }) }));
vi.mock("../../connection/hooks", () => ({ useShellState: () => (threads === undefined ? undefined : { threads }) }));
vi.mock("../../connection/client", () => ({ t3: { thread: { interrupt } } }));
vi.mock("../../lib/commands", () => ({ runCommand }));
vi.mock("./RoutinesSection", () => ({ RoutinesSection: () => createElement("div", { "data-testid": "routines-list" }) }));
vi.mock("../files/PagesSection", async (original) => ({
  ...(await original<typeof import("../files/PagesSection")>()),
  useBotPages: () => ({ list: { status: "ready", pages: [{ id: "p1", title: "Sales", threadId: "t-home", updatedAt: null, versions: 2 }] }, refresh: () => {} }),
}));
vi.mock("../../connection/control", () => ({ launcherControlClient: () => null }));
vi.mock("./useSelectedBot", () => ({
  useSelectedBot: () => ({ status: "ready", bot: { slug: "ana", name: "Ana", environmentId: "env", projectId: "p-ana", homeThread: { id: "t-home" }, model: { instanceId, model: "m" } } }),
  DetailsLoading: () => null,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: (props: { to: string; params?: Record<string, string>; search?: { section?: string }; children?: unknown; className?: string; "data-testid"?: string }) => {
    const href = Object.entries(props.params ?? {}).reduce((path, [key, value]) => path.replace(`$${key}`, value), props.to) + (props.search?.section ? `?section=${props.search.section}` : "");
    return createElement("a", { href, className: props.className, "data-testid": props["data-testid"] }, props.children as never);
  },
}));

const { BotHelpersPage, BotPagesPage, BotRoutinesPage, BotSkillsPage } = await import("./abilityPages");

let root: Root | null = null;
let host: HTMLDivElement;
const show = (page: typeof BotHelpersPage) =>
  act(() => {
    root ??= createRoot(host);
    root.render(createElement(page, { selection: { kind: "bot", slug: "ana" } } as never));
  });
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  level = "important";
  guard = "ok";
  instanceId = "claude-bots";
  threads = [];
  runCommand.mockClear();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

const card = (ability: string) => host.querySelector<HTMLElement>(`[data-testid=ability-${ability}]`)!;
const status = (ability: string) => card(ability).querySelector("[data-testid=ability-status]")?.textContent ?? null;
const levelLink = (ability: string) => card(ability).querySelector("[data-testid=ability-level-link]");

describe("the ability cards", () => {
  it("a Claude Bot starts helpers without asking at Asks for important things, and says where to change that", () => {
    show(BotHelpersPage);
    expect(status("helpers")).toBe("Without asking");
    expect(card("helpers").textContent).toContain("at its level, Asks for important things");
    expect(levelLink("helpers")?.getAttribute("href")).toBe("/bots/ana/edit?section=rules");
  });

  it("asks first at Asks every time", () => {
    level = "ask";
    show(BotRoutinesPage);
    expect(status("routines")).toBe("Asks first");
    expect(card("routines").textContent).toContain("asks you on a card first at its level, Asks every time");
    expect(host.querySelector("[data-testid=routines-list]")).not.toBeNull();
  });

  it("shows Pages without asking at every level: the level isn't what decides", () => {
    level = "ask";
    show(BotPagesPage);
    expect(status("pages")).toBe("Without asking");
    expect(levelLink("pages")).toBeNull();
  });

  it("is off for a Bot on another provider, and says only Claude Bots have it", () => {
    instanceId = "codex-bots";
    show(BotHelpersPage);
    expect(card("helpers").getAttribute("data-state")).toBe("off");
    expect(status("helpers")).toBe("Off");
    expect(card("helpers").textContent).toContain("Only Claude Bots can start helpers.");
    expect(levelLink("helpers")).toBeNull();
  });

  it("is off while the launcher's guard isn't ready, and says what to try", () => {
    guard = "missing";
    show(BotPagesPage);
    expect(status("pages")).toBe("Off");
    expect(card("pages").textContent).toContain("Restart OpenBots to try again.");
  });

  it("says nothing it doesn't know yet", () => {
    guard = null;
    show(BotHelpersPage);
    expect(card("helpers").getAttribute("data-state")).toBe("unknown");
    expect(status("helpers")).toBeNull();
    expect(host.querySelector("[data-testid=ability-detail]")).toBeNull();
  });

  it("skills are off for every Bot, with why", () => {
    show(BotSkillsPage);
    expect(status("skills")).toBe("Off");
    expect(card("skills").textContent).toContain("No Bot runs skills");
    expect(levelLink("skills")).toBeNull();
  });
});

describe("Helpers it started", () => {
  const helper = (id: string, more: Record<string, unknown>) => ({ id, projectId: "p-ana", helperOf: "t-home", title: `Helper ${id}`, status: "idle", activityRunStatus: "completed", pendingRuntimeRequest: null, createdAt: "2026-11-14T09:00:00.000Z", ...more });

  it("says none yet, in the Bot's name", () => {
    show(BotHelpersPage);
    expect(host.querySelector("[data-testid=helpers-empty]")?.textContent).toBe("None yet. When Ana hands work to a helper, it shows here with what it's doing.");
  });

  it("lists each with what it's doing and the one thing to do: Stop, Answer, or open the chat it came from", () => {
    threads = [
      { id: "t-home", projectId: "p-ana", helperOf: null, title: "Ana", status: "idle", pendingRuntimeRequest: null, createdAt: "2026-11-01T00:00:00.000Z" },
      { id: "t-side", projectId: "p-ana", helperOf: null, title: "Trip plan", status: "idle", pendingRuntimeRequest: null, createdAt: "2026-11-02T00:00:00.000Z" },
      helper("h-work", { status: "running", createdAt: "2026-11-14T09:03:00.000Z" }),
      helper("h-ask", { status: "running", pendingRuntimeRequest: { id: "r", kind: "approval" }, createdAt: "2026-11-14T09:02:00.000Z" }),
      helper("h-done", { helperOf: "t-side", createdAt: "2026-11-14T09:01:00.000Z" }),
    ];
    show(BotHelpersPage);
    const rows = [...host.querySelectorAll<HTMLElement>("[data-testid=bot-helper-row]")];
    expect(rows.map((row) => row.getAttribute("data-state"))).toEqual(["working", "needs-you", "done"]);
    expect(rows[0]!.textContent).toContain("Working · from Ana's chat");
    expect(rows[1]!.querySelector("[data-testid=bot-helper-answer]")?.getAttribute("href")).toBe("/bots/ana");
    expect(rows[2]!.textContent).toContain("Done · from Trip plan");
    expect(rows[2]!.querySelector("[data-testid=bot-helper-open]")?.getAttribute("href")).toBe("/bots/ana/chats/t-side");
    act(() => rows[0]!.querySelector<HTMLElement>("[data-testid=bot-helper-stop]")!.click());
    expect(runCommand).toHaveBeenCalledWith(interrupt, { environmentId: "env", threadId: "h-work" });
  });
});

describe("Its Pages", () => {
  it("lists the Bot's Pages under a name that isn't the page's title again", () => {
    show(BotPagesPage);
    const list = host.querySelector<HTMLElement>("[data-testid=bot-pages]")!;
    expect(list.querySelector("h2")?.textContent).toBe("Its Pages");
    expect([...list.querySelectorAll("[data-testid=page-row]")].map((row) => row.textContent)).toEqual(["Sales2 versions"]);
  });
});
