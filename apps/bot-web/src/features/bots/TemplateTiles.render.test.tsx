// @vitest-environment jsdom
/**
 * New Bot's tiles when the Bots aren't signed in (v0.5 QA bug 9): they look unavailable (faded, no
 * hover) and one line says what to do, with Sign in to the setup's step; signed in, they look and
 * work as before.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const at = (iso: string) => ({ createdAt: iso, updatedAt: iso, latestRunCompletedAt: iso, latestRunStartedAt: iso, latestUserMessageAt: iso });
/** Three Bots the server knows: the primary one, one used in March, one last used in February (the one to offer). */
const ROOM_RECORDS = [
  { slug: "chief", project: {}, spec: null, state: { primary: true, placement: { section: "", pinned: false, hidden: false } }, homeThread: at("2026-01-01T00:00:00Z") },
  { slug: "notes", project: {}, spec: null, state: null, homeThread: at("2026-03-01T00:00:00Z") },
  { slug: "old-helper", project: {}, spec: null, state: null, homeThread: at("2026-02-01T00:00:00Z") },
];
const state = { defaultModel: null as { instanceId: string; model: string } | null, path: "/bots/new", control: false, plans: [] as unknown[], records: [] as Array<{ slug: string; spec: { name: string; avatar: { color: string } } | null }>, refuse: null as null | { error: string; code?: string }, made: null as null | { slug: string; homeThreadId: string } };
const MODELS = [
  { slug: "claude-sonnet-5-5", name: "Sonnet 5.5", isDefault: true },
  { slug: "claude-haiku-5-5", name: "Haiku 5.5", isDefault: false },
];

vi.mock("./providers", () => ({
  useBotProviderChoices: () => ({
    choices: [{ instanceId: "claude-bots", label: "Bots (Claude)", driver: "claudeAgent", ready: state.defaultModel !== null, note: state.defaultModel === null ? "Not logged in yet." : null, models: state.defaultModel === null ? [] : MODELS }],
    comingLater: [],
    defaultModel: state.defaultModel,
    defaultNote: null,
    botsReady: state.defaultModel !== null,
    bots: { configured: true, enabled: true, authenticated: state.defaultModel !== null, authStatus: state.defaultModel === null ? "unauthenticated" : "authenticated" },
    driverOf: () => "claudeAgent",
    unavailableNote: () => null,
    withStartingEffort: (model: unknown) => model,
    proven: null,
    loaded: true,
  }),
}));
vi.mock("../../lib/bots", () => ({
  useBotDirectory: () => ({ status: "ready", environmentId: "env", root: "/bots", records: state.records, taken: state.records.map((record) => record.slug) }),
  createBot: async (input: { readonly plan: unknown }) => {
    state.plans.push(input.plan);
    return state.made !== null ? { ok: true, value: state.made } : { ok: false, error: "no", ...state.refuse };
  },
  primarySlugOf: (list: ReadonlyArray<{ slug: string; state: { primary?: boolean } | null }>) => list.find((record) => record.state?.primary === true)?.slug ?? null,
  deleteBot: async () => ({ ok: true }),
  knownBotRoots: () => [],
  lastBotRecord: () => null,
  refreshBotDirectory: async () => undefined,
}));
vi.mock("../../lib/prefs", () => ({ usePrefs: () => ({ newBotIntro: true }) }));
vi.mock("../../connection/control", () => ({ launcherControlClient: () => (state.control ? {} : null), useIsPhoneCredential: () => false }));
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    Link: (props: { readonly children?: unknown; readonly to?: string; readonly "data-testid"?: string }) => createElement("a", { href: props.to, "data-testid": props["data-testid"] }, props.children as never),
    useNavigate: () => () => undefined,
    useRouterState: (options: { readonly select: (state: { location: { pathname: string } }) => unknown }) => options.select({ location: { pathname: state.path } }),
  };
});

const { TemplateTiles } = await import("./TemplateTiles");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});
async function render(props: Parameters<typeof TemplateTiles>[0] = {}) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(TemplateTiles, props)));
  return host;
}

