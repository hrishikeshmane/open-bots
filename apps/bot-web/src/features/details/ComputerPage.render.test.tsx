// @vitest-environment jsdom
/**
 * The Computer page, phase 2 (docs/hld/computer-use.md): Take over whenever the computer is on,
 * also before the browser runs ("Starting the browser…" meanwhile); while you hold it, the address
 * field and the tab strip's close buttons; Downloads and "Sites this Bot may use" below; Sign out
 * that may also forget the sites. An older launcher (no tabs, no downloads) shows none of it.
 */
import { normalizeComputerInfo, type ComputerInfo } from "@open-bots/bot-kit/control";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

let info: ComputerInfo = normalizeComputerInfo({ enabled: true });
const refresh = vi.fn();
type Answer = { ok: true; value: unknown } | { ok: false; status: number; error: string; code?: string };
let inputAnswer: () => Promise<Answer> = async () => ({ ok: true, value: { controller: "you" } });
const control = {
  computer: {
    input: vi.fn((_bot: string, _input: unknown) => inputAnswer()),
    signOut: vi.fn(async (_bot: string, _options: unknown) => ({ ok: true, value: { signedIn: [], forgotSites: 1 } })),
    saveDownload: vi.fn(async () => ({ ok: true, value: { saved: "downloads/report.pdf" } })),
    deleteDownload: vi.fn(async () => ({ ok: true, value: { ok: true } })),
    setEnabled: vi.fn(),
  },
};
const rules = { status: "ready", view: { status: "ok", problem: null, rules: [] as Array<unknown> }, error: null, refresh: vi.fn(), revoke: vi.fn(async () => null), resume: async () => null };
const notifyRulesChanged = vi.fn();
const toast = vi.fn();

vi.mock("@effect/atom-react", () => ({ useAtomValue: () => null }));
vi.mock("../../connection/client", () => ({ t3: { thread: { chatOutlineAtom: () => null }, computer: { framePainter: () => ({ paint: () => {}, stop: () => {} }) } } }));
vi.mock("../../connection/control", () => ({ readLauncherControl: () => null, launcherControlClient: () => control, useIsPhoneCredential: () => false }));
vi.mock("../../connection/launcherComputer", () => ({
  // The real one only counts the answer for the Bot's stream (none here).
  postComputerInput: (client: { computer: { input: (botId: string, input: unknown) => unknown } }, botId: string, input: unknown) => client.computer.input(botId, input),
  useLauncherComputer: () => ({ status: "ready", info, refresh, apply: () => {} }),
  connectLauncherStream: (_client: unknown, _bot: string, handlers: { onConnectedChange: (connected: boolean) => void }) => {
    queueMicrotask(() => handlers.onConnectedChange(true));
    return { send: () => false, stop: () => {} };
  },
}));
vi.mock("../../lib/devices", () => ({ useDeviceSelf: () => null }));
vi.mock("../../lib/savedRules", () => ({ useBotRules: () => rules, notifyRulesChanged }));
vi.mock("../../lib/toast", () => ({ toast }));
vi.mock("./RoutinesSection", () => ({ useJumpToCard: () => async () => true }));
vi.mock("./ui", () => ({ browserZone: () => "UTC", useMinuteNow: () => Date.parse("2026-10-21T12:00:00Z") }));
// A new Bot object on every render, as the real hook's lookups give.
const ready = () => ({ status: "ready", bot: { slug: "scout", name: "Scout", color: "blue", shape: "circle", environmentId: "env", homeThread: null } });
let details: () => { readonly status: string } = ready;
vi.mock("./useDetailsBot", () => ({ useDetailsBot: () => details() }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => () => undefined, useParams: () => ({ slug: "scout" }) }));

const { ComputerPage } = await import("./ComputerPage");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement;
const render = async () => {
  await act(async () => {
    root ??= createRoot(host);
    root.render(createElement(ComputerPage));
  });
  await act(async () => {});
};
const $ = (id: string) => host.querySelector<HTMLElement>(`[data-testid=${id}]`);
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  for (const fn of [rules.refresh, control.computer.input, control.computer.signOut, control.computer.saveDownload, refresh, notifyRulesChanged, toast]) fn.mockClear();
  inputAnswer = async () => ({ ok: true, value: { controller: "you" } });
  rules.view.rules = [];
  details = ready;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  host.remove();
});

describe("before this browser is connected", () => {
  it("names the way in as the signed-out page does, never a server", async () => {
    details = () => ({ status: "no-server" });
    await render();
    expect($("computer-view")!.textContent).toBe("Connect this browser first.");
  });
});

