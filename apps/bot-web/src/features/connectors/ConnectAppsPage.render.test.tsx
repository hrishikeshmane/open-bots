// @vitest-environment jsdom
/**
 * Connect apps and a Bot's Apps page while the launcher's answers change: the real store
 * (`lib/connectors`) over a launcher held by hand. The catalog's two lists come one after the other,
 * in either order, and apps get ready, stop and start again. What is drawn stays drawn, an open menu
 * stays open, and what a person typed or chose (a search, an address, a name, a key, a grant) stays,
 * in the form only.
 */
import type { AvailableAppEntry, CatalogApp, ExecutorStatus } from "@open-bots/bot-kit/control";
import { act, createElement, useSyncExternalStore, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

type Answer = { readonly ok: true; readonly value: unknown };
/** One of the launcher's routes: answers at once, or (`hold`) when the test says. */
function route(value: () => unknown) {
  let waiting: Array<(answer: Answer) => void> = [];
  const self = {
    held: false,
    ask: (): Promise<Answer> => (self.held ? new Promise((resolve) => waiting.push(resolve)) : Promise.resolve({ ok: true, value: value() })),
    answer: async () => {
      self.held = false;
      const now = waiting;
      waiting = [];
      await act(async () => {
        for (const resolve of now) resolve({ ok: true, value: value() });
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    },
  };
  return self;
}

const OFF: ExecutorStatus = { configured: false, mode: null, url: null, version: null, reachable: false, error: null, keyFile: null, dataDir: null, protection: null, sidecar: null, findings: [], problems: [], turnOn: { state: "idle", error: null, at: null } };
const STARTING: ExecutorStatus = { ...OFF, turnOn: { state: "starting", error: null, at: "", progress: 40 } };
const ON: ExecutorStatus = { ...OFF, configured: true, mode: "managed", reachable: true, turnOn: { state: "on", error: null, at: "" } };
const RESTARTING: ExecutorStatus = { ...ON, reachable: false, turnOn: { state: "starting", error: null, at: "" } };
const STOPPED: ExecutorStatus = { ...ON, reachable: false, turnOn: { state: "failed", error: "Apps didn't start.", at: "", reason: "start" } };

const entry = (id: string, name: string, category: string): AvailableAppEntry => ({ id, package: `@executor.sh/${id}`, name, description: `${name} things`, category, rank: 1, auth: [{ method: "oauth", kind: "oauth2", label: null }], icons: [], added: false });
const app = (slug: string, extra: Partial<CatalogApp> = {}): CatalogApp =>
  ({
    id: `app_${slug}`,
    slug,
    name: slug[0]!.toUpperCase() + slug.slice(1),
    state: "connected",
    status: "connected",
    icons: [],
    requirements: [{ name: slug, scope: "user", provider: `prv_${slug}`, providerName: slug, cardinality: "many", health: false, methods: [{ method: "apiKey", type: "secrets", label: "API key", fields: [] }] }],
    accounts: [{ requirement: slug, id: "acc_1", label: "pat@example.com", method: "apiKey", signIn: null, health: null }],
    tools: [],
    filtered: [],
    classes: { read: 0, write: 0, outbound: 0, destructive: 0, financial: 0 },
    copiedFrom: null,
    ...extra,
  }) as unknown as CatalogApp;
/** Four one-tap or feed apps, and enough added ones that both lists together are more than one list. */
const ENTRIES = [entry("gmail", "Gmail", "email")];
const ADDED = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot"].map((slug) => app(slug));

const world = { status: ON as ExecutorStatus, entries: ENTRIES, apps: ADDED as ReadonlyArray<CatalogApp>, device: false, server: "one", granted: [] as ReadonlyArray<{ readonly slug: string; readonly classes: ReadonlyArray<string> }>, mayAct: true };
const executor = route(() => world.status);
const available = route(() => ({ version: 1, configured: true, mode: "managed", entries: world.entries, custom: ["mcp"], at: "" }));
const catalog = route(() => ({ version: 1, configured: true, mode: "managed", apps: world.status.reachable ? world.apps : [], at: "" }));
/** A Bot's grant being written (`hold`: written at once, answered when the test says, as over a slow link). */
const granting = route(() => (world.granted.length === 0 ? { removed: true } : { snapshot: "s1", tools: { read: 7, ask: 0 } }));
const client = {
  applyGrants: async (_slug: string, allowlist: { readonly apps: typeof world.granted }) => {
    world.granted = allowlist.apps;
    return granting.ask();
  },
  removeConnectors: async () => {
    world.granted = [];
    return granting.ask();
  },
  executor: executor.ask,
  availableApps: available.ask,
  executorCatalog: catalog.ask,
  signInKeys: async () => ({ ok: true, value: { keys: [] } }),
  connectorsOverview: async () => ({ ok: true, value: { policy: { sandboxed: world.mayAct, nonReadAllowed: world.mayAct, warning: "Without the sandbox…", confirm: "yes" }, bots: [{ botId: "scout", paused: world.mayAct ? null : "sandbox" }] } }),
  connectors: async () => ({ ok: true, value: { allowlist: world.granted.length === 0 ? null : { version: 1, apps: world.granted } } }),
  signIn: async () => ({ ok: true, value: { kind: "fields", connection: "con_1", method: "apiKey", fields: [{ name: "token", label: "API key", secret: true, required: true, hint: null }], expiresAt: null } }),
  turnOnExecutor: async () => ({ ok: false, status: 0, error: "not in this test" }),
  // This launcher has no stream: the store reads with plain GETs.
  stream: async () => ({ ok: false, status: 404, error: "not found" }),
  read: async () => ({ ok: false, status: 404, error: "not found" }),
};
const controls = new Map<string, { environmentId: string; url: string; token: string; device: boolean }>();
const control = () => {
  const key = `${world.server} ${String(world.device)}`;
  if (!controls.has(key)) controls.set(key, { environmentId: world.server, url: "http://127.0.0.1:4779", token: "tok", device: world.device });
  return controls.get(key)!;
};
const switched = new Set<() => void>();
const watchServer = (listener: () => void) => {
  switched.add(listener);
  return () => switched.delete(listener);
};
vi.mock("../../connection/control", () => ({
  useLauncherControl: () => useSyncExternalStore(watchServer, control),
  readLauncherControl: () => control(),
  launcherControlClient: () => client,
  useIsPhoneCredential: () => world.device,
}));
vi.mock("../../connection/hooks", () => ({ useActiveEnvironment: () => null, useServerInfo: () => ({ providers: [{ instanceId: "claude", driver: "claudeAgent", skills: [] }] }) }));
const RECORD = { slug: "scout", spec: { name: "Scout" }, state: { providerInstanceId: "claude", trust: { origin: "created" } } };
const DIRECTORY = { status: "ready", environmentId: "one", records: [RECORD] };
vi.mock("../../lib/bots", () => ({ useBotDirectory: () => DIRECTORY, useBotRecord: () => ({ directory: DIRECTORY, record: RECORD }), botName: () => "Scout" }));
vi.mock("../../lib/permissions", () => ({ useBotPermissionLevel: () => "ask" }));
vi.mock("../../app/shell/PageHeader", () => ({ PageHeader: () => null, PageBody: (props: { readonly children: ReactNode }) => props.children }));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: (props: { readonly children?: ReactNode }) => createElement("a", {}, props.children),
  useNavigate: () => async () => undefined,
  useParams: () => ({ slug: "scout" }),
  useSearch: () => ({}),
}));
vi.stubGlobal("fetch", () => new Promise(() => undefined));