describe("New Bot's tiles", () => {
  it("look unavailable and say what to do in one line while the Bots aren't signed in", async () => {
    state.defaultModel = null;
    state.path = "/bots/new";
    const view = await render();
    expect(view.querySelector("[data-testid=template-tiles]")?.getAttribute("data-unavailable")).toBe("true");
    const tile = view.querySelector<HTMLButtonElement>("[data-testid^=template-create-]")!;
    expect(tile.disabled).toBe(true);
    expect(tile.className).toContain("opacity-50");
    const line = view.querySelector("[data-testid=no-provider]");
    expect(line?.textContent).toBe("Claude Code isn't signed in on your computer yet, so a tap can't make a Bot. Sign in");
    // Quiet, not amber (v0.5 review nit).
    expect(line?.className).toContain("text-muted-foreground");
    expect(view.querySelector("[data-testid=no-provider-sign-in]")?.getAttribute("href")).toBe("/welcome");
  });

  it("signed in, look and work as before", async () => {
    state.defaultModel = { instanceId: "claude-bots", model: "claude-haiku-4-5" };
    state.path = "/bots/new";
    const view = await render();
    expect(view.querySelector("[data-testid=template-tiles]")?.hasAttribute("data-unavailable")).toBe(false);
    const tile = view.querySelector<HTMLButtonElement>("[data-testid^=template-create-]")!;
    expect(tile.disabled).toBe(false);
    expect(tile.className).not.toContain("opacity-50");
    expect(view.querySelector("[data-testid=no-provider]")).toBeNull();
    // One row per template, each saying what it does; the footer line said once, not per row, with no approval pitch.
    const rows = view.querySelectorAll("[data-testid^=template-create-]");
    expect(rows.length).toBe(14);
    expect(view.querySelectorAll("[data-testid=template-does]").length).toBe(rows.length);
    expect([...view.querySelectorAll("[data-testid=template-promise]")].map((node) => node.textContent)).toEqual(["Routines start paused. Add apps whenever you like."]);
  });

  it("autofocus the first row once: a search that narrows the rows keeps the focus in the search field", async () => {
    state.defaultModel = { instanceId: "claude-bots", model: "claude-sonnet-5-5" };
    const { BOT_TEMPLATES } = await import("@open-bots/bot-kit/bots");
    const view = await render({ autoFocus: true, keys: true, templates: BOT_TEMPLATES });
    expect(document.activeElement?.getAttribute("data-testid")).toBe("template-create-chief-of-staff");
    // The person moves to the search above the rows and types: the rows narrow under it.
    const search = document.createElement("input");
    view.prepend(search);
    act(() => search.focus());
    await act(async () => root!.render(createElement(TemplateTiles, { autoFocus: true, keys: true, templates: BOT_TEMPLATES.slice(0, 1) })));
    await act(async () => root!.render(createElement(TemplateTiles, { autoFocus: true, keys: true, templates: BOT_TEMPLATES.slice(0, 3) })));
    expect(document.activeElement).toBe(search);
  });

  it("autofocus comes back to the first row when the rows change while nothing holds the focus (the modal took it as it opened)", async () => {
    state.defaultModel = { instanceId: "claude-bots", model: "claude-sonnet-5-5" };
    const { BOT_TEMPLATES } = await import("@open-bots/bot-kit/bots");
    await render({ autoFocus: true, keys: true, templates: BOT_TEMPLATES.slice(1) });
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    expect(document.activeElement).toBe(document.body);
    await act(async () => root!.render(createElement(TemplateTiles, { autoFocus: true, keys: true, templates: BOT_TEMPLATES })));
    expect(document.activeElement?.getAttribute("data-testid")).toBe("template-create-chief-of-staff");
  });

  it("autofocus waits for the first row to be usable: the rows land disabled while the providers load, then take the focus (opened cold)", async () => {
    state.defaultModel = null;
    const { BOT_TEMPLATES } = await import("@open-bots/bot-kit/bots");
    await render({ autoFocus: true, keys: true, templates: BOT_TEMPLATES });
    expect(document.querySelector<HTMLButtonElement>("[data-testid=template-create-chief-of-staff]")?.disabled).toBe(true);
    expect(document.activeElement).toBe(document.body);
    state.defaultModel = { instanceId: "claude-bots", model: "claude-sonnet-5-5" };
    await act(async () => root!.render(createElement(TemplateTiles, { autoFocus: true, keys: true, templates: BOT_TEMPLATES })));
    expect(document.activeElement?.getAttribute("data-testid")).toBe("template-create-chief-of-staff");
  });

  it("autofocus in New Bot's route modal opened over a chat: the first row has the focus, not the modal's frame or the composer behind it, and a digit moves to its row", async () => {
    state.defaultModel = { instanceId: "claude-bots", model: "claude-sonnet-5-5" };
    const { BOT_TEMPLATES } = await import("@open-bots/bot-kit/bots");
    const { AppRouteModal } = await import("@open-bots/bot-ui/components/AppRouteModal");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const page = (open: boolean) =>
      createElement(
        "div",
        null,
        createElement("textarea", { "data-testid": "composer" }),
        open
          ? createElement(AppRouteModal, {
              label: "New Bot",
              onClose: () => undefined,
              children: createElement("div", { "data-testid": "template-gallery" }, createElement(TemplateTiles, { autoFocus: true, keys: true, templates: BOT_TEMPLATES })),
            })
          : null,
      );
    await act(async () => root!.render(page(false)));
    act(() => document.querySelector<HTMLTextAreaElement>("[data-testid=composer]")!.focus());
    await act(async () => root!.render(page(true)));
    // Base UI moves the focus a frame after it opens.
    for (let i = 0; i < 4; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(document.activeElement?.getAttribute("data-testid")).toBe("template-create-chief-of-staff");
    act(() => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "4", bubbles: true, cancelable: true }));
    });
    expect(document.activeElement?.getAttribute("data-testid")).toBe(`template-create-${BOT_TEMPLATES[3]!.id}`);
  });

  it("open in New Bot's search, the rows one Tab stop away with arrows among them, what comes after them one more Tab", async () => {
    state.defaultModel = { instanceId: "claude-bots", model: "claude-sonnet-5-5" };
    const { BOT_TEMPLATES } = await import("@open-bots/bot-kit/bots");
    const { createRef } = await import("react");
    const entry = createRef<HTMLInputElement>();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () =>
      root!.render(
        createElement(
          "div",
          { "data-testid": "template-gallery" },
          createElement("input", { "data-testid": "template-search", ref: entry }),
          createElement(TemplateTiles, { autoFocus: true, entry, keys: true, templates: BOT_TEMPLATES }),
          createElement("a", { "data-testid": "template-describe", href: "/bots/new/describe" }, "Describe the Bot you want"),
        ),
      ),
    );
    expect(document.activeElement?.getAttribute("data-testid")).toBe("template-search");
    // One Tab stop for the 14 rows: Describe is the second Tab from the search, not the fifteenth.
    const stops = [...host.querySelectorAll<HTMLElement>("[data-testid^=template-create-]")].filter((row) => row.tabIndex === 0);
    expect(stops.map((row) => row.dataset.testid)).toEqual(["template-create-chief-of-staff"]);
    const key = (key: string) =>
      act(() => {
        document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      });
    key("ArrowDown");
    expect(document.activeElement?.getAttribute("data-testid")).toBe("template-create-chief-of-staff");
    key("ArrowDown");
    key("ArrowDown");
    expect(document.activeElement?.getAttribute("data-testid")).toBe(`template-create-${BOT_TEMPLATES[2]!.id}`);
    // The row last focused is the one Tab comes back to.
    expect([...host.querySelectorAll<HTMLElement>("[data-testid^=template-create-]")].filter((row) => row.tabIndex === 0).map((row) => row.dataset.testid)).toEqual([`template-create-${BOT_TEMPLATES[2]!.id}`]);
    key("End");
    expect(document.activeElement?.getAttribute("data-testid")).toBe(`template-create-${BOT_TEMPLATES.at(-1)!.id}`);
    key("Home");
    key("ArrowUp");
    expect(document.activeElement?.getAttribute("data-testid")).toBe("template-search");
  });

  it("say in a row's tooltip when it runs, its apps and the key that moves to it, never a bare number", async () => {
    state.defaultModel = { instanceId: "claude-bots", model: "claude-sonnet-5-5" };
    const keyed = (await render({ keys: true })).querySelector<HTMLButtonElement>("[data-testid=template-create-chief-of-staff]")!;
    expect(keyed.title).toBe("Weekdays at 7:30 AM · 2 more · Gmail, Google Calendar, Slack · Press 1");
    await act(async () => root?.unmount());
    host?.remove();
    const plain = (await render()).querySelector<HTMLButtonElement>("[data-testid=template-create-chief-of-staff]")!;
    expect(plain.title).toBe("Weekdays at 7:30 AM · 2 more · Gmail, Google Calendar, Slack");
  });

  it("open a row's preview, where Customize opens that template's form; a row is one control, nothing beside it (FLOW-WALK A23)", async () => {
    state.defaultModel = { instanceId: "claude-bots", model: "claude-sonnet-5-5" };
    state.path = "/bots/new";
    const view = await render();
    const row = view.querySelector<HTMLElement>("[data-testid=template-inbox-triage]")!;
    expect([...row.querySelectorAll("button, a")].map((node) => node.getAttribute("data-testid"))).toEqual(["template-create-inbox-triage"]);
    expect(document.querySelector("[data-testid=template-preview]")).toBeNull();
    await act(async () => row.querySelector<HTMLButtonElement>("button")!.click());
    expect(document.querySelector("[data-testid=template-preview]")?.textContent).toContain("Inbox Triage");
    expect(document.querySelector("[data-testid=template-preview-customize]")?.getAttribute("href")).toBe("/bots/new/inbox-triage");
  });

  it("show the model a tap runs on before Create, preview what a tap makes, and create on the one picked there (QA alpha.13 P2)", async () => {
    state.defaultModel = { instanceId: "claude-bots", model: "claude-sonnet-5-5" };
    state.path = "/bots/new";
    state.control = true;
    state.plans = [];
    const view = await render();
    const chip = view.querySelector<HTMLButtonElement>("[data-testid=template-model-chip]");
    expect(view.querySelector("[data-testid=template-model]")?.textContent).toBe("Runs on Sonnet 5.5");
    // Above the rows: read before a tap.
    expect(chip!.compareDocumentPosition(view.querySelector("[data-testid^=template-create-]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => chip!.click());
    const options = [...document.querySelectorAll<HTMLElement>("[data-testid=template-model-option]")];
    expect(options.map((option) => option.textContent)).toEqual(["Sonnet 5.5", "Haiku 5.5"]);
    await act(async () => options[1]!.click());
    expect(view.querySelector("[data-testid=template-model-chip]")?.getAttribute("data-model")).toBe("claude-haiku-5-5");
    // A tap previews first (v0.7 §0): nothing is made until Create in the preview.
    await act(async () => view.querySelector<HTMLButtonElement>("[data-testid=template-create-chief-of-staff]")!.click());
    expect(state.plans.length).toBe(0);
    const preview = document.querySelector<HTMLElement>("[data-testid=template-preview]");
    expect(preview?.textContent).toContain("3 routines, paused until you turn them on");
    expect(preview?.textContent).toContain("on Haiku 5.5");
    await act(async () => document.querySelector<HTMLButtonElement>("[data-testid=template-preview-create]")!.click());
    expect(state.plans.length).toBe(1);
    expect(JSON.stringify(state.plans[0])).toContain("claude-haiku-5-5");
    expect(JSON.stringify(state.plans[0])).not.toContain("claude-sonnet-5-5");
    state.control = false;
  });

  it("say in the preview what a repeat template is called (Chief of Staff 3 here), and make it so (QA Q-15)", async () => {
    state.defaultModel = { instanceId: "claude-bots", model: "claude-sonnet-5-5" };
    state.path = "/bots/new";
    state.control = true;
    state.plans = [];
    // One read, one whose bot.json isn't read yet but this browser named before.
    state.records = [
      { slug: "chief-of-staff", spec: { name: "Chief of Staff", avatar: { color: "blue" } } },
      { slug: "chief-of-staff-2", spec: null },
    ];
    window.localStorage.setItem("openbots:roster-names", JSON.stringify({ "chief-of-staff-2": "Chief of Staff 2" }));
    const view = await render();
    await act(async () => view.querySelector<HTMLButtonElement>("[data-testid=template-create-chief-of-staff]")!.click());
    expect(document.querySelector("[data-testid=template-preview-name]")?.textContent).toBe("Chief of Staff 3 with its own chat and memory, on Sonnet 5.5.");
    expect(document.querySelector("[data-testid=template-preview-twin]")?.textContent).toBe("You already have a Bot called “Chief of Staff”.");
    const create = document.querySelector<HTMLButtonElement>("[data-testid=template-preview-create]")!;
    expect(create.textContent).toBe("Create Chief of Staff 3");
    await act(async () => create.click());
    expect(state.plans.length).toBe(1);
    expect(JSON.stringify(state.plans[0])).toContain('"name":"Chief of Staff 3"');
    // No twin: the template's own name and no line about it.
    await act(async () => root?.unmount());
    host?.remove();
    state.records = [];
    const fresh = await render();
    await act(async () => fresh.querySelector<HTMLButtonElement>("[data-testid=template-create-chief-of-staff]")!.click());
    expect(document.querySelector("[data-testid=template-preview-create]")?.textContent).toBe("Create Chief of Staff");
    expect(document.querySelector("[data-testid=template-preview-twin]")).toBeNull();
    state.control = false;
    window.localStorage.clear();
  });

  it("say in the preview to connect it for one app and them for more, the apps named as a sentence names them", async () => {
    state.defaultModel = { instanceId: "claude-bots", model: "claude-sonnet-5-5" };
    state.path = "/bots/new";
    state.records = [];
    const apps = async (id: string) => {
      const view = await render();
      await act(async () => view.querySelector<HTMLButtonElement>(`[data-testid=template-create-${id}]`)!.click());
      const line = document.querySelector("[data-testid=template-preview-apps]")?.textContent;
      await act(async () => root?.unmount());
      host?.remove();
      document.body.innerHTML = "";
      return line;
    };
    expect(await apps("inbox-triage")).toBe("Works best with Gmail. Connect it when you're ready.");
    expect(await apps("expense-manager")).toBe("Works best with Gmail and Google Drive. Connect them when you're ready.");
    expect(await apps("chief-of-staff")).toBe("Works best with Gmail, Google Calendar and Slack. Connect them when you're ready.");
  });

  it("show exactly the rows asked for (the catalog's search)", async () => {
    state.defaultModel = { instanceId: "claude-bots", model: "claude-haiku-4-5" };
    state.path = "/";
    const ids = (view: HTMLElement) => [...view.querySelectorAll("[data-testid^=template-create-]")].map((node) => node.getAttribute("data-testid"));
    const { searchTemplates } = await import("@open-bots/bot-kit/bots");
    const view = await render({ templates: searchTemplates("trip") });
    expect(ids(view)).toEqual(["template-create-travel-planner"]);
    await act(async () => root?.unmount());
    host?.remove();
    const empty = await render({ templates: [] });
    expect(empty.querySelectorAll("[data-slot=settings-row]").length).toBe(0);
  });
});

describe("a template preview's Create refused for room", () => {
  it("gives the words the link to the Bot used least recently, by the refusal's code; nothing for another refusal", async () => {
    state.defaultModel = { instanceId: "claude-bots", model: "claude-sonnet-5-5" };
    state.path = "/bots/new";
    state.control = true;
    state.records = ROOM_RECORDS as never;
    try {
      for (const [refusal, link] of [
      [{ error: "You have as many Bots as OpenBots can keep safely apart on this computer.", code: "bots_limit" }, "/bots/old-helper"],
      [{ error: "OpenBots can't keep another Bot safely apart on this computer.", code: "sandbox_limit" }, "/bots/old-helper"],
      // The same words with no code, or another refusal: no link.
      [{ error: "You have as many Bots as OpenBots can keep safely apart on this computer." }, null],
      [{ error: "Can't make a Bot named “x”: something else holds it", code: "bot_exists" }, null],
    ] as const) {
        state.refuse = refusal;
        const view = await render();
        await act(async () => view.querySelector<HTMLButtonElement>("[data-testid=template-create-inbox-triage]")!.click());
        await act(async () => document.querySelector<HTMLButtonElement>("[data-testid=template-preview-create]")!.click());
        const preview = document.querySelector<HTMLElement>("[data-testid=template-preview]")!;
        expect(preview.querySelector("[data-testid=template-error]")?.textContent).toBe(refusal.error);
        expect(preview.querySelector("[data-testid=create-refused-delete]")?.getAttribute("href") ?? null).toBe(link);
        // Closed, the words stay under the rows: with the same link.
        await act(async () => [...preview.querySelectorAll("button")].find((button) => button.textContent === "Cancel")!.click());
        await vi.waitFor(() => expect(document.querySelector("[data-testid=template-preview]")).toBeNull());
        expect(view.querySelector("[data-testid=template-error]")?.textContent).toBe(refusal.error);
        expect(view.querySelector("[data-testid=create-refused-delete]")?.getAttribute("href") ?? null).toBe(link);
        await act(async () => root?.unmount());
        host?.remove();
        root = null;
      }
    } finally {
      state.control = false;
      state.records = [];
      state.refuse = null;
    }
  });
});

describe("a template preview's Create, made", () => {
  it("hands the new Bot's chat the typing: its composer takes the focus the closing form took with it", async () => {
    const { draftKey, takeComposerFocus } = await import("../chat/composerDraft");
    state.defaultModel = { instanceId: "claude-bots", model: "claude-sonnet-5-5" };
    state.path = "/bots/new";
    state.control = true;
    state.made = { slug: "inbox-triage", homeThreadId: "thread-1" };
    try {
      const view = await render();
      expect(takeComposerFocus(draftKey("env", "thread-1"))).toBe(false);
      await act(async () => view.querySelector<HTMLButtonElement>("[data-testid=template-create-inbox-triage]")!.click());
      await act(async () => document.querySelector<HTMLButtonElement>("[data-testid=template-preview-create]")!.click());
      await vi.waitFor(() => expect(takeComposerFocus(draftKey("env", "thread-1"))).toBe(true));
    } finally {
      state.control = false;
      state.made = null;
    }
  });
});
