// @vitest-environment jsdom
/**
 * The Bot panel's Model and Fallback pills show a pick at once. Saving one takes several steps on
 * the server, and the pills used to keep the old value until the last of them. The saves here end
 * when the test says so; the pickers, the panel's wiring and the picks (lib/bots/picks.ts) are real.
 */
import type { BotRecord } from "@open-bots/bot-kit/bots";
import type { ModelRef } from "@open-bots/t3-adapter";
import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(HTMLElement.prototype as { getAnimations?: () => Animation[] }).getAnimations ??= () => [];
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;

type Save = { readonly slug: string; readonly what: unknown; readonly end: (error?: string) => void };
const world = vi.hoisted(() => ({
  records: [] as Array<unknown>,
  listeners: new Set<() => void>(),
  saves: [] as Array<unknown>,
  toasts: [] as Array<{ title: string; description?: string }>,
  startingModel: { instanceId: "one", model: "old" },
}));
const records = () => world.records as ReadonlyArray<BotRecord>;
const saves = () => world.saves as ReadonlyArray<Save>;
let revision = 0;
/** The Bot's record as the server and the launcher now have it. */
const store = (slug: string, patch: { readonly model?: ModelRef; readonly projectOnly?: ModelRef; readonly fallback?: unknown }) => {
  world.records = records().map((record) => {
    if (record.slug !== slug) return record;
    const project = patch.model ?? patch.projectOnly;
    return {
      ...record,
      stateRevision: `r${(revision += 1)}`,
      ...(project ? { project: { ...record.project, defaultModel: project } } : {}),
      state: { ...record.state, ...(patch.model ? { providerInstanceId: patch.model.instanceId, model: patch.model.model } : {}), ...("fallback" in patch ? { fallback: patch.fallback ?? undefined } : {}) },
    } as BotRecord;
  });
  for (const listener of [...world.listeners]) listener();
};
/** A save that ends when the test says: the record moves then, as the real one's last read does. */
const save = (slug: string, what: unknown, done: () => void) =>
  new Promise((resolve) => {
    world.saves.push({ slug, what, end: (error?: string) => (error === undefined ? (done(), resolve({ ok: true, value: undefined })) : resolve({ ok: false, error })) } satisfies Save);
  });

vi.mock("../../lib/bots/directory", async (importOriginal) => {
  const { useSyncExternalStore } = await import("react");
  const useRecords = () =>
    useSyncExternalStore(
      (listener: () => void) => (world.listeners.add(listener), () => void world.listeners.delete(listener)),
      () => world.records as ReadonlyArray<BotRecord>,
    );
  return {
    ...(await importOriginal<object>()),
    lastBotRecord: (slug: string) => {
      const record = (world.records as ReadonlyArray<BotRecord>).find((entry) => entry.slug === slug);
      return record ? { environmentId: "env", record } : null;
    },
    refreshBotDirectory: async () => undefined,
    useBotDirectory: () => ({ records: useRecords(), environmentId: "env" }),
    useBotRecord: (slug: string) => ({ directory: null, record: useRecords().find((entry) => entry.slug === slug) ?? null }),
  };
});
vi.mock("../../lib/bots/lifecycle", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  switchBotModel: ({ record, model }: { record: BotRecord; model: ModelRef }) => save(record.slug, model, () => store(record.slug, { model })),
  setFallbackBySlug: (_control: unknown, slug: string, fallback: unknown) => save(slug, fallback, () => store(slug, { fallback })),
}));
vi.mock("../../connection/control", async (importOriginal) => ({ ...(await importOriginal<object>()), launcherControlClient: () => ({}), useIsPhoneCredential: () => false }));
vi.mock("../../lib/toast", () => ({ toast: (options: never) => world.toasts.push(options) }));
vi.mock("@open-bots/bot-ui/components/toast", async (importOriginal) => ({ ...(await importOriginal<object>()), toastManager: { add: (options: never) => world.toasts.push(options) } }));
vi.mock("@tanstack/react-router", async (importOriginal) => ({ ...(await importOriginal<object>()), useNavigate: () => vi.fn() }));
vi.mock("../onboarding/ClaudeSignIn", () => ({ useSignInProbe: () => undefined }));
vi.mock("../chat/ChatHeader", () => ({ ChatShareMenu: () => null }));
vi.mock("./ComputerTab", () => ({ ComputerTab: () => null }));
const EFFORT = { id: "effort", levels: [{ id: "medium", label: "Medium" }, { id: "high", label: "High" }] };
const MODELS = ["old", "a", "b"].map((slug) => ({ slug, name: `Model ${slug}`, isDefault: slug === "old", effort: EFFORT }));
const CHOICES = [{ instanceId: "one", driver: "fake", label: "One", ready: true, note: null, models: MODELS }];
vi.mock("../bots/providers", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useBotProviderChoices: () => ({ choices: CHOICES, comingLater: [], proven: null, withStartingEffort: (model: unknown) => model, defaultModel: world.startingModel, driverOf: () => "fake" }),
  pickerGroups: () => [{ kind: "ready", key: "one", instanceId: "one", driver: "fake", label: "One", state: "", models: MODELS }],
}));

