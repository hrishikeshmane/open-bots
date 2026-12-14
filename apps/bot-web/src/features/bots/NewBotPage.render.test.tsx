// @vitest-environment jsdom
/**
 * New Bot's form keeps what you typed across a reload, the way the composer keeps a half-written
 * message (qa-2 a-09): in this tab's sessionStorage, one per form, forgotten once the Bot is made.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const state = { created: 0 };

vi.mock("./providers", () => ({
  sameModel: () => true,
  useBotProviderChoices: () => ({
    choices: [{ instanceId: "claude-bots", label: "Bots (Claude)", driver: "claudeAgent", ready: true, note: null, models: [{ slug: "claude-sonnet-5-5", name: "Sonnet 5.5", isDefault: true }] }],
    comingLater: [],
    defaultModel: { instanceId: "claude-bots", model: "claude-sonnet-5-5" },
    defaultNote: null,
    botsReady: true,
    driverOf: () => "claudeAgent",
    unavailableNote: () => null,
    withStartingEffort: (model: unknown) => model,
    proven: null,
    loaded: true,
  }),
}));
vi.mock("../../lib/bots", () => ({
  useBotDirectory: () => ({ status: "ready", environmentId: "env", root: "/bots", records: [], taken: [] }),
  createBot: async () => {
    state.created += 1;
    return { ok: true, value: { slug: "draft-name" } };
  },
}));
vi.mock("../../lib/prefs", () => ({ usePrefs: () => ({ newBotIntro: true }) }));
const CONTROL = { permissions: { get: async () => ({ ok: false, error: "not here" }) } };
vi.mock("../../connection/control", () => ({ launcherControlClient: () => CONTROL, useIsPhoneCredential: () => false }));
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    Link: (props: { readonly children?: unknown; readonly to?: string }) => createElement("a", { href: props.to }, props.children as never),
    useNavigate: () => () => undefined,
  };
});

const { NewBotForm } = await import("./NewBotPage");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  sessionStorage.clear();
  state.created = 0;
});
async function open() {
  await act(async () => root?.unmount());
  host?.remove();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(NewBotForm, { template: undefined })));
  return host;
}
const field = (testId: string) => host!.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-testid="${testId}"]`)!;
function type(testId: string, value: string) {
  const element = field(testId);
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set!;
  act(() => {
    setter.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("New Bot › Blank keeps what you typed (qa-2 a-09)", () => {
  it("brings back the name and what it does after a reload, and forgets them once the Bot is made", async () => {
    await open();
    expect(field("bot-name").value).toBe("");
    type("bot-name", "Draft Name");
    type("bot-description", "Some draft text");
    // A reload: the form mounts again in the same tab.
    await open();
    expect(field("bot-name").value).toBe("Draft Name");
    expect(field("bot-description").value).toBe("Some draft text");
    await act(async () => host!.querySelector<HTMLFormElement>("[data-testid=new-bot-form]")!.requestSubmit());
    expect(state.created).toBe(1);
    await open();
    expect(field("bot-name").value).toBe("");
  });

  it("keeps nothing for a form nobody touched", async () => {
    await open();
    await open();
    expect(sessionStorage.length).toBe(0);
  });
});
