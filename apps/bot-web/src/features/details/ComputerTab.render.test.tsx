// @vitest-environment jsdom
/**
 * The Bot panel's Computer tab (shell design §4.1): each state that shows no browser names why with
 * one next step; Open a browser starts it and hands it to you; live, Take over and Give back as the
 * Computer page does them, back / forward / reload only while you hold it, Full screen opens the
 * Computer page, Close closes the browser (asking first while the Bot is busy); its tabs, sites,
 * sign-ins and downloads a tap away; a phone without the `computer` scope watches only.
 */
import { normalizeComputerInfo, type ComputerInfo } from "@open-bots/bot-kit/control";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

let info: ComputerInfo | null = normalizeComputerInfo({ enabled: true });
let status: "ready" | "loading" | "no-launcher" | "unavailable" | "error" = "ready";
let phone = false;
let scopes: Array<string> = [];
let chatOutline: unknown = null;
let streamControl: "agent" | "you" | null = null;
const refresh = vi.fn();
const apply = vi.fn();
const navigate = vi.fn();
type Answer = { ok: true; value: unknown } | { ok: false; status: number; error: string; code?: string };
let inputAnswer: () => Promise<Answer> = async () => ({ ok: true, value: { controller: "you" } });
const sent: Array<unknown> = [];
const control = {
  computer: {
    input: vi.fn((_bot: string, _input: unknown) => inputAnswer()),
    signOut: vi.fn(async (_bot: string, _options: unknown) => ({ ok: true, value: { signedIn: [] } })),
    saveDownload: vi.fn(async () => ({ ok: true, value: { saved: "downloads/report.pdf" } })),
    deleteDownload: vi.fn(async () => ({ ok: true, value: { ok: true } })),
    setEnabled: vi.fn(async (_bot: string, enabled: boolean) => ({ ok: true, value: normalizeComputerInfo({ enabled }) })),
    installBrowser: vi.fn(async (): Promise<Answer> => ({ ok: true, value: { phase: "downloading", receivedBytes: 0, totalBytes: 132_091_593, failure: null } })),
  },
};
const rules = { status: "ready", view: { status: "ok", problem: null, rules: [] as Array<unknown> }, error: null, refresh: vi.fn(), revoke: vi.fn(async () => null), resume: async () => null };
const toast = vi.fn();

vi.mock("@effect/atom-react", () => ({ useAtomValue: () => chatOutline }));
vi.mock("@open-bots/bot-ui/lib/inputModality", () => ({ lastInputWasPointer: () => false }));
vi.mock("../../connection/client", () => ({ t3: { thread: { chatOutlineAtom: () => null }, computer: { framePainter: () => ({ paint: () => {}, stop: () => {} }) } } }));
vi.mock("../../connection/control", () => ({ readLauncherControl: () => null, launcherControlClient: () => control, useIsPhoneCredential: () => phone }));
vi.mock("../../connection/launcherCli", () => ({ launcherCli: () => ({ pairCommand: "openbots pair" }) }));
vi.mock("../../connection/launcherComputer", () => ({
  // The real one only counts the answer for the Bot's stream (none here).
  postComputerInput: (client: { computer: { input: (botId: string, input: unknown) => unknown } }, botId: string, input: unknown) => client.computer.input(botId, input),
  useLauncherComputer: () =>
    status === "ready" ? { status, info, refresh, apply } : status === "error" ? { status, error: "unreachable", info, refresh, apply } : { status, refresh, apply },
  connectLauncherStream: (_client: unknown, _bot: string, handlers: { onConnectedChange: (connected: boolean) => void; onControl: (control: unknown) => void }) => {
    queueMicrotask(() => {
      handlers.onConnectedChange(true);
      if (streamControl) handlers.onControl({ canOperate: true, controller: streamControl, generation: 1, dialog: null });
    });
    return {
      send: (input: unknown) => {
        sent.push(input);
        return true;
      },
      stop: () => {},
    };
  },
}));
vi.mock("../../lib/devices", () => ({ useDeviceSelf: () => ({ status: "ok", value: { scopes } }) }));
vi.mock("../../lib/savedRules", () => ({ useBotRules: () => rules, notifyRulesChanged: vi.fn() }));
vi.mock("../../lib/toast", () => ({ toast }));
vi.mock("./RoutinesSection", () => ({ useJumpToCard: () => async () => true }));
vi.mock("./useSelectedBot", () => ({ useSelectedBot: () => ({ status: "ready", bot: { slug: "scout", name: "Scout", color: "blue", shape: "circle", environmentId: "env", homeThread: null } }) }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));
let pathname = "/bots/scout";
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: "desktop", pathname }) }));

