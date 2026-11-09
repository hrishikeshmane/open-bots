// @vitest-environment jsdom
/**
 * OpenBot's first-run bubbles (FirstRun.tsx): the script's words, a field that saves on Enter and
 * then shows the answer, and the app cards: Connect opens the apps dialog, a connected app says so,
 * and a computer that can't run apps says so in one line with no button.
 */
import { FIRST_RUN_COPY, FIRST_RUN_START, answerOwnerName, firstRunBubbles, type FirstRunBubble } from "@open-bots/bot-kit/bots";
import type { AppCard } from "@open-bots/bot-kit/connectors";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../lib/bots", () => ({ renameBot: async () => ({ ok: true }), restartSessionsForEdit: async () => null, storeFirstRun: async () => ({ ok: true }) }));
vi.mock("../../lib/connectors", () => ({ useExecutor: () => ({ status: "loading" }), useConnectorCatalog: () => ({ status: "loading" }) }));
vi.mock("../../connection/control", () => ({ launcherControlClient: () => null }));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: "desktop" }) }));
vi.mock("../connectors/parts", () => ({ AppMark: (props: { readonly slug: string }) => createElement("span", { "data-mark": props.slug }) }));
vi.mock("../connectors/ConnectAppsPage", () => ({ ConnectAppsDialog: () => null }));

const { FirstRunRow } = await import("./FirstRun");
type Context = NonNullable<Parameters<typeof FirstRunRow>[0]["context"]>;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function render(bubble: FirstRunBubble, context: Partial<Context> = {}) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const full: Context = { answer: async () => null, appsElsewhere: false, connected: new Set(), openApps: () => undefined, autoFocus: false, bot: { slug: "openbot", name: "OpenBot" }, ...context };
  act(() => root!.render(createElement(FirstRunRow, { bubble, context: full })));
  return host;
}
const bubble = (firstRun: Parameters<typeof firstRunBubbles>[0], id: FirstRunBubble["id"]) => firstRunBubbles(firstRun).find((entry) => entry.id === id)!;

