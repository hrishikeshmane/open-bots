import { describe, expect, it, vi } from "vite-plus/test";

import { applyEveryBot, CODEX_SET_UP, pickerGroups, planModelChoice, signInTarget, type ProviderChoice } from "./providers";

const claude: ProviderChoice = {
  instanceId: "claude-bots",
  label: "Bots (Claude)",
  driver: "claudeAgent",
  ready: true,
  note: null,
  models: [
    { slug: "claude-fable-5-2", name: "Claude Fable 5.2", isDefault: true },
    { slug: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", isDefault: false },
    { slug: "claude-haiku-5-5", name: "Claude Haiku 5.5", isDefault: false },
  ],
};
const codexSignedOut: ProviderChoice = { instanceId: "codex-bots", label: "Bots (Codex)", driver: "codex", ready: false, note: "Not logged in yet.", models: [{ slug: "gpt-5.5", name: "GPT-5.5", isDefault: true }] };

describe("the model picker's groups", () => {
  it("lists a ready provider's models, a signed-out one as Sign in, and Codex not set up as Set up", () => {
    const groups = pickerGroups({ choices: [claude, codexSignedOut], comingLater: [], proven: null });
    expect(groups.map((group) => [group.kind, group.label])).toEqual([
      ["ready", "Claude"],
      ["sign-in", "Codex"],
    ]);
    const ready = groups[0]!;
    expect(ready.kind === "ready" && ready.models.map((model) => model.slug)).toEqual(["claude-fable-5-2", "claude-sonnet-5-5", "claude-haiku-5-5"]);
    const later = pickerGroups({ choices: [claude], comingLater: [{ instanceId: "codex-bots", label: "Bots (Codex)", driver: "codex", ready: false, note: CODEX_SET_UP, models: [] }, { instanceId: "codex", label: "Codex", driver: "codex", ready: false, note: "own", models: [] }], proven: null });
    // The owner's own Codex never runs Bots: not offered at all.
    expect(later.map((group) => [group.kind, group.key])).toEqual([
      ["ready", "claude-bots"],
      ["set-up", "codex-bots"],
    ]);
    // Nothing connected (a fresh install without Claude Code): Claude's Set up row, for Connect Claude.
    expect(pickerGroups({ choices: [], comingLater: [], proven: null })).toEqual([{ kind: "set-up", key: "claude-bots", driver: "claudeAgent", label: "Claude", detail: "Not connected yet" }]);
  });

  it("sends a disabled or erroring provider to Set up with its reason", () => {
    const groups = pickerGroups({ choices: [{ ...claude, ready: false, note: "Disabled on this server." }], comingLater: [], proven: null });
    expect(groups).toEqual([{ kind: "set-up", key: "claude-bots", driver: "claudeAgent", label: "Claude", detail: "Disabled on this server." }]);
  });
});

describe("This Bot and Every Bot", () => {
  const sonnet = { instanceId: "claude-bots", model: "claude-sonnet-5-5" };
  const haiku = { instanceId: "claude-bots", model: "claude-haiku-5-5" };
  const bots = [
    { slug: "chief", model: { ...sonnet, options: [{ id: "effort", value: "high" }] } },
    { slug: "inbox", model: sonnet },
    { slug: "research", model: { instanceId: "claude-bots", model: "claude-fable-5-2" } },
    { slug: "expenses", model: sonnet },
  ];

  it("This Bot writes this Bot's model only", () => {
    expect(planModelChoice({ scope: "bot", choice: haiku, slug: "chief", startingModel: sonnet, bots })).toEqual({ bot: haiku, startingModel: null, followers: [] });
    // The pick's effort rides with this Bot; the starting model stores none, so new Bots start on the default effort.
    const medium = { ...haiku, options: [{ id: "effort", value: "medium" }] };
    expect(planModelChoice({ scope: "bot", choice: medium, slug: "chief", startingModel: sonnet, bots }).bot).toEqual(medium);
    expect(planModelChoice({ scope: "every", choice: medium, slug: "chief", startingModel: sonnet, bots })).toMatchObject({ bot: medium, startingModel: haiku });
  });

  it("Every Bot sets the starting model and moves the other Bots on it, never one set on purpose", () => {
    const plan = planModelChoice({ scope: "every", choice: haiku, slug: "chief", startingModel: sonnet, bots });
    expect(plan).toEqual({ bot: haiku, startingModel: haiku, followers: ["inbox", "expenses"] });
  });

  it("Every Bot writes the starting model, then each follower, and says which didn't move", async () => {
    const plan = planModelChoice({ scope: "every", choice: haiku, slug: "chief", startingModel: sonnet, bots });
    const writeStartingModel = vi.fn();
    const moveBot = vi.fn(async (slug: string) => (slug === "expenses" ? { ok: false as const, error: "changed elsewhere" } : { ok: true as const }));
    const failed = await applyEveryBot(plan, { writeStartingModel, moveBot });
    expect(writeStartingModel).toHaveBeenCalledWith(haiku);
    expect(moveBot.mock.calls).toEqual([
      ["inbox", haiku],
      ["expenses", haiku],
    ]);
    expect(failed).toEqual([{ slug: "expenses", error: "changed elsewhere" }]);
  });

  it("This Bot never touches the starting model", async () => {
    const writeStartingModel = vi.fn();
    const moveBot = vi.fn();
    await applyEveryBot(planModelChoice({ scope: "bot", choice: haiku, slug: "chief", startingModel: sonnet, bots }), { writeStartingModel, moveBot });
    expect(writeStartingModel).not.toHaveBeenCalled();
    expect(moveBot).not.toHaveBeenCalled();
  });
});

describe("a signed-out provider's Sign in", () => {
  it("starts today's flow: Claude's Connect card in setup, Codex's Terminal in the desktop app or its Settings row", () => {
    // Connect Claude installs Claude Code and signs in from one card, in the desktop app too.
    expect(signInTarget("claudeAgent", true)).toEqual({ kind: "link", to: "/welcome" });
    expect(signInTarget("claudeAgent", false)).toEqual({ kind: "link", to: "/welcome" });
    expect(signInTarget("codex", true)).toEqual({ kind: "terminal", provider: "codex" });
    expect(signInTarget("codex", false)).toEqual({ kind: "settings", row: "codex" });
  });
});