const { ComputerTab } = await import("./ComputerTab");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (typeof window.matchMedia !== "function") window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;

let root: Root | null = null;
let host: HTMLDivElement;
const render = async () => {
  await act(async () => {
    root ??= createRoot(host);
    root.render(createElement(ComputerTab, { selection: { kind: "bot", slug: "scout" } as never, variant: "panel" }));
  });
  await act(async () => {});
};
const $ = (id: string) => host.querySelector<HTMLElement>(`[data-testid=${id}]`);
const view = () => $("computer-tab-view")!;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  for (const fn of [control.computer.input, control.computer.setEnabled, control.computer.signOut, control.computer.installBrowser, refresh, toast, navigate]) fn.mockClear();
  inputAnswer = async () => ({ ok: true, value: { controller: "you" } });
  rules.view.rules = [];
  status = "ready";
  phone = false;
  scopes = [];
  chatOutline = null;
  streamControl = null;
  sent.length = 0;
  pathname = "/bots/scout";
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  host.remove();
});

describe("a state with no browser says why, with one next step", () => {
  it("no launcher token here: connect this browser again", async () => {
    status = "no-launcher";
    await render();
    expect(view().dataset.state).toBe("unavailable");
    expect($("computer-unavailable")!.textContent).toContain("open a new link from openbots pair");
    expect($("computer-retry")).toBeNull();
    expect($("computer-keep")).toBeNull();
  });

  it("no computer for Bots on this install", async () => {
    status = "unavailable";
    await render();
    expect($("computer-unavailable")!.textContent).toContain("only where OpenBots runs on Linux");
  });

  it("the launcher can't be reached: Try again reads it again", async () => {
    status = "error";
    info = null;
    await render();
    expect($("computer-unavailable")!.textContent).toContain("Can't reach Scout's computer right now");
    await act(async () => $("computer-retry")!.click());
    expect(refresh).toHaveBeenCalled();
  });

  it("computer use off: Turn on turns it on", async () => {
    info = normalizeComputerInfo({ enabled: false });
    await render();
    expect(view().dataset.state).toBe("off");
    expect($("computer-off")!.textContent).toContain("Computer use is off for Scout.");
    await act(async () => $("computer-turn-on")!.click());
    expect(control.computer.setEnabled).toHaveBeenCalledWith("scout", true);
    expect(apply).toHaveBeenCalled();
  });

  it("computer use off on a phone: turn it on from your computer, no switch", async () => {
    phone = true;
    info = normalizeComputerInfo({ enabled: false });
    await render();
    expect($("computer-off")!.textContent).toContain("Turn it on from your computer.");
    expect($("computer-turn-on")).toBeNull();
  });

  it("the sandbox tools aren't there: the launcher's sentence, the command as code, Open a browser off", async () => {
    info = normalizeComputerInfo({ enabled: true, unready: { code: "no_sandbox_tools", message: "This computer can't keep a Bot's browser apart yet. Run `openbots tools install`, then try again." } });
    await render();
    expect(view().dataset.state).toBe("unready");
    expect(($("computer-start") as HTMLButtonElement).disabled).toBe(true);
    expect($("computer-idle-note")!.querySelector("code")!.textContent).toBe("openbots tools install");
    expect($("computer-idle-note")!.getAttribute("role")).toBe("status");
  });

  const noBrowser = (install: Record<string, unknown> | undefined) =>
    normalizeComputerInfo({ enabled: true, unready: { code: "no_browser", message: "The browser isn't installed on this computer yet. Run `openbots tools install`, then try again.", ...(install ? { install } : {}) } });

  it("the browser isn't installed: one button, its size, no command", async () => {
    info = noBrowser({ phase: "idle", receivedBytes: 0, totalBytes: 132_091_593, failure: null });
    await render();
    expect(view().dataset.state).toBe("install");
    expect($("computer-install")!.dataset.phase).toBe("idle");
    expect($("computer-install-browser")!.textContent).toBe("Install the browser");
    expect($("computer-install-note")!.textContent).toBe("Bots need their own browser on this computer. It's a one-time download of 132 MB.");
    expect(view().textContent).not.toMatch(/playwright|headless|npx|T3|openbots tools/i);
    expect($("computer-start")).toBeNull();
    await act(async () => $("computer-install-browser")!.click());
    expect(control.computer.installBrowser).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalled();
  });

  it("while it downloads: a bar that follows the bytes and how far it is, no button", async () => {
    info = noBrowser({ phase: "downloading", receivedBytes: 48_000_000, totalBytes: 132_091_593, failure: null });
    await render();
    expect($("computer-install")!.dataset.phase).toBe("downloading");
    expect($("computer-install-browser")).toBeNull();
    expect(host.querySelector('[role="progressbar"]')!.getAttribute("aria-valuenow")).toBe("36");
    expect($("computer-install-progress")!.textContent).toContain("48 of 132 MB");
  });

  it("while it unpacks: getting it ready", async () => {
    info = noBrowser({ phase: "unpacking", receivedBytes: 132_091_593, totalBytes: 132_091_593, failure: null });
    await render();
    expect($("computer-install-note")!.textContent).toBe("Getting the browser ready…");
    expect($("computer-install-note")!.getAttribute("role")).toBe("status");
  });

  it("a failed install says why and what to do, with Try again", async () => {
    info = noBrowser({ phase: "failed", receivedBytes: 0, totalBytes: 132_091_593, failure: { reason: "network", message: "The browser couldn't be downloaded.", next: "Check this computer's internet connection, then try again." } });
    await render();
    expect($("computer-install")!.dataset.phase).toBe("failed");
    expect($("computer-install-note")!.textContent).toBe("The browser couldn't be downloaded. Check this computer's internet connection, then try again.");
    expect($("computer-install-browser")!.textContent).toBe("Try again");
    await act(async () => $("computer-install-browser")!.click());
    expect(control.computer.installBrowser).toHaveBeenCalledTimes(1);
  });

  it("the launcher refuses the install: a toast says so", async () => {
    info = noBrowser({ phase: "idle", receivedBytes: 0, totalBytes: 132_091_593, failure: null });
    control.computer.installBrowser.mockImplementationOnce(async () => ({ ok: false, status: 403, error: "Only from the computer OpenBots runs on.", code: "local_only" }));
    await render();
    await act(async () => $("computer-install-browser")!.click());
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ type: "error", title: "Couldn't install the browser" }));
  });

  it("installed: the next status has no missing part, and the tab is idle", async () => {
    info = noBrowser({ phase: "ready", receivedBytes: 132_091_593, totalBytes: 132_091_593, failure: null });
    await render();
    expect($("computer-install-note")!.textContent).toBe("Getting the browser ready…");
    info = normalizeComputerInfo({ enabled: true });
    await render();
    expect(view().dataset.state).toBe("idle");
    expect(($("computer-start") as HTMLButtonElement).disabled).toBe(false);
  });

  it("on a phone the browser isn't installed: no button, install it from the computer", async () => {
    phone = true;
    scopes = ["read", "computer"];
    info = noBrowser({ phase: "idle", receivedBytes: 0, totalBytes: 132_091_593, failure: null });
    await render();
    expect(view().dataset.state).toBe("unready");
    expect($("computer-install-browser")).toBeNull();
    expect($("computer-idle-note")!.textContent).toBe("The browser isn't installed on Scout's computer yet. Install it from that computer.");
  });

  it("an older launcher that installs nothing: its sentence, as before", async () => {
    info = noBrowser(undefined);
    await render();
    expect(view().dataset.state).toBe("unready");
    expect($("computer-install-browser")).toBeNull();
  });

  it("a phone without the computer scope watches only", async () => {
    phone = true;
    info = normalizeComputerInfo({ enabled: true });
    await render();
    expect(($("computer-start") as HTMLButtonElement).disabled).toBe(true);
    expect($("computer-idle-note")!.textContent).toContain("This phone can watch but not take over.");
  });
});

