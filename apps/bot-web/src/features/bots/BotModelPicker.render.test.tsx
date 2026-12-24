// @vitest-environment jsdom
/**
 * The Model pill: in the Bot panel's 193px pill the default model's whole name beside
 * its effort was cut ("Claude Sonnet 5.5" needs 116px and got 87). The pill shows the name as T3's
 * own trigger does, without the provider's word ("Sonnet 5.5 · Medium"); the provider stays in its
 * accessible name and the whole name in its title. Names that are only a version keep the word.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { pillModelName } from "./pillModelName";

(HTMLElement.prototype as { getAnimations?: () => Animation[] }).getAnimations ??= () => [];
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("../../connection/control", () => ({ launcherControlClient: () => null }));
vi.mock("../../lib/bots", () => ({ botName: () => "Scout", holdModelPick: vi.fn(), lastBotRecord: () => null, useShownModels: () => [], useBotDirectory: () => ({ records: [], environmentId: null }) }));
vi.mock("../../lib/desktop", () => ({ providerSignIn: () => ({ kind: "none" }) }));
vi.mock("../../lib/prefs", () => ({ writePrefs: vi.fn() }));
vi.mock("../onboarding/ClaudeSignIn", () => ({ useSignInProbe: () => undefined }));
vi.mock("../settings/sections", () => ({ settingsLink: () => ({ to: "/settings" }) }));
const EFFORT = { id: "effort", levels: [{ id: "low", label: "Low" }, { id: "medium", label: "Medium" }, { id: "high", label: "High" }] };
const CHOICES = [
  { instanceId: "claude-bots", driver: "claudeAgent", label: "Claude", models: [{ slug: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", isDefault: true, effort: EFFORT }] },
  { instanceId: "codex-bots", driver: "codex", label: "Codex", models: [{ slug: "gpt-5.5", name: "GPT-5.5", isDefault: true, effort: null }] },
];
vi.mock("./providers", () => ({
  CONFIRM_FOLLOWERS: 1,
  applyEveryBot: vi.fn(),
  planModelChoice: vi.fn(),
  useBotProviderChoices: () => ({ choices: CHOICES, withStartingEffort: (model: unknown) => model, defaultModel: null, driverOf: () => null }),
  pickerGroups: () => [],
  providerName: (driver: string, label: string) => (driver === "claudeAgent" ? "Claude" : label),
  signInTarget: () => ({ kind: "settings" }),
}));

const { BotModelPicker } = await import("./BotModelPicker");

let root: Root | null = null;
let host: HTMLDivElement;
const pill = () => document.querySelector<HTMLElement>("[data-testid=bot-model]")!;
/** What a screen reader reads for the pill: its words, sr-only ones too (it has no aria-label). */
const accessibleName = () => pill().textContent!.replace(/\s+/g, " ").trim();

async function mount(value: { instanceId: string; model: string; options?: ReadonlyArray<{ id: string; value: string }> }) {
  root = createRoot(host);
  await act(async () => root!.render(createElement(BotModelPicker, { environmentId: "env" as never, botName: "Scout", slug: "scout", value, onChange: vi.fn() })));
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

describe("BotModelPicker's pill", () => {
  it("shows the default model's short name beside its effort, the provider and whole name still there", async () => {
    await mount({ instanceId: "claude-bots", model: "claude-sonnet-5-5", options: [{ id: "effort", value: "medium" }] });
    const name = pill().querySelector<HTMLElement>("[data-testid=bot-model-name]")!;
    expect(name.textContent).toBe("Sonnet 5.5");
    // A mouse reads the whole name; a screen reader the provider, the model and its effort.
    expect(name.title).toBe("Claude Sonnet 5.5");
    // The effort's span sits next to the name with no space (the gap is the flex row's).
    expect(accessibleName()).toMatch(/^Claude · Sonnet 5\.5 ?· Medium$/);
  });

  it("keeps a name that has no provider word to drop", async () => {
    await mount({ instanceId: "codex-bots", model: "gpt-5.5" });
    expect(pill().querySelector("[data-testid=bot-model-name]")!.textContent).toBe("GPT-5.5");
    expect(accessibleName()).toBe("Codex · GPT-5.5");
  });
});

describe("pillModelName", () => {
  it("drops the provider's own word only when the rest still names a model", () => {
    expect(pillModelName("Claude Sonnet 5.5", "Claude")).toBe("Sonnet 5.5");
    expect(pillModelName("Claude Opus 5.5", "Claude")).toBe("Opus 5.5");
    expect(pillModelName("Claude 4", "Claude")).toBe("Claude 4");
    expect(pillModelName("Claude 4.5 (1M)", "Claude")).toBe("Claude 4.5 (1M)");
    expect(pillModelName("GPT-5.5", "Codex")).toBe("GPT-5.5");
    expect(pillModelName("Fake (no model)", "Fake agent")).toBe("Fake (no model)");
    // A word inside another word is not the provider's.
    expect(pillModelName("Claudette Mini", "Claude")).toBe("Claudette Mini");
  });
});