describe("Take over before the Bot's first page", () => {
  it("shows Take over while the computer is on and nothing runs, and starts the browser", async () => {
    info = normalizeComputerInfo({ enabled: true, running: false });
    let finish: (answer: Answer) => void = () => {};
    inputAnswer = () => new Promise((resolve) => (finish = resolve));
    await render();
    const take = $("computer-take")!;
    expect(take.textContent).toContain("Take over");
    await act(async () => take.click());
    expect(control.computer.input).toHaveBeenCalledWith("scout", { type: "takeControl" });
    expect($("computer-take")!.textContent).toContain("Starting the browser…");
    expect($("computer-take")!.getAttribute("data-state")).toBe("starting");
    await act(async () => finish({ ok: true, value: { controller: "you" } }));
    expect(refresh).toHaveBeenCalled();
  });

  it("says why it couldn't take over", async () => {
    info = normalizeComputerInfo({ enabled: true, running: false });
    inputAnswer = async () => ({ ok: false, status: 503, error: "The browser didn't start." });
    await render();
    await act(async () => $("computer-take")!.click());
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ type: "error", title: "Couldn't take over", description: "The browser didn't start." }));
    expect($("computer-take")!.getAttribute("data-state")).toBe("idle");
  });

  it("has no Take over while the computer is off", async () => {
    info = normalizeComputerInfo({ enabled: false });
    await render();
    expect($("computer-take")).toBeNull();
  });

  it("while you hold it and the browser starts: Give back, and the screen says it's starting", async () => {
    info = normalizeComputerInfo({ enabled: true, running: false, controller: "you" });
    await render();
    expect($("computer-release")).not.toBeNull();
    expect($("computer-empty")!.textContent).toContain("Starting the browser…");
    await act(async () => $("computer-release")!.click());
    expect(control.computer.input).toHaveBeenCalledWith("scout", { type: "releaseControl" });
  });
});

describe("while you hold it", () => {
  it("an address field opens what you type in the tab you watch; tabs show with a close button on the page's", async () => {
    info = normalizeComputerInfo({
      enabled: true,
      running: true,
      controller: "you",
      url: "https://news.test/",
      tabs: [
        { id: "bot", url: "https://news.test/", site: "news.test", bot: true, viewing: false },
        { id: "pop", url: "https://login.test/x", site: "login.test", title: "Sign in", viewing: true },
      ],
    });
    await render();
    const address = $("computer-address") as HTMLInputElement;
    expect(address.value).toBe("https://login.test/x");
    expect(host.querySelectorAll("[data-testid=computer-tab]").length).toBe(2);
    await act(async () => $("computer-tab-close")!.click());
    expect(control.computer.input).toHaveBeenCalledWith("scout", { type: "closeTab", tabId: "pop" });
    await act(async () => host.querySelector<HTMLElement>("[data-tab=bot] [role=tab]")!.click());
    expect(control.computer.input).toHaveBeenCalledWith("scout", { type: "viewTab", tabId: "bot" });
  });

  it("an older launcher (no tabs) shows no tab strip, and an address only while you hold it", async () => {
    info = normalizeComputerInfo({ enabled: true, running: true, controller: "agent", url: "https://news.test/" });
    await render();
    expect($("computer-tabs")).toBeNull();
    expect($("computer-address")).toBeNull();
    expect($("computer-downloads")).toBeNull();
    expect($("computer-sites")).toBeNull();
  });
});

describe("below the screen", () => {
  it("lists Downloads and the sites this Bot may use; Sign out can forget them", async () => {
    info = normalizeComputerInfo({ enabled: true, signedIn: ["news.test"], downloads: [{ id: "g1", name: "report.pdf", size: 1200, state: "done" }] });
    rules.view.rules = [
      { id: "r1", kind: "browser-site", match: { site: "news.test" } },
      { id: "r2", kind: "command", match: { command: "ls" } },
    ];
    await render();
    expect($("computer-download")!.textContent).toContain("report.pdf");
    await act(async () => $("computer-download-save")!.click());
    expect(control.computer.saveDownload).toHaveBeenCalledWith("scout", "g1");
    expect($("computer-download-saved")!.textContent).toBe("Saved to downloads/report.pdf");
    expect(host.querySelectorAll("[data-testid=computer-site]").length).toBe(1);
    await act(async () => $("computer-site-remove")!.click());
    expect(rules.revoke).toHaveBeenCalledWith("r1");
    await act(async () => $("computer-sign-out")!.click());
    await act(async () => $("signout-forget-sites")!.click());
    await act(async () => $("computer-sign-out-confirm")!.click());
    expect(control.computer.signOut).toHaveBeenCalledWith("scout", { forgetSites: true });
    expect(notifyRulesChanged).toHaveBeenCalledWith("scout");
  });
});

describe("Sites this Bot may use stays current", () => {
  it("reads the rules again when the steps change (a rule made in another tab runs its open), not on every poll", async () => {
    info = normalizeComputerInfo({ enabled: true, running: false, steps: [{ ts: 1, text: "Asked to open news.test" }] });
    await render();
    expect(rules.refresh).not.toHaveBeenCalled();
    info = normalizeComputerInfo({ enabled: true, running: false, steps: [{ ts: 1, text: "Asked to open news.test" }] });
    await render();
    expect(rules.refresh).not.toHaveBeenCalled();
    info = normalizeComputerInfo({ enabled: true, running: false, lastStepAt: 2, steps: [{ ts: 1, text: "Asked to open news.test" }, { ts: 2, text: "Opened news.test (allowed for this site)" }] });
    await render();
    expect(rules.refresh).toHaveBeenCalledTimes(1);
  });
});
