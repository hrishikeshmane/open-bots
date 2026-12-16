// @vitest-environment jsdom
/**
 * The Fallback row's picker (docs/design/fallback.md): None until the owner picks; the Bot's own
 * model is never offered; a pick saves a one-model list; "No fallback" turns it off.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(HTMLElement.prototype as { getAnimations?: () => Animation[] }).getAnimations ??= () => [];
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("../../lib/desktop", () => ({ providerSignIn: () => ({ kind: "none" }) }));
vi.mock("../settings/sections", () => ({ settingsLink: () => ({ to: "/settings" }) }));
const CHOICES = [
  { instanceId: "claude-bots", driver: "claudeAgent", label: "Claude", models: [{ slug: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" }, { slug: "claude-opus-5-5", name: "Claude Opus 5.5" }] },
  { instanceId: "codex-bots", driver: "codex", label: "Codex", models: [{ slug: "gpt-5.5", name: "GPT-5.5" }] },
];
vi.mock("./providers", () => ({
  useBotProviderChoices: () => ({ choices: CHOICES, withStartingEffort: (model: unknown) => model }),
  pickerGroups: () => CHOICES.map((choice) => ({ kind: "ready", key: choice.instanceId, instanceId: choice.instanceId, driver: choice.driver, label: choice.label, state: "signed in", models: choice.models })),
  providerName: (_driver: string, label: string) => label,
  signInTarget: () => ({ kind: "settings" }),
}));

const { BotFallbackPicker, withoutOwnModel } = await import("./BotFallbackPicker");

const OWN = { instanceId: "claude-bots", model: "claude-sonnet-5-5" };
let root: Root | null = null;
let host: HTMLDivElement;
const settle = async () => {
  for (let i = 0; i < 3; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
};
const pill = () => document.querySelector<HTMLElement>("[data-testid=bot-fallback]");

async function mount(value: Parameters<typeof BotFallbackPicker>[0]["value"], onChange = vi.fn()) {
  root = createRoot(host);
  await act(async () => root!.render(createElement(BotFallbackPicker, { environmentId: "env" as never, botName: "Scout", own: OWN, value, onChange })));
  await settle();
  return onChange;
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  host.remove();
  document.body.innerHTML = "";
});

describe("BotFallbackPicker", () => {
  it("never offers the Bot's own model", () => {
    const groups = withoutOwnModel(
      CHOICES.map((choice) => ({ kind: "ready" as const, key: choice.instanceId, instanceId: choice.instanceId, driver: choice.driver, label: choice.label, state: "", models: choice.models })),
      OWN,
    );
    expect(groups.flatMap((group) => (group.kind === "ready" ? group.models.map((model) => `${group.instanceId}/${model.slug}`) : []))).toEqual(["claude-bots/claude-opus-5-5", "codex-bots/gpt-5.5"]);
    // A provider whose only model is the Bot's own is left out.
    expect(withoutOwnModel([{ kind: "ready", key: "x", instanceId: "claude-bots", driver: "claudeAgent", label: "Claude", state: "", models: [{ slug: "claude-sonnet-5-5", name: "S" }] }], OWN)).toEqual([]);
  });

  it("reads None until a model is picked, then the model's name", async () => {
    await mount({ kind: "none" });
    expect(pill()?.textContent).toBe("None");
    // Read alone (Tab lands on it), it says what it is (qa-5 F3: it was just "None").
    expect(pill()?.getAttribute("aria-label")).toBe("Fallback model: None");
    await act(async () => root!.unmount());
    root = null;
    await mount({ kind: "list", models: [{ instanceId: "codex-bots", model: "gpt-5.5" }] });
    expect(pill()?.textContent).toBe("GPT-5.5");
    expect(pill()?.dataset.model).toBe("gpt-5.5");
    expect(pill()?.getAttribute("aria-label")).toBe("Fallback model: GPT-5.5");
  });

  it("saves a pick as a one-model list, and No fallback as None", async () => {
    const onChange = await mount({ kind: "list", models: [{ instanceId: "codex-bots", model: "gpt-5.5" }] });
    await act(async () => pill()!.click());
    await settle();
    const rows = [...document.querySelectorAll<HTMLElement>("[data-testid=model-picker-model]")];
    expect(rows.map((row) => `${row.dataset.instance}/${row.dataset.model}`)).not.toContain("claude-bots/claude-sonnet-5-5");
    const opus = rows.find((row) => row.dataset.model === "claude-opus-5-5");
    expect(opus).toBeDefined();
    await act(async () => opus!.click());
    await settle();
    expect(onChange).toHaveBeenLastCalledWith({ kind: "list", models: [{ instanceId: "claude-bots", model: "claude-opus-5-5" }] });
    await act(async () => pill()!.click());
    await settle();
    await act(async () => document.querySelector<HTMLElement>("[data-testid=fallback-none]")!.click());
    expect(onChange).toHaveBeenLastCalledWith({ kind: "none" });
  });
});
