// @vitest-environment jsdom
/**
 * A run whose model isn't available on this account (fresh-install QA FI-02/FI-12): plain words,
 * the raw error folded, one click to a model that ran here, and Try again only once the chat is on
 * another model.
 */
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

import { ModelUnavailableCard, type ModelSwitchAction } from "./ModelSwitch";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const row: Extract<BotFeedRow, { kind: "error" }> = {
  kind: "error",
  key: "error:e1",
  runId: "r1",
  title: "This model isn't available on your account",
  message: "It couldn't reply on this model: your provider doesn't offer it here. Pick another one.",
  failureClass: "provider_error",
  resetAt: null,
  canRetry: true,
  details: "API Error (claude-haiku-4-5): 400 The provided model identifier is invalid..",
  cause: "model-unavailable",
  model: "claude-haiku-4-5",
  header: null,
  continues: true,
};

const names: Record<string, string> = { "claude-haiku-4-5": "Claude Haiku 4.5", "claude-haiku-5-5": "Claude Haiku 5.5" };

function mount(action: ModelSwitchAction, onRetry = () => {}) {
  const element = document.createElement("div");
  document.body.append(element);
  const root = createRoot(element);
  const render = (next: ModelSwitchAction) => act(async () => root.render(createElement(ModelUnavailableCard, { action: next, onRetry, row })));
  return { element, render, ready: render(action), unmount: () => act(async () => root.unmount()) };
}

