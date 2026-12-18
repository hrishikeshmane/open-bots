// @vitest-environment jsdom
/**
 * Connect Claude in Settings: Claude Code's own terminal sign-in is behind the card's "Try another
 * way" from its first step (and the page moves on by itself once it is open), and "Sign in again"
 * runs the same launcher sign-in while the server still says signed in, then hands back.
 */
import { normalizeClaudeSetup, type ClaudeSetupState } from "@open-bots/bot-kit/control";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const launcher: { current: ClaudeSetupState } = { current: normalizeClaudeSetup({ installed: true }) };
const calls: Array<string> = [];
const recheck = vi.fn(async () => ({ ok: true }));
vi.mock("../../connection/control", () => ({
  useLauncherControl: () => ({}),
  launcherControlClient: () => ({
    claudeSetup: {
      get: async () => ({ ok: true, value: launcher.current }),
      install: async () => (calls.push("install"), { ok: true, value: launcher.current }),
      signIn: async () => (calls.push("sign-in"), { ok: true, value: launcher.current }),
      code: async (code: string) => (calls.push(`code:${code}`), { ok: true, value: launcher.current }),
      cancel: async () => (calls.push("cancel"), { ok: true, value: launcher.current }),
    },
  }),
}));
vi.mock("../connection/launcher", () => ({ recheck: (...args: Array<unknown>) => recheck(...(args as [])), setUpBots: vi.fn(async () => ({ ok: true })) }));
/** How this page signs in to Claude Code: a command to copy, or the desktop app's Terminal. */
const signInWay = vi.hoisted(() => ({ current: { kind: "copy" } as { kind: "copy" } | { kind: "terminal"; open: () => void } }));
vi.mock("../../lib/desktop", () => ({ providerSignIn: () => signInWay.current }));

const { ConnectClaude } = await import("./ConnectClaude");

const waiting = normalizeClaudeSetup({ installed: true, signIn: { phase: "waiting", url: "https://claude.ai/oauth/authorize?x=1", needsCode: true } });
const phase = (signIn: Record<string, unknown>) => normalizeClaudeSetup({ installed: true, signIn });

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  calls.length = 0;
  recheck.mockClear();
  launcher.current = normalizeClaudeSetup({ installed: true });
  signInWay.current = { kind: "copy" };
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const draw = (props: Record<string, unknown>) => act(async () => root.render(createElement(ConnectClaude, { environmentId: "env" as never, loginCommand: "claude", need: "sign-in", ...props } as never)));
const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid=${id}]`);
const step = () => q("connect-claude")?.getAttribute("data-step");

describe("Connect Claude's other way, in Settings", () => {
  it("is one tap away from the first step, not only after a failure", async () => {
    await draw({ otherWayAtOnce: true });
    expect(step()).toBe("start");
    expect(q("connect-claude-other-way")).not.toBeNull();
    // Setup's own card keeps its one button.
    await draw({});
    expect(q("connect-claude-other-way")).toBeNull();
  });

  it("names the terminal command once opened, and the page asks the server again by itself while it is", async () => {
    vi.useFakeTimers();
    await draw({ otherWayAtOnce: true });
    await act(async () => q("connect-claude-other-way")!.click());
    expect(q("connect-claude-other")?.textContent).toContain("then type /login");
    expect(q("connect-claude-other")?.textContent).toContain("claude");
    recheck.mockClear();
    await act(async () => void vi.advanceTimersByTime(12_500));
    expect(recheck).toHaveBeenCalled();
  });

  it("in the desktop app, says the Terminal window its button opens, not a command to run and /login to type", async () => {
    signInWay.current = { kind: "terminal", open: vi.fn() };
    await draw({ otherWayAtOnce: true });
    await act(async () => q("connect-claude-other-way")!.click());
    expect(q("connect-claude-other")?.textContent).toContain("Sign in to Claude Code in a Terminal window instead.");
    expect(q("connect-claude-other")?.textContent).not.toContain("type /login");
    expect(q("claude-sign-in")?.textContent).toBe("Sign in to Claude");
  });

  it("is there at once on the sign-in page in Settings (setup waits a while first)", async () => {
    launcher.current = waiting;
    await draw({ otherWayAtOnce: true });
    expect(step()).toBe("browser");
    expect(q("connect-claude-other-way")).not.toBeNull();
  });
});

describe("Sign in again, while the server still says signed in", () => {
  it("starts the launcher's sign-in once, in the tab the click opened, and shows its page", async () => {
    const tab = { closed: false, opener: {}, location: { href: "" }, close: vi.fn() } as unknown as Window;
    launcher.current = waiting;
    const onDone = vi.fn();
    await draw({ need: "ready", again: { tab, onDone } });
    await draw({ need: "ready", again: { tab, onDone } });
    expect(calls).toEqual(["sign-in"]);
    expect(step()).toBe("browser");
    expect(tab.location.href).toBe("https://claude.ai/oauth/authorize?x=1");
    expect(q("connect-claude-title")?.textContent ?? host.querySelector("h1")?.textContent).toContain("again");
    expect(onDone).not.toHaveBeenCalled();
  });

  it("hands back, signed in, once the launcher confirms the new sign-in", async () => {
    launcher.current = waiting;
    const onDone = vi.fn();
    await draw({ need: "ready", again: { tab: null, onDone } });
    expect(onDone).not.toHaveBeenCalled();
    launcher.current = phase({ phase: "connected" });
    // The code sent: the launcher's answer is the confirmed sign-in.
    const input = q("connect-claude-code") as HTMLInputElement;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "qa-good-1");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => q("connect-claude-code-send")!.click());
    expect(calls).toContain("code:qa-good-1");
    expect(onDone).toHaveBeenCalledWith(true);
  });

  it("does not hand back on a 'connected' left from an earlier sign-in", async () => {
    launcher.current = phase({ phase: "connected" });
    const onDone = vi.fn();
    await draw({ need: "ready", again: { tab: null, onDone } });
    expect(onDone).not.toHaveBeenCalled();
  });

  it("hands back, not signed in again, when it is cancelled", async () => {
    launcher.current = waiting;
    const onDone = vi.fn();
    await draw({ need: "ready", again: { tab: null, onDone } });
    launcher.current = phase({ phase: "cancelled", failure: { reason: "cancelled", message: "Signing in stopped.", next: "Try again when you're ready." } });
    await act(async () => q("connect-claude-cancel")!.click());
    expect(calls).toContain("cancel");
    expect(onDone).toHaveBeenCalledWith(false);
  });
});

describe("the code field, once the sign-in page is open", () => {
  it("takes the focus the pressed button took with it, so the code can be pasted at once", async () => {
    launcher.current = waiting;
    (document.activeElement as HTMLElement | null)?.blur();
    await draw({ need: "ready", again: { tab: null, onDone: vi.fn() } });
    expect(step()).toBe("browser");
    expect(document.activeElement?.getAttribute("data-testid")).toBe("connect-claude-code");
  });

  it("never takes it from something that holds it", async () => {
    const other = document.createElement("button");
    document.body.append(other);
    other.focus();
    launcher.current = waiting;
    await draw({ need: "ready", again: { tab: null, onDone: vi.fn() } });
    expect(step()).toBe("browser");
    expect(document.activeElement).toBe(other);
    other.remove();
  });
});
