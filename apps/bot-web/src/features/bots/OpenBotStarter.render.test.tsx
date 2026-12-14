// @vitest-environment jsdom
/**
 * OpenBot made by itself only on a fresh install (adv-opus C, fr3): the "made once" mark is per
 * browser, so a new browser paired to an install whose OpenBot was deleted made it again. What the
 * launcher keeps for the whole install is the owner's name, which OpenBot's first question saves.
 */
import { act, createElement, Fragment } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

// Loaded once with the file, so its transform and first evaluation happen before any test's time
// starts (importing it cold inside the first test took past its 5 s on a loaded machine). Each
// test then gets a fresh copy of the starter alone (a fresh page): see pairNewBrowser.
import { afterPairing } from "../connection/firstRun";
import "./OpenBotStarter";

interface State {
  owner: { readonly ok: true; readonly value: { readonly name: string | null; readonly openBotMade?: boolean } } | { readonly ok: false; readonly status: number; readonly error: string };
  made: number;
  navigations: Array<string>;
  prefs: { readonly welcome: { readonly seenAt: string | null; readonly openBotAt: string | null } };
}
const state: State = { owner: { ok: true, value: { name: null } }, made: 0, navigations: [], prefs: { welcome: { seenAt: null, openBotAt: null } } };

vi.mock("../../connection/control", () => ({
  isPhoneCredential: () => false,
  useIsPhoneCredential: () => false,
  launcherControlClient: () => ({ owner: { get: async () => state.owner } }),
}));
vi.mock("../../lib/bots", () => ({
  useBotDirectory: () => ({ status: "ready", environmentId: "env", root: "/Users/dana/OpenBots", records: [], taken: [] }),
  createBot: async () => {
    state.made += 1;
    return { ok: true, value: { slug: "openbot" } };
  },
}));
vi.mock("../../lib/prefs", () => ({
  readPrefs: () => state.prefs,
  usePrefs: () => state.prefs,
  writePrefs: (patch: { readonly welcome?: Partial<State["prefs"]["welcome"]> }) => {
    state.prefs = { welcome: { ...state.prefs.welcome, ...patch.welcome } };
    return state.prefs;
  },
}));
vi.mock("./providers", () => ({
  useBotProviderChoices: () => ({
    defaultModel: { instanceId: "claude-bots", model: "claude-sonnet-5-5" },
    loaded: true,
    bots: { configured: true, enabled: true, authenticated: true, authStatus: "authenticated" },
    driverOf: () => "claudeAgent",
  }),
}));
vi.mock("../../lib/toast", () => ({ toast: () => undefined }));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => (options: { readonly to: string }) => void state.navigations.push(options.to),
  useRouter: () => ({ state: { location: { pathname: "/" } } }),
  useRouterState: (options: { readonly select: (routerState: { readonly location: { readonly pathname: string } }) => unknown }) => options.select({ location: { pathname: "/" } }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let unmount: (() => Promise<void>) | null = null;
beforeEach(() => {
  state.made = 0;
  state.navigations = [];
  state.prefs = { welcome: { seenAt: null, openBotAt: null } };
});
afterEach(async () => {
  await unmount?.();
  unmount = null;
});

let page = 0;
/** A browser that never made OpenBot pairs and lands on Home, with no Bot on the install. What does Home then say? */
async function pairNewBrowser(): Promise<{ readonly settingUp: boolean }> {
  // The starter keeps one attempt per page load: a fresh page each time. Only the starter's own
  // module is evaluated again (a URL of its own per page; its imports, mocks included, are the
  // ones loaded): `vi.resetModules()` re-evaluated every module under it, about 230 ms of each
  // test's CPU, which a loaded machine turned into timeouts. The pairing's marks (firstRun) are
  // set afresh by afterPairing below, as a new page's pairing sets them.
  page += 1;
  const { OpenBotStarter, useOpenBotStart } = (await import(/* @vite-ignore */ `./OpenBotStarter?page=${page}`)) as typeof import("./OpenBotStarter");
  let settingUp = false;
  function HomeProbe() {
    settingUp = useOpenBotStart().due;
    return null;
  }
  afterPairing();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  unmount = async () => {
    await act(async () => root.unmount());
    host.remove();
  };
  await act(async () => root.render(createElement(Fragment, null, createElement(OpenBotStarter), createElement(HomeProbe))));
  // The launcher's answer and OpenBot's creation are resolved promises: one turn of the event loop
  // runs them all (a zero timeout, after every microtask), with no time to wait out.
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  return { settingUp };
}

describe("OpenBot by itself: only on a fresh install", () => {
  it("a fresh install: the pairing's landing makes OpenBot once and opens its chat", async () => {
    state.owner = { ok: true, value: { name: null } };
    await pairNewBrowser();
    expect(state.made).toBe(1);
    expect(state.navigations).toEqual(["/bots/openbot"]);
    expect(state.prefs.welcome.openBotAt).not.toBeNull();
  });

  it("an install whose OpenBot was made and deleted (its owner gave a name): a new browser makes nothing", async () => {
    state.owner = { ok: true, value: { name: "Dana" } };
    const home = await pairNewBrowser();
    expect(state.made).toBe(0);
    expect(state.navigations).toEqual([]);
    // Home stops saying "Setting up OpenBot…" and offers it on a tap instead.
    expect(home.settingUp).toBe(false);
  });

  it("an install whose OpenBot was made and deleted, with no name ever given: a new browser makes nothing", async () => {
    state.owner = { ok: true, value: { name: null, openBotMade: true } };
    const home = await pairNewBrowser();
    expect(state.made).toBe(0);
    expect(state.navigations).toEqual([]);
    expect(home.settingUp).toBe(false);
  });

  it("a launcher too old to keep the owner's name: a fresh install still opens into OpenBot", async () => {
    state.owner = { ok: false, status: 404, error: "GET /v1/owner failed (404)" };
    await pairNewBrowser();
    expect(state.made).toBe(1);
  });
});
