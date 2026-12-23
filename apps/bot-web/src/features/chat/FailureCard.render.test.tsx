// @vitest-environment jsdom
/**
 * A failed reply's card shows the one thing to tap for its action (chat-feel item 3): Sign in and
 * See usage open their Settings rows, Try again retries, and nothing competes with it.
 */
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, hash, search, ...rest }: { to: string; hash?: string; search?: { row?: string }; [key: string]: unknown }) => createElement("a", { ...rest, href: `${to}${search?.row ? `?row=${search.row}` : ""}${hash ? `#${hash}` : ""}` }),
}));

const { FailureCard } = await import("./FailureCard");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type ErrorRow = Extract<BotFeedRow, { kind: "error" }>;
const row = (action: ErrorRow["action"], canRetry: boolean): ErrorRow => ({
  kind: "error",
  key: "error:e1",
  runId: "r1",
  title: "A title",
  message: "One sentence.",
  failureClass: "provider_error",
  resetAt: null,
  canRetry,
  details: null,
  action,
  model: null,
  header: null,
  continues: true,
});

async function mount(next: ErrorRow, onRetry: () => void | Promise<void> = () => {}, signInRow?: "claude" | "codex", settled?: boolean) {
  const element = document.createElement("div");
  document.body.append(element);
  const root = createRoot(element);
  await act(async () => root.render(createElement(FailureCard, { modelSwitch: null, onRetry, row: next, signInRow, settled })));
  const buttons = [...element.querySelectorAll<HTMLElement>("button, a")];
  return { element, buttons, labels: buttons.map((button) => button.textContent?.trim()), unmount: () => act(async () => root.unmount()) };
}

describe("the failure card's one action", () => {
  it("sign in: Sign in opens the providers, Try again stays a quiet second tap", async () => {
    const card = await mount(row("sign-in", true));
    expect(card.element.querySelector("[data-testid=error-card]")?.getAttribute("data-action")).toBe("sign-in");
    expect(card.labels).toEqual(["Try again", "Sign in"]);
    const signIn = card.element.querySelector("[data-testid=error-sign-in]");
    expect(signIn?.getAttribute("href")).toBe("/settings?row=providers#usage");
    expect(signIn?.getAttribute("data-tone")).toBe("primary");
    expect(card.element.querySelector("[data-testid=error-retry]")?.getAttribute("data-tone")).toBe("ghost");
    await card.unmount();
  });

  it("sign in: lands on the chat's own provider's row (where Claude's Sign in again is), not the list's top", async () => {
    const claude = await mount(row("sign-in", true), () => {}, "claude");
    expect(claude.element.querySelector("[data-testid=error-sign-in]")?.getAttribute("href")).toBe("/settings?row=claude#usage");
    await claude.unmount();
    const codex = await mount(row("sign-in", true), () => {}, "codex");
    expect(codex.element.querySelector("[data-testid=error-sign-in]")?.getAttribute("href")).toBe("/settings?row=codex#usage");
    await codex.unmount();
  });

  it("a settled card is history: its words stay, Try again and Sign in go", async () => {
    const card = await mount(row("sign-in", true), () => {}, "claude", true);
    expect(card.labels).toEqual([]);
    expect(card.element.textContent).toContain("One sentence.");
    await card.unmount();
    const retry = await mount(row("retry", true), () => {}, undefined, true);
    expect(retry.labels).toEqual([]);
    await retry.unmount();
  });

  it("see usage: the plan's usage, never a retry", async () => {
    const card = await mount(row("see-usage", false));
    expect(card.labels).toEqual(["See usage"]);
    expect(card.element.querySelector("[data-testid=error-see-usage]")?.getAttribute("href")).toBe("/settings#plan-usage");
    await card.unmount();
  });

  it("try again and a dropped connection: Try again, the primary", async () => {
    for (const action of ["retry", "check-connection"] as const) {
      const onRetry = vi.fn();
      const card = await mount(row(action, true), onRetry);
      expect(card.labels, action).toEqual(["Try again"]);
      await act(async () => card.buttons[0]!.click());
      expect(onRetry).toHaveBeenCalledOnce();
      await card.unmount();
    }
  });

  it("is busy while its try is on its way: a second press does nothing", async () => {
    let done: () => void = () => undefined;
    const onRetry = vi.fn(() => new Promise<void>((resolve) => void (done = resolve)));
    const card = await mount(row("retry", true), onRetry);
    await act(async () => card.buttons[0]!.click());
    expect(card.buttons[0]!.getAttribute("aria-busy")).toBe("true");
    await act(async () => card.buttons[0]!.click());
    expect(onRetry).toHaveBeenCalledOnce();
    await act(async () => done());
    expect(card.buttons[0]!.getAttribute("aria-busy")).toBeNull();
    await card.unmount();
  });

  it("nothing to press when no action helps, whatever a retry could do", async () => {
    const card = await mount(row(null, true));
    expect(card.labels).toEqual([]);
    expect(card.element.textContent).toContain("One sentence.");
    await card.unmount();
  });
});
