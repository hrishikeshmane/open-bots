// @vitest-environment jsdom
/**
 * Back on New Bot's template preview (QA h-13): the preview is a step of the history, so Back (the
 * browser's, a phone's gesture) closes the preview and leaves New Bot open on the gallery, a second
 * Back closes New Bot, and Forward opens them again in order. Closing the preview with its own
 * Cancel steps back instead of pushing a second gallery entry; opened cold (a link) it replaces its
 * own entry. Customize replaces the preview's entry, so Back from the form is the gallery.
 */
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider, type AnyRouter } from "@tanstack/react-router";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("./providers", () => ({
  sameModel: () => true,
  useBotProviderChoices: () => ({
    choices: [{ instanceId: "claude-bots", label: "Bots (Claude)", driver: "claudeAgent", ready: true, note: null, models: [{ slug: "claude-sonnet-5-5", name: "Sonnet 5.5", isDefault: true }] }],
    comingLater: [],
    defaultModel: { instanceId: "claude-bots", model: "claude-sonnet-5-5" },
    defaultNote: null,
    botsReady: true,
    bots: { configured: true, enabled: true, authenticated: true, authStatus: "authenticated" },
    driverOf: () => "claudeAgent",
    unavailableNote: () => null,
    withStartingEffort: (model: unknown) => model,
    proven: null,
    loaded: true,
  }),
}));
vi.mock("../../lib/bots", () => ({
  useBotDirectory: () => ({ status: "ready", environmentId: "env", root: "/bots", records: [], taken: [] }),
  createBot: async () => ({ ok: false, error: "no" }),
  deleteBot: async () => ({ ok: true }),
  knownBotRoots: () => [],
  lastBotRecord: () => null,
  refreshBotDirectory: async () => undefined,
}));
vi.mock("../../lib/prefs", () => ({ usePrefs: () => ({ newBotIntro: true }) }));
vi.mock("../../connection/control", () => ({ launcherControlClient: () => null, useIsPhoneCredential: () => false }));

const { NewBotStep } = await import("./NewBotPage");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

/** Home, and New Bot as register.tsx shapes it: the `/bots/new` frame with its steps under it. */
async function mount(initial: string): Promise<AnyRouter> {
  const top = createRootRoute({ component: Outlet });
  const home = createRoute({ getParentRoute: () => top, path: "/", component: () => createElement("div", { "data-testid": "home" }) });
  const frame = createRoute({ getParentRoute: () => top, path: "/bots/new", component: () => createElement("div", { "data-testid": "new-bot" }, createElement(Outlet)) });
  const step = (path: string) => createRoute({ getParentRoute: () => frame, path, component: NewBotStep });
  const router = createRouter({ routeTree: top.addChildren([home, frame.addChildren([step("/"), step("$template")])]), history: createMemoryHistory({ initialEntries: [initial] }) });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    await router.load();
    root!.render(createElement(RouterProvider, { router }));
  });
  await settle();
  return router;
}

/** A navigation, a history step or a dialog's exit lands (Base UI unmounts a closed popup after its exit). */
async function settle() {
  for (let i = 0; i < 6; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 15)));
}

const where = (router: AnyRouter) => `${router.state.location.pathname}${router.state.location.searchStr}`;
const previewOpen = () => document.querySelector("[data-testid=template-preview]") !== null;
const galleryShown = () => document.querySelector("[data-testid=template-gallery]") !== null;

async function openPreview(router: AnyRouter, id: string) {
  await act(async () => document.querySelector<HTMLButtonElement>(`[data-testid=template-create-${id}]`)!.click());
  await settle();
  expect(previewOpen()).toBe(true);
  return where(router);
}

describe("New Bot's gallery", () => {
  it("offers Start blank before every template, and Describe after them", async () => {
    await mount("/bots/new");
    const order = [...document.querySelectorAll<HTMLElement>("[data-testid=template-gallery] :is(a, button)")].map((control) => control.dataset.testid ?? "");
    const rows = order.flatMap((id, index) => (id.startsWith("template-create-") ? [index] : []));
    expect(rows).toHaveLength(14);
    expect(order[0]).toBe("template-blank");
    expect(order.filter((id) => id === "template-blank")).toHaveLength(1);
    expect(order.at(-1)).toBe("template-describe");
  });
});