const button = (element: HTMLElement, testId: string) => element.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`);

describe("the model-unavailable card", () => {
  it("names the model, folds the raw error, and switches in one click to one that ran here", async () => {
    const onSwitch = vi.fn(async () => null);
    const action: ModelSwitchAction = { current: "claude-haiku-4-5", nameOf: (slug) => names[slug] ?? slug, target: { slug: "claude-haiku-5-5", name: "Claude Haiku 5.5", proven: true }, onSwitch, botSlug: null, botModel: null, botName: "Chief" };
    const card = mount(action);
    await card.ready;
    const text = card.element.textContent ?? "";
    expect(text).toContain("This model isn't available on your account");
    expect(text).toContain("Chief couldn't reply on Claude Haiku 4.5: your provider doesn't offer it on this account. Claude Haiku 5.5 has worked here.");
    expect(button(card.element, "model-switch")?.textContent).toBe("Switch to Claude Haiku 5.5");
    // The raw error stays folded until asked for; never a Try again on the same model.
    expect(text).not.toContain("model identifier is invalid");
    expect(button(card.element, "model-retry")).toBeNull();
    await act(async () => button(card.element, "error-details-toggle")!.click());
    expect(card.element.querySelector('[data-testid="error-details"]')?.textContent).toBe(row.details);
    await act(async () => button(card.element, "model-switch")!.click());
    expect(onSwitch).toHaveBeenCalledWith("claude-haiku-5-5");
    // Once the chat runs on the other model: Try again, and no switch.
    const onRetry = vi.fn();
    const after = mount({ ...action, current: "claude-haiku-5-5" }, onRetry);
    await after.ready;
    expect(after.element.textContent).toContain("Chief couldn't reply on Claude Haiku 4.5. It's on Claude Haiku 5.5 now: try again.");
    expect(button(after.element, "model-switch")).toBeNull();
    await act(async () => button(after.element, "model-retry")!.click());
    expect(onRetry).toHaveBeenCalledTimes(1);
    await card.unmount();
    await after.unmount();
  });

  it("says when the switch target hasn't run here, shows a failed switch, and has no target to offer when nothing else is listed", async () => {
    const onSwitch = vi.fn(async () => "Couldn't move it: offline");
    const card = mount({ current: "claude-haiku-4-5", nameOf: (slug) => names[slug] ?? slug, target: { slug: "claude-haiku-5-5", name: "Claude Haiku 5.5", proven: false }, onSwitch, botSlug: null, botModel: null });
    await card.ready;
    // Not run here: offered, but nothing claims it works.
    expect(card.element.textContent).toContain("It couldn't reply on Claude Haiku 4.5: your provider doesn't offer it on this account.");
    expect(card.element.textContent).not.toContain("has worked here");
    await act(async () => button(card.element, "model-switch")!.click());
    expect(card.element.querySelector('[role="alert"] [role="alert"]')?.textContent ?? card.element.textContent).toContain("Couldn't move it: offline");
    const none = mount({ current: "claude-haiku-4-5", nameOf: (slug) => names[slug] ?? slug, target: null, onSwitch, botSlug: null, botModel: null });
    await none.ready;
    expect(none.element.textContent).toContain("Pick another model below.");
    expect(button(none.element, "model-switch")).toBeNull();
    await card.unmount();
    await none.unmount();
  });
  it("keeps Switch after a failed or partial move: the thread moved, the Bot (its routines) didn't (review follow-up)", async () => {
    // The home thread is on 5.5 already, but BotState (written after the routines) still says 4.5.
    const onSwitch = vi.fn(async () => "Couldn't move it: the routine Morning scan no longer exists.");
    const partial: ModelSwitchAction = {
      current: "claude-haiku-5-5",
      nameOf: (slug) => names[slug] ?? slug,
      target: { slug: "claude-haiku-5-5", name: "Claude Haiku 5.5", proven: true },
      onSwitch,
      botSlug: null,
      botModel: "claude-haiku-4-5",
    };
    const card = mount(partial);
    await card.ready;
    expect(card.element.textContent).not.toContain("now: try again");
    expect(button(card.element, "model-switch")).not.toBeNull();
    expect(button(card.element, "model-retry")).toBeNull();
    // A switch that fails keeps it, even once the stored model reads as moved.
    await act(async () => button(card.element, "model-switch")!.click());
    await card.render({ ...partial, botModel: "claude-haiku-5-5" });
    expect(card.element.textContent).toContain("the routine Morning scan no longer exists");
    expect(button(card.element, "model-switch")).not.toBeNull();
    // Moved everywhere (a switch that went through): Try again.
    onSwitch.mockResolvedValueOnce(null as never);
    await act(async () => button(card.element, "model-switch")!.click());
    expect(button(card.element, "model-switch")).toBeNull();
    expect(button(card.element, "model-retry")).not.toBeNull();
    await card.unmount();
  });

  // Codex runs its own compaction on the chat's previous model before a turn, so a chat whose model
  // was refused can't move to another one (review of fix-codex-modelnotfound): a fresh chat instead.
  it("on Codex, starts fresh on the model that worked instead of switching, and never offers Try again", async () => {
    const codexNames: Record<string, string> = { "gpt-6.1-sol": "GPT-6.1-Sol", "gpt-5.5": "GPT-5.5" };
    const codexRow = { ...row, model: "gpt-6.1-sol", details: "The model `gpt-6.1-sol` does not exist or you do not have access to it." };
    const onSwitch = vi.fn(async () => null);
    const onStartFresh = vi.fn(async () => null);
    const action: ModelSwitchAction = { current: "gpt-6.1-sol", nameOf: (slug) => codexNames[slug] ?? slug, target: { slug: "gpt-5.5", name: "GPT-5.5", proven: true }, onSwitch, onStartFresh, botSlug: null, botModel: "gpt-6.1-sol", botName: "Honest Codex" };
    const element = document.createElement("div");
    document.body.append(element);
    const root = createRoot(element);
    const show = (next: ModelSwitchAction) => act(async () => root.render(createElement(ModelUnavailableCard, { action: next, onRetry: () => {}, row: codexRow })));
    await show(action);
    expect(element.textContent).toContain("Honest Codex couldn't reply on GPT-6.1-Sol: your provider doesn't offer it on this account. GPT-5.5 has worked here. This chat can't change models, so start a fresh one.");
    expect(button(element, "model-start-fresh")?.textContent).toBe("Start fresh on GPT-5.5");
    expect(button(element, "model-switch")).toBeNull();
    await act(async () => button(element, "model-start-fresh")!.click());
    expect(onStartFresh).toHaveBeenCalledWith("gpt-5.5");
    expect(onSwitch).not.toHaveBeenCalled();
    // Moved elsewhere already (the edit page): still a fresh chat on that model, never Try again here.
    await show({ ...action, current: "gpt-5.5", botModel: "gpt-5.5" });
    expect(element.textContent).toContain("Honest Codex couldn't reply on GPT-6.1-Sol, and this chat can't change models: start a fresh one on GPT-5.5.");
    expect(button(element, "model-start-fresh")?.textContent).toBe("Start fresh on GPT-5.5");
    expect(button(element, "model-retry")).toBeNull();
    // A fresh start that failed says why, and stays offered.
    onStartFresh.mockResolvedValueOnce("Couldn't start a chat: offline" as never);
    await act(async () => button(element, "model-start-fresh")!.click());
    expect(element.textContent).toContain("Couldn't start a chat: offline");
    expect(button(element, "model-start-fresh")).not.toBeNull();
    await act(async () => root.unmount());
  });
});
