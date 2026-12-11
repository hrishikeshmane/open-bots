// @vitest-environment jsdom
/**
 * The account menu (shell design §6) and the Pair a phone dialog it opens. The menu: a head with
 * you as the person and the computer as the subtitle, then Usage, Pair a phone, Help, Settings and
 * Disconnect; Pair a phone is hidden for a phone's own token. The dialog: a code at once while
 * remote access is on, a new one a minute before it runs out, "{label} is connected." once a phone
 * pairs, the way to Settings › Computer while it is off, NEEDS_CONTROLS without the launcher's
 * controls, and a failed code's error with Try again. The launcher's topics and client are stubbed.
 */
import type { DeviceCode, DeviceView } from "@open-bots/bot-kit/control";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

type Topic = { readonly status: "ready"; readonly value: unknown } | { readonly status: "loading" } | { readonly status: "no-control" };
const state = {
  phone: false,
  mode: "desktop" as "desktop" | "phone",
  control: true,
  topics: new Map<string, Topic>(),
};
const topicListeners = new Set<() => void>();
const setTopic = (name: string, topic: Topic) => {
  state.topics.set(name, topic);
  for (const listener of topicListeners) listener();
};
const CONTROL = { environmentId: "env", device: false };
const PHONE_CONTROL = { environmentId: "env", device: true };
const LOADING = { status: "loading" } as const;
const NO_CONTROL = { status: "no-control" } as const;
const mints: Array<DeviceCode | { readonly error: string }> = [];
const codeCalls = { count: 0 };
const navigations: Array<unknown> = [];

vi.mock("../../connection/control", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useIsPhoneCredential: () => state.phone,
  useLauncherControl: () => (state.control ? (state.phone ? PHONE_CONTROL : CONTROL) : null),
  launcherControlClient: (control: unknown) =>
    control === null
      ? null
      : {
          devices: {
            code: async () => {
              codeCalls.count += 1;
              const next = mints.shift() ?? { error: "No code left in the test." };
              return "error" in next ? { ok: false, error: next.error, status: 500 } : { ok: true, value: next };
            },
          },
        },
}));
vi.mock("../../connection/launcherTopics", () => ({ remoteTopic: "remote", devicesTopic: "devices", remoteSetupTopic: "setup" }));
vi.mock("../../connection/launcherEvents", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    applyTopic: () => {},
    useLauncherTopic: (family: string, _arg: unknown, control: unknown) =>
      useSyncExternalStore(
        (listener) => {
          topicListeners.add(listener);
          return () => topicListeners.delete(listener);
        },
        () => (control === null ? NO_CONTROL : (state.topics.get(family) ?? LOADING)),
      ),
  };
});
vi.mock("./usePlan", () => ({ usePlan: () => ({ meter: { account: { plan: "Max" }, window: { id: "w", usedPercent: 38, resetsAt: new Date(Date.now() + 3 * 86_400_000).toISOString(), kind: "weekly", label: "Weekly" }, windows: [] }, fallback: null }) }));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: state.mode, sidebarForm: "open" }) }));
vi.mock("../connection/health", () => ({
  useActiveServer: () => ({ environment: { environmentId: "env", label: "my-laptop.tail1234.ts.net", httpBaseUrl: "http://127.0.0.1:4773" }, health: { state: "connected", label: "Connected" } }),
  shortHostLabel: (label: string) => label.split(".")[0],
  hostInitials: () => "ML",
}));
vi.mock("../../lib/owner", () => ({ useOwnerName: () => ({ name: "Ada Lovelace", status: "ready" }), ownerDisplayName: (name: string | null) => name ?? "my-laptop", ownerInitials: () => "AL" }));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Link: ({ to: _to, hash: _hash, ...props }: Record<string, unknown>) => createElement("a", props),
  useNavigate: () => async (to: unknown) => navigations.push(to),
}));
vi.mock("../settings/useRegistry", () => ({ useRegistry: () => null }));
vi.mock("../../connection/client", () => ({ t3: {} }));
vi.mock("../onboarding/useReadiness", () => ({ useReadiness: () => ({ report: { ready: true, checks: [] }, environment: null }) }));