const { BotModelPicker } = await import("./mounts");

const OLD: ModelRef = { instanceId: "one", model: "old" };
const NEW = (model: string): ModelRef => ({ instanceId: "one", model });
let root: Root | null = null;
let host: HTMLDivElement;
// A Bot of its own per test: a pick lives outside React, and nothing here empties it.
let count = 0;
let ana = "";
let ben = "";
let cleo = "";
const record = (slug: string) =>
  ({ slug, workspaceRoot: `/r/${slug}`, project: { id: `p-${slug}`, defaultModel: OLD }, homeThread: null, spec: { name: slug }, state: { providerInstanceId: "one", model: "old" }, stateRevision: "r0" }) as unknown as BotRecord;

const settle = async () => {
  for (let i = 0; i < 3; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
};
/** Opens the panel's rows for these Bots (one at a time in the app; side by side to read several). */
async function open(...slugs: ReadonlyArray<string>) {
  root ??= createRoot(host);
  await act(async () =>
    root!.render(
      slugs.map((slug) =>
        createElement(
          "section",
          { "data-bot": slug, key: slug },
          createElement(Fragment, null, ...(["model", "fallback"] as const).map((role) => createElement(BotModelPicker, { key: role, role, bot: { slug, name: slug, environmentId: "env", model: null } as never }))),
        ),
      ),
    ),
  );
}
const leave = async () => {
  await act(async () => root?.unmount());
  root = null;
};
const el = (slug: string, role: "model" | "fallback") => document.querySelector<HTMLElement>(`[data-bot=${slug}] [data-testid=${role === "model" ? "bot-model" : "bot-fallback"}]`)!;
const shown = (slug: string, role: "model" | "fallback" = "model") => el(slug, role).dataset.model ?? null;
const press = async (selector: string) => {
  const target = document.querySelector<HTMLElement>(selector);
  if (target === null) throw new Error(`nothing at ${selector}`);
  await act(async () => target.click());
};
async function pick(slug: string, model: string, role: "model" | "fallback" = "model") {
  await act(async () => el(slug, role).click());
  await settle();
  await press(`[data-testid=model-picker-model][data-model=${model}]`);
}
const end = async (index: number, error?: string) => {
  await act(async () => saves()[index]!.end(error));
  await settle();
};
const watching: Array<MutationObserver> = [];
/** Every value a pill shows from here on, in order. */
function watch(slug: string, role: "model" | "fallback" = "model") {
  const seen = [shown(slug, role)];
  const observer = new MutationObserver(() => {
    if (seen.at(-1) !== shown(slug, role)) seen.push(shown(slug, role));
  });
  watching.push(observer);
  observer.observe(host, { attributes: true, childList: true, subtree: true });
  return seen;
}

beforeEach(() => {
  count += 1;
  [ana, ben, cleo] = [`ana${count}`, `ben${count}`, `cleo${count}`];
  world.records = [record(ana), record(ben), record(cleo)];
  world.saves = [];
  world.toasts = [];
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(async () => {
  for (const observer of watching.splice(0)) observer.disconnect();
  await leave();
  document.body.innerHTML = "";
});

describe("a pick on the Bot panel shows at once", () => {
  it("the model: while it is being saved, and still once it is", async () => {
    await open(ana);
    const seen = watch(ana);
    await pick(ana, "a");
    expect(shown(ana)).toBe("a");
    await settle();
    expect(saves().map((entry) => entry.what)).toEqual([NEW("a")]);
    await end(0);
    expect(seen).toEqual(["old", "a"]);
    expect(world.toasts).toEqual([]);
  });

  it("the effort", async () => {
    await open(ana);
    await act(async () => el(ana, "model").click());
    await settle();
    await press("[data-testid=model-picker-effort]");
    await settle();
    await press("[data-testid=model-picker-effort-high]");
    expect(el(ana, "model").textContent).toContain("High");
    await settle();
    await end(0);
    expect(el(ana, "model").textContent).toContain("High");
  });

  it("the fallback, and No fallback", async () => {
    await open(ana);
    await pick(ana, "b", "fallback");
    expect(shown(ana, "fallback")).toBe("b");
    // The model's own pill is not the fallback's.
    expect(shown(ana)).toBe("old");
    await settle();
    await end(0);
    expect(shown(ana, "fallback")).toBe("b");
    await act(async () => el(ana, "fallback").click());
    await settle();
    await press("[data-testid=fallback-none]");
    expect(el(ana, "fallback").textContent).toBe("None");
  });

  it("two quick picks: the last one wins, and neither the first nor the old one comes back", async () => {
    await open(ana);
    const seen = watch(ana);
    await pick(ana, "a");
    await settle();
    await pick(ana, "b");
    await settle();
    // One save at a time: the second would be refused as a change made elsewhere.
    expect(saves().map((entry) => entry.what)).toEqual([NEW("a")]);
    await end(0);
    expect(saves().map((entry) => entry.what)).toEqual([NEW("a"), NEW("b")]);
    await end(1);
    expect(seen).toEqual(["old", "a", "b"]);
    expect(records()[0]!.state!.model).toBe("b");
    // The server's word of the first pick arrives late: still the last one.
    await act(async () => store(ana, { projectOnly: NEW("a") }));
    expect(shown(ana)).toBe("b");
    expect(seen).toEqual(["old", "a", "b"]);
  });

  it("a pick replaced before its save began is never saved", async () => {
    await open(ana);
    await pick(ana, "a");
    await settle();
    await pick(ana, "b");
    await settle();
    await pick(ana, "old");
    await settle();
    await end(0);
    expect(saves().map((entry) => entry.what)).toEqual([NEW("a"), OLD]);
  });

  it("the first pick's failure says nothing once a second took its place", async () => {
    await open(ana);
    await pick(ana, "a");
    await settle();
    await pick(ana, "b");
    await settle();
    await end(0, "It broke.");
    expect(shown(ana)).toBe("b");
    expect(world.toasts).toEqual([]);
  });

  it("a failed save puts the old one back and says so", async () => {
    await open(ana);
    await pick(ana, "a");
    expect(shown(ana)).toBe("a");
    await settle();
    await end(0, "It broke.");
    expect(shown(ana)).toBe("old");
    expect(world.toasts).toEqual([{ type: "error", title: "Couldn't change its model", description: "It broke." }]);
    await pick(ana, "b", "fallback");
    expect(shown(ana, "fallback")).toBe("b");
    await settle();
    await end(1, "It broke.");
    expect(shown(ana, "fallback")).toBeNull();
    expect(world.toasts.at(-1)).toEqual({ type: "error", title: "Couldn't change its fallback", description: "It broke." });
  });

  it("a change from another tab: the pick stays while it is saved, then the other tab's shows", async () => {
    await open(ana);
    await pick(ana, "a");
    await settle();
    await act(async () => store(ana, { model: NEW("c") }));
    expect(shown(ana)).toBe("a");
    await end(0);
    expect(shown(ana)).toBe("a");
    await act(async () => store(ana, { model: NEW("c") }));
    expect(shown(ana)).toBe("c");
  });

  it("another tab putting the old one back, once the pick was saved, shows", async () => {
    await open(ana);
    await pick(ana, "a");
    await settle();
    await end(0);
    await act(async () => store(ana, { model: OLD }));
    expect(shown(ana)).toBe("old");
  });

  it("a change from another tab that the save lost to shows with the failure", async () => {
    await open(ana);
    await pick(ana, "a");
    await settle();
    await act(async () => store(ana, { model: NEW("c") }));
    expect(shown(ana)).toBe("a");
    await end(0, "This Bot was changed elsewhere.");
    expect(shown(ana)).toBe("c");
    expect(world.toasts).toHaveLength(1);
  });

  it("leaving and coming back while it saves", async () => {
    await open(ana);
    await pick(ana, "a");
    await settle();
    await leave();
    await open(ana);
    expect(shown(ana)).toBe("a");
    await leave();
    await end(0, "It broke.");
    await open(ana);
    expect(shown(ana)).toBe("old");
    expect(world.toasts).toHaveLength(1);
  });

  it("another Bot never shows it, in the same panel", async () => {
    await open(ana);
    await pick(ana, "a");
    await settle();
    await open(ben);
    expect(shown(ben)).toBe("old");
    await open(ana);
    expect(shown(ana)).toBe("a");
  });

  it("Every Bot leaves alone a Bot moved a moment ago, its save still on its way", async () => {
    await open(ana, ben, cleo);
    await pick(ben, "a");
    await settle();
    await act(async () => el(ana, "model").click());
    await settle();
    await press("[data-testid=model-picker-scope-every]");
    await press("[data-testid=model-picker-model][data-model=b]");
    await settle();
    expect([ana, ben, cleo].map((slug) => shown(slug))).toEqual(["b", "a", "b"]);
  });

  it("Every Bot: each Bot that follows shows it at once, and one that fails goes back", async () => {
    await open(ana, ben, cleo);
    await act(async () => el(ana, "model").click());
    await settle();
    await press("[data-testid=model-picker-scope-every]");
    await press("[data-testid=model-picker-model][data-model=a]");
    await settle();
    await press("[data-testid=model-picker-confirm-every]");
    expect([ana, ben, cleo].map((slug) => shown(slug))).toEqual(["a", "a", "a"]);
    await settle();
    const of = (slug: string) => saves().findIndex((entry) => entry.slug === slug);
    await end(of(ana));
    await end(of(ben), "It broke.");
    expect([ana, ben, cleo].map((slug) => shown(slug))).toEqual(["a", "old", "a"]);
    await end(of(cleo));
    expect([ana, ben, cleo].map((slug) => shown(slug))).toEqual(["a", "old", "a"]);
    expect(world.toasts.map((entry) => entry.title)).toEqual(["One Bot kept the old model"]);
  });
});