describe("first-run bubbles", () => {
  it("say the script's words", () => {
    expect(render(bubble(FIRST_RUN_START, "hello")).textContent).toBe(FIRST_RUN_COPY.hello);
  });

  it("save a name on Enter, then show it", async () => {
    const answers: Array<[string, string]> = [];
    const view = render(bubble(FIRST_RUN_START, "ask-name"), { answer: async (id, text) => (answers.push([id, text]), null) });
    const field = view.querySelector<HTMLInputElement>("[data-testid=first-run-field]")!;
    expect(field.getAttribute("aria-label")).toBe("Your name");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "Ada");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(answers).toEqual([["ask-name", "Ada"]]);
    const named = answerOwnerName(FIRST_RUN_START, "Ada");
    if (!named.ok) throw new Error(named.error);
    act(() => root!.unmount());
    const answered = render(bubble(named.firstRun, "ask-name"));
    expect(answered.querySelector("[data-testid=first-run-answer]")?.textContent).toBe("Ada");
    expect(answered.querySelector("[data-testid=first-run-field]")).toBeNull();
    // The Bot's name is offered as OpenBot: one tap keeps it, or a field takes something else.
    act(() => root!.unmount());
    const kept: Array<[string, string]> = [];
    const askBot = render(bubble(named.firstRun, "ask-bot-name"), { answer: async (id, text) => (kept.push([id, text]), null) });
    expect(askBot.querySelector("[data-testid=first-run-suggestion]")?.textContent).toContain("OpenBot");
    expect(askBot.querySelector<HTMLInputElement>("[data-testid=first-run-field]")?.value).toBe("");
    await act(async () => askBot.querySelector<HTMLButtonElement>("[data-testid=first-run-suggestion]")!.click());
    expect(kept).toEqual([["ask-bot-name", "OpenBot"]]);
  });

  it("keep the offered name on Enter in an empty field", async () => {
    const named = answerOwnerName(FIRST_RUN_START, "Ada");
    if (!named.ok) throw new Error(named.error);
    const kept: Array<[string, string]> = [];
    const view = render(bubble(named.firstRun, "ask-bot-name"), { answer: async (id, text) => (kept.push([id, text]), null) });
    await act(async () => {
      view.querySelector("[data-testid=first-run-field]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(kept).toEqual([["ask-bot-name", "OpenBot"]]);
  });

  it("show an error the save returns", async () => {
    const view = render(bubble(FIRST_RUN_START, "ask-name"), { answer: async () => "Type a name first." });
    await act(async () => {
      view.querySelector("[data-testid=first-run-field]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(view.querySelector("[role=alert]")?.textContent).toBe("Type a name first.");
  });

  it("offer Gmail and Google Calendar: Connect opens the apps dialog, a connected one says so", () => {
    const named = answerOwnerName(FIRST_RUN_START, "Ada");
    if (!named.ok) throw new Error(named.error);
    let opened = 0;
    const view = render(bubble(named.firstRun, "apps"), { openApps: () => void (opened += 1), connected: new Set(["google-calendar"]) });
    const cards = [...view.querySelectorAll<HTMLElement>("[data-testid=first-run-app]")];
    expect(cards.map((card) => card.dataset.app)).toEqual(["gmail", "google-calendar"]);
    expect(cards[0]!.textContent).toContain("Gmail");
    act(() => cards[0]!.querySelector<HTMLButtonElement>("[data-testid=first-run-connect]")!.click());
    expect(opened).toBe(1);
    expect(cards[1]!.dataset.state).toBe("connected");
    expect(cards[1]!.querySelector("[data-testid=first-run-app-manage]")?.textContent).toBe("Manage");
    expect(cards[0]!.textContent).toContain("Let OpenBot use Gmail");
  });

  it("on a computer that can't run apps: one quiet line, no button and no command", () => {
    const named = answerOwnerName(FIRST_RUN_START, "Ada");
    if (!named.ok) throw new Error(named.error);
    const view = render(bubble(named.firstRun, "apps"), { appsElsewhere: true });
    expect(view.querySelectorAll("[data-testid=first-run-connect]")).toHaveLength(0);
    const lines = [...view.querySelectorAll("[data-testid=first-run-apps-elsewhere]")].map((line) => line.textContent);
    expect(lines).toEqual([FIRST_RUN_COPY.appsElsewhere, FIRST_RUN_COPY.appsElsewhere]);
    expect(view.textContent).not.toMatch(/openbots |npm |\$ /);
  });

  it("offers only what can be connected here: no Gmail on this install, Notion instead, in words that don't promise email", () => {
    const named = answerOwnerName(FIRST_RUN_START, "Ada");
    if (!named.ok) throw new Error(named.error);
    const notion = { key: "preset:notion", name: "Notion", description: "Pages and databases", tile: "notion", icons: [], state: "connect", app: null } as unknown as AppCard;
    const offer = { apps: ["notion"], connect: FIRST_RUN_COPY.connectOther, cards: new Map([["notion", notion]]) };
    const apps = render(bubble(named.firstRun, "apps"), { offer });
    expect([...apps.querySelectorAll<HTMLElement>("[data-testid=first-run-app]")].map((card) => card.dataset.app)).toEqual(["notion"]);
    expect(apps.textContent).toContain("use Notion");
    expect(apps.textContent).not.toMatch(/email/i);
    act(() => root?.unmount());
    root = null;
    host?.remove();
    const connect = render(bubble(named.firstRun, "connect"), { offer });
    expect(connect.textContent).toBe(FIRST_RUN_COPY.connectOther);
    act(() => root?.unmount());
    root = null;
    host?.remove();
    // Still reading the list: neither bubble shows yet.
    expect(render(bubble(named.firstRun, "connect"), { offer: null }).textContent).toBe("");
  });
});