const { Menu, MenuTrigger } = await import("@open-bots/bot-ui/components/menu");
const { AccountMenuPopup } = await import("./AccountMenu");
const { AccountSheetButton } = await import("./AccountSheet");
const { PairPhoneDialog, RENEW_BEFORE_MS } = await import("./PairPhoneDialog");
const { NEEDS_CONTROLS } = await import("../settings/rows");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const remoteOn = { status: "ready", value: { state: "on", owner: "ada@example.com", urls: { web: "https://box", server: "https://box", launcher: "https://box" }, turnOn: { state: "done" } } } as const;
const remoteOff = { status: "ready", value: { state: "off", owner: null, urls: null, turnOn: { state: "idle" } } } as const;
const noPhones = { status: "ready", value: { devices: [], openCodes: 0 } } as const;
const code = (id: string, letters: string, minutes = 10): DeviceCode => ({ id, code: letters, expiresAt: new Date(Date.now() + minutes * 60_000).toISOString(), link: `https://box/pair/phone#code=${letters}` });
const phoneDevice = (codeId: string): DeviceView => {
  const at = new Date().toISOString();
  return { id: "dev_1", label: "Ada's Pixel", createdAt: at, lastSeenAt: at, origin: null, scopes: [], renewedAt: null, codeId };
};

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.useRealTimers();
  Object.assign(state, { phone: false, mode: "desktop", control: true });
  state.topics.clear();
  mints.length = 0;
  codeCalls.count = 0;
  navigations.length = 0;
  document.body.innerHTML = "";
});
async function render(element: ReactElement) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(element));
  return host;
}
const settle = (ms = 50) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
const q = <E extends Element = HTMLElement>(selector: string) => document.querySelector<E & HTMLElement>(selector);

function MenuHarness() {
  return createElement(
    Menu,
    null,
    createElement(MenuTrigger, { "aria-label": "Account", id: "account-button" }, "Face"),
    createElement(AccountMenuPopup, { environmentId: "env" as never, onForget: () => {}, sections: [], side: "top" }),
  );
}
async function openMenu() {
  const view = await render(createElement(MenuHarness));
  await act(async () => view.querySelector<HTMLButtonElement>("#account-button")!.click());
  return q("[data-testid=account-popover]")!;
}
const rowTexts = (popup: Element) => [...popup.querySelectorAll("[data-slot=menu-item], [data-slot=menu-sub-trigger]")].map((row) => row.textContent?.replace(/^Settings.*$/, "Settings"));

describe("the account menu", () => {
  it("opens with you and the computer, then Usage, Pair a phone, Help, Settings and Disconnect", async () => {
    const popup = await openMenu();
    expect(popup.className).toContain("w-[16.25rem]");
    const name = [...popup.querySelectorAll("p")].map((line) => [line.textContent, line.getAttribute("title")]);
    expect(name).toEqual([
      ["Ada Lovelace", "Ada Lovelace"],
      ["OpenBots on my-laptop", "OpenBots on my-laptop"],
    ]);
    expect(rowTexts(popup)).toEqual(["Usage38% used", "Pair a phone", "Help", "Settings", "Disconnect this browser"]);
    const ids = [...popup.querySelectorAll("[data-testid]")].map((row) => row.getAttribute("data-testid")).filter((id) => id?.startsWith("account-"));
    expect(ids).toEqual(["account-usage", "account-pair-phone", "account-support", "account-settings", "account-forget"]);
  });

  it("has no Pair a phone for a phone's own token", async () => {
    state.phone = true;
    const popup = await openMenu();
    expect(rowTexts(popup)).toEqual(["Usage38% used", "Help", "Settings", "Disconnect this browser"]);
  });

  it("holds Keyboard shortcuts and About OpenBots with the version under Help", async () => {
    const popup = await openMenu();
    await act(async () => popup.querySelector<HTMLElement>("[data-testid=account-support]")!.click());
    await settle();
    const about = q("[data-testid=account-version]")!;
    expect(about.textContent).toMatch(/^About OpenBots\d+\.\d+\.\d+\S*$/);
    expect(q("[data-testid=help-shortcuts]")?.textContent).toBe("Keyboard shortcuts?");
  });

  it("opens Pair a phone right here, which makes a code at once while remote access is on", async () => {
    setTopic("remote", remoteOn);
    setTopic("devices", noPhones);
    mints.push(code("c1", "ABCD-EFGH-JKLM"));
    const popup = await openMenu();
    await act(async () => popup.querySelector<HTMLElement>("[data-testid=account-pair-phone]")!.click());
    await settle();
    expect(q("[data-testid=account-popover]")).toBeNull();
    const dialog = q("[data-testid=pair-phone-dialog]")!;
    expect(dialog.querySelector("[data-slot=dialog-title]")?.textContent).toBe("Pair a phone");
    expect(dialog.querySelector("[data-testid=add-phone-code]")?.textContent).toBe("ABCD-EFGH-JKLM");
    expect(codeCalls.count).toBe(1);
    expect(navigations).toEqual([]);
  });
});