describe("Back on New Bot's template preview", () => {
  it("closes the preview and keeps New Bot open; a second Back closes New Bot; Forward reopens each in turn", async () => {
    const router = await mount("/");
    await act(async () => void router.navigate({ to: "/bots/new" }));
    await settle();
    expect(galleryShown()).toBe(true);
    const opened = await openPreview(router, "inbox-triage");

    await act(async () => router.history.back());
    await settle();
    // New Bot is still open, on its gallery, and the preview is closed.
    expect(where(router)).toBe("/bots/new");
    expect(galleryShown()).toBe(true);
    expect(previewOpen()).toBe(false);
    expect(opened).toBe("/bots/new?preview=inbox-triage");

    await act(async () => router.history.back());
    await settle();
    expect(where(router)).toBe("/");
    expect(document.querySelector("[data-testid=new-bot]")).toBeNull();

    await act(async () => router.history.forward());
    await settle();
    expect(where(router)).toBe("/bots/new");
    expect(galleryShown()).toBe(true);
    expect(previewOpen()).toBe(false);

    await act(async () => router.history.forward());
    await settle();
    expect(where(router)).toBe("/bots/new?preview=inbox-triage");
    expect(previewOpen()).toBe(true);
    expect(document.querySelector("[data-testid=template-preview]")?.textContent).toContain("Inbox Triage");

    // Past the end Forward does nothing.
    await act(async () => router.history.forward());
    await settle();
    expect(where(router)).toBe("/bots/new?preview=inbox-triage");
    expect(previewOpen()).toBe(true);
  });

  it("closed with its own Cancel, steps back to the gallery's entry: no extra entry, Back then closes New Bot", async () => {
    const router = await mount("/");
    await act(async () => void router.navigate({ to: "/bots/new" }));
    await settle();
    await openPreview(router, "chief-of-staff");
    const cancel = [...document.querySelectorAll<HTMLButtonElement>("[data-testid=template-preview] button")].find((button) => button.textContent === "Cancel")!;
    await act(async () => cancel.click());
    await settle();
    expect(where(router)).toBe("/bots/new");
    expect(previewOpen()).toBe(false);
    expect(router.history.location.state.__TSR_index).toBe(1);
    await act(async () => router.history.back());
    await settle();
    expect(where(router)).toBe("/");
    // Forward after a Cancel reopens the gallery, then the preview: never a broken state.
    await act(async () => router.history.forward());
    await act(async () => router.history.forward());
    await settle();
    expect(where(router)).toBe("/bots/new?preview=chief-of-staff");
    expect(previewOpen()).toBe(true);
  });

  it("opened cold (a link to the preview), its Cancel replaces its entry with the gallery", async () => {
    const router = await mount("/bots/new?preview=travel-planner");
    expect(previewOpen()).toBe(true);
    const cancel = [...document.querySelectorAll<HTMLButtonElement>("[data-testid=template-preview] button")].find((button) => button.textContent === "Cancel")!;
    await act(async () => cancel.click());
    await settle();
    expect(where(router)).toBe("/bots/new");
    expect(previewOpen()).toBe(false);
    expect(galleryShown()).toBe(true);
    expect(router.history.length).toBe(1);
  });

  it("a word that names no template (or OpenBot) opens no preview", async () => {
    await mount("/bots/new?preview=openbot");
    expect(galleryShown()).toBe(true);
    expect(previewOpen()).toBe(false);
  });

  it("Customize replaces the preview's entry: Back from the form is the gallery, not the preview", async () => {
    const router = await mount("/");
    await act(async () => void router.navigate({ to: "/bots/new" }));
    await settle();
    await openPreview(router, "inbox-triage");
    await act(async () => document.querySelector<HTMLAnchorElement>("[data-testid=template-preview-customize]")!.click());
    await settle();
    expect(where(router)).toBe("/bots/new/inbox-triage");
    expect(document.querySelector("[data-testid=new-bot-form]")).not.toBeNull();
    await act(async () => router.history.back());
    await settle();
    expect(where(router)).toBe("/bots/new");
    expect(previewOpen()).toBe(false);
  });
});