const { ConnectAppsPage } = await import("./ConnectAppsPage");
const { BotAppsPage } = await import("./BotAppsPage");
const { AddFromUrlView } = await import("./AddFromUrl");
const { ExecutorGate } = await import("./parts");
const { closeConnectApps, pushView } = await import("./dialogStore");
const { startAppConnect } = await import("./useConnectFlow");
const { refreshConnectors } = await import("../../lib/connectors");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
async function render(page: () => ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(page)));
  await settle();
}
/** The launcher's answer on apps changes, and the page hears of it. */
async function become(status: ExecutorStatus) {
  world.status = status;
  await act(async () => refreshConnectors("executor"));
  await act(async () => refreshConnectors("catalog"));
  await settle();
}
const $ = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const click = async (testId: string) => {
  await act(async () => $(testId)!.click());
  await settle();
};
const type = (element: HTMLElement, value: string) =>
  act(async () => {
    element.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
/** The app is on another computer now (its answers as `world` has them). */
async function changeComputer(name: string) {
  world.server = name;
  await act(async () => {
    for (const listener of switched) listener();
  });
  await settle();
}
const search = () => document.querySelector<HTMLInputElement>("[data-testid=connect-apps-page] input")!;
const valueOf = (testId: string) => ($(testId) as HTMLInputElement | null)?.value ?? null;

/** A server nobody read from yet, so each test starts with nothing known. */
let server = 0;
beforeEach(() => {
  server += 1;
  Object.assign(world, { status: ON, entries: ENTRIES, apps: ADDED, device: false, server: `server-${server}`, granted: [], mayAct: true });
  for (const each of [executor, available, catalog, granting]) each.held = false;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  closeConnectApps();
  document.body.innerHTML = "";
  localStorage.clear();
  sessionStorage.clear();
});

describe("Connect apps while its two lists load", () => {
  for (const [first, second, name] of [
    [available, catalog, "the apps to add first, then the apps added"],
    [catalog, available, "the apps added first, then the apps to add"],
  ] as const) {
    it(`draws the categories and the apps once, when both are known (${name})`, async () => {
      available.held = true;
      catalog.held = true;
      await render(ConnectAppsPage);
      expect($("connect-apps-page")).not.toBeNull();
      expect($("apps-chip-more")).toBeNull();
      await first.answer();
      // One list alone is not the catalog: no chips from it, and no Connect on an app that is connected.
      expect($("apps-chip-more")).toBeNull();
      expect($("app-card")).toBeNull();
      await second.answer();
      expect($("apps-chip-more")).not.toBeNull();
      expect($("app-card")).not.toBeNull();
    });
  }

  it("keeps the More menu open, and the chips, when the catalog is read again and is a short one", async () => {
    await render(ConnectAppsPage);
    const more = $("apps-chip-more")!;
    await click("apps-chip-more");
    expect($("apps-more-add-url")).not.toBeNull();
    world.apps = [];
    await act(async () => refreshConnectors("catalog"));
    await settle();
    expect($("apps-chip-more")).toBe(more);
    expect($("apps-more-add-url")).not.toBeNull();
  });

  it("has no chips over a short catalog", async () => {
    world.apps = [];
    await render(ConnectAppsPage);
    expect($("app-card")).not.toBeNull();
    expect($("apps-chip-more")).toBeNull();
  });
});

describe("what a person typed in Connect apps stays while apps get ready, stop and start again", () => {
  const THROUGH: ReadonlyArray<readonly [string, ExecutorStatus]> = [
    ["ready", ON],
    ["starting again", RESTARTING],
    ["ready again", ON],
    ["stopped", STOPPED],
    ["ready once more", ON],
    ["turned off", OFF],
  ];

  it("a search, with the focus in it", async () => {
    world.status = STARTING;
    await render(ConnectAppsPage);
    const field = search();
    await type(field, "alp");
    for (const [name, status] of THROUGH) {
      await become(status);
      expect(search(), name).toBe(field);
      expect(field.value, name).toBe("alp");
      expect(document.activeElement, name).toBe(field);
    }
  });

  it("Add your own API: the address, the name and the key, kept nowhere but in the form", async () => {
    world.status = STARTING;
    await render(ConnectAppsPage);
    await act(async () => pushView({ kind: "url", url: "" }));
    await type($("url-address")!, "https://wiki.example.com/openapi.json");
    await type($("url-name")!, "Team Wiki");
    await type($("url-key")!, "sk-typed-here");
    const key = $("url-key");
    for (const [name, status] of THROUGH) {
      await become(status);
      expect([valueOf("url-address"), valueOf("url-name"), valueOf("url-key")], name).toEqual(["https://wiki.example.com/openapi.json", "Team Wiki", "sk-typed-here"]);
      expect($("url-key"), name).toBe(key);
    }
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toContain("sk-typed-here");
  });

  it("a sign-in key: the Client ID and secret", async () => {
    world.status = STARTING;
    await render(ConnectAppsPage);
    await act(async () => pushView({ kind: "sign-in-key", appId: null, family: "google" }));
    await type($("sign-in-key-client-id")!, "an-id");
    await type($("sign-in-key-client-secret")!, "a-secret");
    for (const [name, status] of THROUGH) {
      await become(status);
      expect([valueOf("sign-in-key-client-id"), valueOf("sign-in-key-client-secret")], name).toEqual(["an-id", "a-secret"]);
    }
  });

  it("an app's key, while its form is open", async () => {
    await render(ConnectAppsPage);
    await act(async () => startAppConnect(ADDED[0]!, "alpha", { method: "apiKey" }));
    await act(async () => pushView({ kind: "key", appId: "app_alpha" }));
    const field = $("key-field")!;
    await type(field, "sk-typed-here");
    for (const [name, status] of THROUGH) {
      await become(status);
      expect($("key-field"), name).toBe(field);
      expect(valueOf("key-field"), name).toBe("sk-typed-here");
    }
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toContain("sk-typed-here");
  });

  it("the apps drawn stay while apps are stopped or starting again", async () => {
    await render(ConnectAppsPage);
    const cards = () => [...document.querySelectorAll<HTMLElement>("[data-testid=app-card]")].map((card) => `${card.dataset.card} ${card.dataset.state}`);
    const drawn = cards();
    expect(drawn.length).toBeGreaterThan(4);
    for (const status of [RESTARTING, STOPPED, ON]) {
      await become(status);
      expect(cards()).toEqual(drawn);
    }
  });

  it("is gone when another computer's apps are shown: a key typed for one is never left for another", async () => {
    await render(ConnectAppsPage);
    await act(async () => pushView({ kind: "url", url: "" }));
    await type($("url-key")!, "sk-typed-here");
    await changeComputer(`${world.server}-other`);
    expect(valueOf("url-key")).toBe("");
  });
});

describe("from one computer's apps to another's", () => {
  it("never shows a typed key on the other one, also when both were looked at before", async () => {
    const one = world.server;
    const other = `${one}-other`;
    await render(ConnectAppsPage);
    await changeComputer(other);
    await changeComputer(one);
    // Both have answered in this page load. The next answers are held, so what shows meanwhile is seen.
    for (const [from, to] of [[one, other], [other, one]] as const) {
      expect(world.server).toBe(from);
      await act(async () => pushView({ kind: "url", url: "" }));
      await type($("url-key")!, "sk-typed-here");
      executor.held = true;
      await changeComputer(to);
      expect($("connectors-loading"), to).not.toBeNull();
      expect($("url-key"), to).toBeNull();
      await executor.answer();
      await settle();
      expect(valueOf("url-key"), to).toBe("");
    }
  });
});

describe("the gate over a store that knows every computer's status at once", () => {
  /** `useExecutor` as such a store would answer it: never loading between two computers. */
  const READY = { status: "ready", value: ON, at: 0 } as const;
  const form = () => createElement(AddFromUrlView, { url: "" });
  const page = () => createElement(ExecutorGate, { executor: READY, notConfigured: form, children: form });

  it("leaves no typed key on screen for another computer", async () => {
    await render(page);
    await type($("url-key")!, "sk-typed-here");
    await changeComputer(`${world.server}-other`);
    expect(valueOf("url-key")).toBe("");
  });

  it("nor for the same server's launcher at another address", async () => {
    await render(page);
    await type($("url-key")!, "sk-typed-here");
    controls.set(`${world.server} false`, { ...control(), url: "http://127.0.0.1:4999" });
    await changeComputer(world.server);
    expect(valueOf("url-key")).toBe("");
  });

  it("keeps it for the same computer with a new token", async () => {
    await render(page);
    await type($("url-key")!, "sk-typed-here");
    controls.set(`${world.server} false`, { ...control(), token: "tok-2" });
    await changeComputer(world.server);
    expect(valueOf("url-key")).toBe("sk-typed-here");
  });
});

describe("a Bot's Apps page", () => {
  it("says no apps are connected on another computer without apps, though the first one had them", async () => {
    await render(BotAppsPage);
    expect($("grant-editor")).not.toBeNull();
    world.status = OFF;
    await changeComputer(`${world.server}-other`);
    expect($("bot-apps-none")).not.toBeNull();
    expect($("grant-editor")).toBeNull();
  });

  it("keeps the unsaved choices while apps stop and start again", async () => {
    await render(BotAppsPage);
    await click("add-app");
    await act(async () => document.querySelector<HTMLElement>("[data-testid=add-app-item][data-app=alpha]")!.click());
    await settle();
    const editor = $("grant-editor");
    expect(editor!.textContent).toContain("Alpha");
    for (const status of [RESTARTING, ON, STOPPED, OFF, ON]) {
      await become(status);
      expect($("grant-editor")).toBe(editor);
      expect($("grant-editor")!.textContent).toMatch(/alpha/iu);
      expect($("save-grants")).not.toBeNull();
    }
  });

  describe("while a save is under way, its grant already here", () => {
    const card = (slug: string) => document.querySelector<HTMLElement>(`[data-testid=grant-card][data-app=${slug}]`);
    const press = async (element: Element | null) => {
      await act(async () => (element as HTMLElement).click());
      await settle();
    };
    /** The launcher's stream: what was written shows before the write is answered. */
    const hear = async () => {
      await act(async () => refreshConnectors("bot:scout"));
      await act(async () => refreshConnectors("overview"));
      await settle();
    };
    const add = async (slug: string) => {
      await click("add-app");
      await press(document.querySelector(`[data-testid=add-app-item][data-app=${slug}]`));
    };
    const disabled = (element: Element | null) => (element as HTMLButtonElement).disabled || element!.hasAttribute("data-disabled");
    beforeEach(async () => {
      world.granted = [{ slug: "alpha", classes: ["read"] }];
      world.apps = ADDED.map((entry) => ({ ...entry, classes: { ...entry.classes, write: 1, outbound: 1 } }));
      await render(BotAppsPage);
      await hear();
      await add("bravo");
      await click("save-grants");
      expect($("grant-saved")?.textContent).toContain("Saved: 7 read tools");
    });

    it("a removal takes the earlier Saved away, and says its own once it is done", async () => {
      granting.held = true;
      await press(card("bravo")!.querySelector("[data-testid=remove-app]"));
      await hear();
      expect(card("bravo")).toBeNull();
      expect($("grant-saved")).toBeNull();
      expect(disabled($("revoke-all"))).toBe(true);
      expect(disabled(card("alpha")!.querySelector("[data-testid=remove-app]"))).toBe(true);
      await granting.answer();
      await settle();
      expect($("grant-saved")).not.toBeNull();
      expect(disabled($("revoke-all"))).toBe(false);
      expect(disabled(card("alpha")!.querySelector("[data-testid=remove-app]"))).toBe(false);
    });

    it("so does removing all of them", async () => {
      granting.held = true;
      await click("revoke-all");
      await click("confirm-revoke-all");
      expect($("grant-saved")).toBeNull();
      expect($("grant-revoked")).toBeNull();
      await granting.answer();
      await settle();
      expect($("grant-revoked")).not.toBeNull();
    });

    it("a choice made meanwhile stays, unsaved, and Saved isn't said of it", async () => {
      await add("charlie");
      granting.held = true;
      await click("save-grants");
      await hear();
      await add("delta");
      await granting.answer();
      await settle();
      expect(card("delta")).not.toBeNull();
      expect($("grant-saved")).toBeNull();
      expect($("grant-dirty")).not.toBeNull();
      expect(disabled($("save-grants"))).toBe(false);
    });

    it("allowing apps to act is taken back elsewhere: it says so by itself, keeps the unsaved choice, and offers the ways out", async () => {
      await press(card("alpha")!.querySelector("[data-testid=grant-write]"));
      expect(disabled($("save-grants"))).toBe(false);
      world.mayAct = false;
      await hear();
      expect($("sandbox-notice")?.textContent).toContain("Apps are paused");
      expect($("allow-unsandboxed")).not.toBeNull();
      expect(card("alpha")!.querySelector("[data-testid=grant-write]")!.getAttribute("aria-checked")).toBe("true");
      expect(disabled($("save-grants"))).toBe(true);
      await click("make-read-only");
      expect(card("alpha")!.querySelector("[data-testid=grant-write]")!.getAttribute("aria-checked")).toBe("false");
    });

    it("the app being removed takes no changes", async () => {
      granting.held = true;
      await press(card("bravo")!.querySelector("[data-testid=remove-app]"));
      expect(disabled(card("bravo")!.querySelector("[data-testid=grant-write]"))).toBe(true);
      expect(disabled(card("alpha")!.querySelector("[data-testid=grant-write]"))).toBe(false);
      await granting.answer();
    });
  });

  it("says no apps are connected until apps have been set up", async () => {
    world.status = OFF;
    await render(BotAppsPage);
    expect($("bot-apps-none")).not.toBeNull();
    await become(ON);
    expect($("bot-apps-none")).toBeNull();
    expect($("grant-editor")).not.toBeNull();
  });
});