describe("the Pair a phone dialog", () => {
  it("makes a new code a minute before the open one runs out, and names the phone that used either", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    setTopic("remote", remoteOn);
    setTopic("devices", noPhones);
    mints.push(code("c1", "AAAA-AAAA-AAAA"), code("c2", "BBBB-BBBB-BBBB"));
    await render(createElement(PairPhoneDialog, { onOpenChange: () => {}, open: true }));
    await act(async () => vi.advanceTimersByTimeAsync(50));
    expect(q("[data-testid=add-phone-code]")?.textContent).toBe("AAAA-AAAA-AAAA");
    await act(async () => vi.advanceTimersByTimeAsync(10 * 60_000 - RENEW_BEFORE_MS - 1_000));
    expect(codeCalls.count).toBe(1);
    await act(async () => vi.advanceTimersByTimeAsync(2_000));
    expect(codeCalls.count).toBe(2);
    expect(q("[data-testid=add-phone-code]")?.textContent).toBe("BBBB-BBBB-BBBB");
    // The phone scanned the first QR just before it was renewed: it still counts.
    await act(async () => setTopic("devices", { status: "ready", value: { devices: [phoneDevice("c1")], openCodes: 1 } }));
    expect(q("[data-testid=pair-phone-connected]")?.textContent).toBe("Ada's Pixel is connected.");
    expect(q("[data-testid=add-phone-panel]")).toBeNull();
    expect(q("[data-testid=pair-phone-finish]")?.textContent).toBe("Done");
  });

  it("ignores a phone another code paired", async () => {
    setTopic("remote", remoteOn);
    setTopic("devices", noPhones);
    mints.push(code("c1", "AAAA-AAAA-AAAA"));
    await render(createElement(PairPhoneDialog, { onOpenChange: () => {}, open: true }));
    await settle();
    await act(async () => setTopic("devices", { status: "ready", value: { devices: [phoneDevice("someone-else")], openCodes: 1 } }));
    expect(q("[data-testid=pair-phone-connected]")).toBeNull();
    expect(q("[data-testid=add-phone-code]")?.textContent).toBe("AAAA-AAAA-AAAA");
  });

  it("says remote access is off and takes you to Settings › Computer, closing itself; once it is on, a code", async () => {
    setTopic("remote", remoteOff);
    setTopic("devices", noPhones);
    const changes: Array<boolean> = [];
    await render(createElement(PairPhoneDialog, { onOpenChange: (open: boolean) => changes.push(open), open: true }));
    await settle();
    expect(q("[data-testid=pair-phone-remote-off]")?.textContent).toContain("remote access, which is off.");
    expect(codeCalls.count).toBe(0);
    await act(async () => q("[data-testid=pair-phone-settings]")!.click());
    expect(navigations).toEqual([{ to: "/settings", hash: "devices" }]);
    expect(changes).toEqual([false]);
    mints.push(code("c1", "AAAA-AAAA-AAAA"));
    await act(async () => setTopic("remote", remoteOn));
    await settle();
    expect(q("[data-testid=add-phone-code]")?.textContent).toBe("AAAA-AAAA-AAAA");
  });

  it("says remote access is turning on while it does", async () => {
    setTopic("remote", { status: "ready", value: { state: "off", owner: null, urls: null, turnOn: { state: "running", phase: "serve" } } });
    await render(createElement(PairPhoneDialog, { onOpenChange: () => {}, open: true }));
    await settle();
    expect(q("[data-testid=pair-phone-remote-off]")?.textContent).toContain("Remote access is turning on.");
    expect(q("[data-testid=pair-phone-settings]")?.textContent).toBe("Open Settings › Computer");
  });

  it("says the browser needs connecting again without the launcher's controls", async () => {
    state.control = false;
    await render(createElement(PairPhoneDialog, { onOpenChange: () => {}, open: true }));
    await settle();
    expect(q("[data-testid=pair-phone-no-control]")?.textContent).toBe(NEEDS_CONTROLS);
    expect(codeCalls.count).toBe(0);
  });

  it("shows a failed code's error, and Try again makes one", async () => {
    setTopic("remote", remoteOn);
    setTopic("devices", noPhones);
    mints.push({ error: "Remote access is off." }, code("c2", "BBBB-BBBB-BBBB"));
    await render(createElement(PairPhoneDialog, { onOpenChange: () => {}, open: true }));
    await settle();
    expect(q("[data-testid=pair-phone-failed-error]")?.textContent).toBe("Remote access is off.");
    expect(codeCalls.count).toBe(1);
    await act(async () => q("[data-testid=pair-phone-retry]")!.click());
    await settle();
    expect(q("[data-testid=add-phone-code]")?.textContent).toBe("BBBB-BBBB-BBBB");
  });

  it("drops the code when it closes, and makes a fresh one when it opens again", async () => {
    setTopic("remote", remoteOn);
    setTopic("devices", noPhones);
    mints.push(code("c1", "AAAA-AAAA-AAAA"), code("c2", "BBBB-BBBB-BBBB"));
    await render(createElement(PairPhoneDialog, { onOpenChange: () => {}, open: true }));
    await settle();
    expect(q("[data-testid=add-phone-code]")?.textContent).toBe("AAAA-AAAA-AAAA");
    await act(async () => root!.render(createElement(PairPhoneDialog, { onOpenChange: () => {}, open: false })));
    await settle(400);
    expect(q("[data-testid=pair-phone-dialog]")).toBeNull();
    await act(async () => root!.render(createElement(PairPhoneDialog, { onOpenChange: () => {}, open: true })));
    await settle();
    expect(q("[data-testid=add-phone-code]")?.textContent).toBe("BBBB-BBBB-BBBB");
  });
});