describe("Open a browser", () => {
  it("starts it and hands it to you (today's Take over first); a failure says why where it was pressed", async () => {
    info = normalizeComputerInfo({ enabled: true });
    inputAnswer = async () => ({ ok: false, status: 502, error: "the computer didn't answer: The browser could not start: boom" });
    await render();
    await act(async () => $("computer-start")!.click());
    expect(control.computer.input).toHaveBeenCalledWith("scout", { type: "takeControl" });
    expect($("computer-idle-note")!.textContent).toBe("The browser could not start: boom");
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Couldn't take over" }));
  });

  it("a phone with the computer scope may open it", async () => {
    phone = true;
    scopes = ["read", "computer"];
    info = normalizeComputerInfo({ enabled: true });
    await render();
    expect(($("computer-start") as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("live", () => {
  it("the Bot has it: Take over goes through the stream; back, forward and reload wait for you; the address is shown, not typed", async () => {
    info = normalizeComputerInfo({ enabled: true, running: true, controller: "agent", url: "https://news.test/a", site: "news.test" });
    streamControl = "agent";
    await render();
    expect(view().dataset.state).toBe("live");
    expect($("computer-status")!.textContent).toBe("Open");
    expect($("computer-url")!.textContent).toBe("https://news.test/a");
    expect($("computer-address")).toBeNull();
    for (const label of ["Back", "Forward", "Reload"]) expect(host.querySelector<HTMLButtonElement>(`[aria-label=${label}]`)!.disabled).toBe(true);
    await act(async () => $("computer-take")!.click());
    expect(sent).toContainEqual({ type: "takeControl" });
    expect($("computer-take")!.dataset.state).toBe("taking");
  });

  it("you have it: Give back, the address field, and back / forward / reload go to the launcher", async () => {
    info = normalizeComputerInfo({ enabled: true, running: true, controller: "you", url: "https://news.test/a" });
    streamControl = "you";
    await render();
    expect($("computer-status")!.textContent).toBe("You have control");
    expect($("computer-caption")!.textContent).toBe("Scout waits until you give it back.");
    expect(($("computer-address") as HTMLInputElement).value).toBe("https://news.test/a");
    await act(async () => host.querySelector<HTMLButtonElement>("[aria-label=Forward]")!.click());
    expect(control.computer.input).toHaveBeenCalledWith("scout", { type: "forward" });
    await act(async () => host.querySelector<HTMLButtonElement>("[aria-label=Back]")!.click());
    expect(control.computer.input).toHaveBeenCalledWith("scout", { type: "back" });
    await act(async () => $("computer-release")!.click());
    expect(sent).toContainEqual({ type: "releaseControl" });
  });

  it("draws nothing under the Computer page (one live view at a time)", async () => {
    info = normalizeComputerInfo({ enabled: true, running: true });
    pathname = "/bots/scout/computer";
    await render();
    expect($("computer-tab-view")).toBeNull();
  });

  it("Full screen opens the Computer page", async () => {
    info = normalizeComputerInfo({ enabled: true, running: true });
    await render();
    await act(async () => $("computer-expand")!.click());
    expect(navigate).toHaveBeenCalledWith({ to: "/bots/$slug/computer", params: { slug: "scout" } });
  });

  it("Close closes the browser at once while the Bot is idle", async () => {
    info = normalizeComputerInfo({ enabled: true, running: true, controller: "agent" });
    await render();
    await act(async () => $("computer-close")!.click());
    expect(control.computer.input).toHaveBeenCalledWith("scout", { type: "closeBrowser" });
  });

  it("Close asks first while the Bot is busy in it", async () => {
    info = normalizeComputerInfo({ enabled: true, running: true, controller: "agent" });
    chatOutline = { pending: { approvals: [], questions: [] }, activity: { working: true } };
    await render();
    expect($("computer-status")!.textContent).toBe("Browsing");
    await act(async () => $("computer-close")!.click());
    expect(control.computer.input).not.toHaveBeenCalled();
    expect($("computer-close-ask")!.textContent).toBe("Close it? Scout is using it.");
    await act(async () => $("computer-close-confirm")!.click());
    expect(control.computer.input).toHaveBeenCalledWith("scout", { type: "closeBrowser" });
  });

  // In the 1440 panel the words were cut beside the pills ("You have con…", "Paused · n…",
  // the close question too). jsdom can't measure: what lets them read whole is that nothing cuts
  // them and no pill shares their line.
  it("the status words and the close question are whole, on a line of their own above the buttons", async () => {
    const whole = (testId: string) => {
      const words = $(testId)!;
      expect(words.className).not.toMatch(/\b(truncate|line-clamp-\d|whitespace-nowrap|text-ellipsis)\b/);
      expect(words.closest("[data-testid=computer-actions]")).toBeNull();
      const line = words.closest("[data-testid=computer-bar] > *")!;
      expect(line.querySelector("button")).toBeNull();
      expect(line.nextElementSibling?.getAttribute("data-testid")).toBe("computer-actions");
    };
    info = normalizeComputerInfo({ enabled: true, running: true, controller: "agent" });
    chatOutline = { pending: { approvals: [{ requestId: "r1", createdAt: "2026-12-11T10:00:00Z" }], questions: [] }, activity: { working: true } };
    await render();
    expect($("computer-status")!.textContent).toBe("Paused · needs you");
    whole("computer-status");
    expect($("computer-take")!.closest("[data-testid=computer-actions]")).not.toBeNull();
    await act(async () => $("computer-close")!.click());
    whole("computer-close-ask");
    expect($("computer-close-confirm")!.closest("[data-testid=computer-actions]")).not.toBeNull();
  });

  it("you have it: the words stay on their own line beside nothing, Give back under them", async () => {
    info = normalizeComputerInfo({ enabled: true, running: true, controller: "you" });
    streamControl = "you";
    await render();
    expect($("computer-status")!.textContent).toBe("You have control");
    expect($("computer-status")!.className).not.toMatch(/\btruncate\b/);
    expect($("computer-status")!.closest("[data-testid=computer-actions]")).toBeNull();
    expect($("computer-release")!.closest("[data-testid=computer-actions]")).not.toBeNull();
  });

  it("paused on a card: says so, with Open the card", async () => {
    info = normalizeComputerInfo({ enabled: true, running: true, controller: "agent" });
    chatOutline = { pending: { approvals: [{ requestId: "r1", createdAt: "2026-12-11T10:00:00Z" }], questions: [] }, activity: { working: false } };
    await render();
    expect($("computer-status")!.textContent).toBe("Paused · needs you");
    expect($("computer-open-card")).not.toBeNull();
  });
});

describe("its browser, a tap away", () => {
  it("tabs, sites it may use, sign-ins with Sign out, downloads: one row each, opening in place; none when empty", async () => {
    info = normalizeComputerInfo({
      enabled: true,
      running: true,
      controller: "you",
      signedIn: ["news.test"],
      downloads: [{ id: "g1", name: "report.pdf", size: 1200, state: "done" }],
      tabs: [
        { id: "bot", url: "https://news.test/", site: "news.test", bot: true, viewing: true },
        { id: "pop", url: "https://login.test/x", site: "login.test", title: "Sign in", viewing: false },
      ],
    });
    rules.view.rules = [{ id: "r1", kind: "browser-site", match: { site: "news.test" } }];
    await render();
    const rows = [...host.querySelectorAll<HTMLElement>("[data-piece]")].map((row) => row.dataset.piece);
    expect(rows).toEqual(["tabs", "sites", "signed-in", "downloads"]);
    expect($("computer-tabs")).toBeNull();
    await act(async () => $("computer-row-tabs")!.click());
    expect(host.querySelectorAll("[data-testid=computer-tab]").length).toBe(2);
    await act(async () => $("computer-tab-close")!.click());
    expect(control.computer.input).toHaveBeenCalledWith("scout", { type: "closeTab", tabId: "pop" });
    await act(async () => $("computer-row-downloads")!.click());
    expect($("computer-tabs")).toBeNull();
    await act(async () => $("computer-download-save")!.click());
    expect(control.computer.saveDownload).toHaveBeenCalledWith("scout", "g1");
    await act(async () => $("computer-row-signed-in")!.click());
    await act(async () => $("computer-sign-out")!.click());
    await act(async () => $("computer-sign-out-confirm")!.click());
    expect(control.computer.signOut).toHaveBeenCalledWith("scout", { forgetSites: false });
    await act(async () => $("computer-row-sites")!.click());
    await act(async () => $("computer-site-remove")!.click());
    expect(rules.revoke).toHaveBeenCalledWith("r1");
  });

  it("an empty browser has no group", async () => {
    info = normalizeComputerInfo({ enabled: true, running: true });
    await render();
    expect($("computer-its-browser")).toBeNull();
    expect($("computer-keep")).not.toBeNull();
  });
});
