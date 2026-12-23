// @vitest-environment jsdom
/**
 * New Bot's form keeps what you typed across a reload, the way the composer keeps a half-written
 * message: in this tab's sessionStorage, one per form, forgotten once the Bot is made.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const state = { created: 0, lists: null as null | string, refuse: null as null | { error: string; code?: string } };
const at = (iso: string) => ({ createdAt: iso, updatedAt: iso, latestRunCompletedAt: iso, latestRunStartedAt: iso, latestUserMessageAt: iso });
const RECORDS: Array<{ slug: string; project: object; spec: { name: string; avatar: { color: string } } | null; state: object | null; homeThread: object }> = [
  { slug: "chief", project: {}, spec: null, state: { primary: true, placement: { section: "", pinned: false, hidden: false } }, homeThread: at("2026-01-01T00:00:00Z") },
  { slug: "notes", project: {}, spec: null, state: null, homeThread: at("2026-03-01T00:00:00Z") },
  { slug: "old-helper", project: {}, spec: null, state: null, homeThread: at("2026-02-01T00:00:00Z") },
];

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
  useBotDirectory: () => ({ status: "ready", environmentId: "env", root: "/bots", records: RECORDS, taken: [] }),
  primarySlugOf: (records: ReadonlyArray<{ slug: string; state: { primary?: boolean } | null }>) => records.find((record) => record.state?.primary === true)?.slug ?? null,
  createBot: async () => {
    if (state.refuse !== null) return { ok: false, ...state.refuse };
    state.created += 1;
    // As the launcher's list has it, before the page is left.
    if (state.lists !== null) RECORDS.push({ slug: state.lists, project: {}, spec: { name: "Draft Name", avatar: { color: "blue" } }, state: null, homeThread: at("2026-04-01T00:00:00Z") });
    return { ok: true, value: { slug: "draft-name", homeThreadId: "draft-home" } };
  },
}));
vi.mock("../../lib/prefs", () => ({ usePrefs: () => ({ newBotIntro: true }) }));
const CONTROL = { permissions: { get: async () => ({ ok: false, error: "not here" }) } };
vi.mock("../../connection/control", () => ({ launcherControlClient: () => CONTROL, useIsPhoneCredential: () => false }));
/** Where the page went. */
const went: Array<unknown> = [];
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    Link: (props: { readonly children?: unknown; readonly to?: string; readonly "data-testid"?: string; readonly className?: string }) => createElement("a", { href: props.to, "data-testid": props["data-testid"], className: props.className }, props.children as never),
    useNavigate: () => (to: unknown) => void went.push(to),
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
  state.lists = null;
  RECORDS.splice(3);
  state.refuse = null;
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

describe("New Bot › Blank keeps what you typed", () => {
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

  it("hands the new Bot's chat the typing once it is made (the closing form took the focus with it)", async () => {
    const { draftKey, takeComposerFocus } = await import("../chat/composerDraft");
    // The test above made a Bot too: its request is used up first.
    takeComposerFocus(draftKey("env", "draft-home"));
    await open();
    type("bot-name", "Draft Name");
    expect(takeComposerFocus(draftKey("env", "draft-home"))).toBe(false);
    await act(async () => host!.querySelector<HTMLFormElement>("[data-testid=new-bot-form]")!.requestSubmit());
    expect(takeComposerFocus(draftKey("env", "draft-home"))).toBe(true);
    // In the form's place: Back is not an empty form.
    expect(went.at(-1)).toMatchObject({ to: "/bots/draft-name", replace: true });
  });

  it("keeps nothing for a form nobody touched", async () => {
    await open();
    await open();
    expect(sessionStorage.length).toBe(0);
  });
});

describe("New Bot › Blank while the Bot is being made", () => {
  it("never says you already have the Bot it is making (the line pushed the form down as you pressed Create)", async () => {
    state.lists = "draft-name";
    await open();
    type("bot-name", "Draft Name");
    await act(async () => host!.querySelector<HTMLFormElement>("[data-testid=new-bot-form]")!.requestSubmit());
    expect(state.created).toBe(1);
    expect(RECORDS).toHaveLength(4);
    expect(host!.querySelector("[data-testid=bot-name-twin]")).toBeNull();
  });

  it("still says it for another Bot with the name", async () => {
    RECORDS.push({ slug: "other", project: {}, spec: { name: "Draft Name", avatar: { color: "blue" } }, state: null, homeThread: at("2026-04-01T00:00:00Z") });
    await open();
    type("bot-name", "Draft Name");
    expect(host!.querySelector("[data-testid=bot-name-twin]")?.textContent).toContain("You already have a Bot called “Draft Name”");
  });
});

describe("New Bot › Blank refused for room", () => {
  it("gives the words the link to the Bot used least recently, by the refusal's code; nothing for another refusal", async () => {
    for (const [refusal, link] of [
      [{ error: "You have as many Bots as OpenBots can keep safely apart on this computer.", code: "bots_limit" }, "/bots/old-helper"],
      [{ error: "OpenBots can't keep another Bot safely apart on this computer.", code: "sandbox_limit" }, "/bots/old-helper"],
      // The same sentence with no code (or another code) is no refusal for room: no link.
      [{ error: "You have as many Bots as OpenBots can keep safely apart on this computer." }, null],
      [{ error: "“Draft Name” was just made in another window or tab: it's in your sidebar.", code: "bot_exists" }, null],
    ] as const) {
      state.refuse = refusal;
      await open();
      type("bot-name", "Draft Name");
      await act(async () => host!.querySelector<HTMLFormElement>("[data-testid=new-bot-form]")!.requestSubmit());
      expect(host!.querySelector("[data-testid=action-error]")?.textContent).toBe(refusal.error);
      const refused = host!.querySelector("[data-testid=create-refused-delete]");
      expect(refused?.getAttribute("href") ?? null).toBe(link);
      if (refused) {
        // Under the refusal it stays a link (Create is this form's one primary), underlined so it reads as pressable.
        expect(refused.getAttribute("data-slot")).toBeNull();
        expect(refused.classList.contains("underline")).toBe(true);
      }
      sessionStorage.clear();
    }
  });
});