describe("the phone's account sheet", () => {
  it("lists Pair a phone among the menu's rows, closes, then opens the pairing sheet", async () => {
    state.mode = "phone";
    setTopic("remote", remoteOn);
    setTopic("devices", noPhones);
    mints.push(code("c1", "ABCD-EFGH-JKLM"));
    const view = await render(createElement(AccountSheetButton, { mode: "phone" }));
    await act(async () => view.querySelector<HTMLButtonElement>("[data-testid=account-sheet-button]")!.click());
    const sheet = q("[data-testid=account-sheet]")!;
    expect(sheet.textContent).toContain("OpenBots on my-laptop");
    const ids = [...sheet.querySelectorAll("[data-testid=account-sheet-rows] a, [data-testid=account-sheet-rows] button")].map((row) => row.getAttribute("data-testid"));
    expect(ids).toEqual(["account-usage", "account-pair-phone", "account-version", "account-settings", "account-forget"]);
    await act(async () => q("[data-testid=account-pair-phone]")!.click());
    await settle(500);
    expect(q("[data-testid=account-sheet]")).toBeNull();
    const pairing = q("[data-testid=pair-phone-dialog]")!;
    expect(pairing.getAttribute("data-slot")).toBe("drawer-popup");
    expect(pairing.querySelector("[data-testid=add-phone-code]")?.textContent).toBe("ABCD-EFGH-JKLM");
  });
});
