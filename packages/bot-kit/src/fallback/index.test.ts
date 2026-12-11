import { describe, expect, it } from "vite-plus/test";

import type { ModelRef } from "@open-bots/t3-adapter/types";

import {
  decodeBotFallback,
  decodeChatFallback,
  effectiveFallback,
  encodeBotFallback,
  encodeChatFallback,
  FAILED_SKIP_MS,
  fallbackCandidates,
  fallbackLabel,
  fallbackNotice,
  MAX_FALLBACK_MODELS,
  type ReadyInstance,
  shouldFallBack,
  shouldGoBack,
  signInKeyOf,
  turnDidWork,
  USAGE_PROBE_MS,
  type FallbackEpisode,
} from "./index.ts";

const PRIMARY: ModelRef = { instanceId: "claude-bots", model: "claude-opus-5" };
const SONNET: ModelRef = { instanceId: "claude-bots", model: "claude-sonnet-5" };
const GPT: ModelRef = { instanceId: "codex-bots", model: "gpt-5.5" };
const MINI: ModelRef = { instanceId: "codex-bots", model: "gpt-5.5-mini" };

const CLAUDE: ReadyInstance = {
  instanceId: "claude-bots",
  driver: "claudeAgent",
  signInKey: "claudeAgent|max|owner@example.com",
  models: [{ slug: "claude-opus-5", isDefault: true }, { slug: "claude-sonnet-5" }],
};
const CODEX: ReadyInstance = {
  instanceId: "codex-bots",
  driver: "codex",
  signInKey: "codex|chatgpt|owner@example.com",
  models: [{ slug: "gpt-5.5", isDefault: true }, { slug: "gpt-5.5-mini" }],
};
/** A second Claude instance on the same subscription (another home, same login). */
const CLAUDE_TWIN: ReadyInstance = { ...CLAUDE, instanceId: "claude-twin", models: [{ slug: "claude-haiku-5", isDefault: true }] };
/** Claude on a pay-per-use key: the same driver, another sign-in. */
const CLAUDE_KEY: ReadyInstance = { ...CLAUDE, instanceId: "claude-key", signInKey: "claudeAgent|apiKey|key", models: [{ slug: "claude-haiku-5", isDefault: true }] };

const NOW = 1_800_000_000_000;

describe("decode and encode", () => {
  it("reads anything that isn't a fallback as Automatic", () => {
    for (const raw of [undefined, null, 3, "none", [], {}, { kind: "list" }, { kind: "list", models: "x" }, { kind: "list", models: [{ instanceId: "", model: "m" }] }, { kind: "other" }]) {
      expect(decodeBotFallback(raw), JSON.stringify(raw)).toEqual({ kind: "automatic" });
    }
    expect(decodeBotFallback({ kind: "none" })).toEqual({ kind: "none" });
    expect(decodeBotFallback({ kind: "automatic" })).toEqual({ kind: "automatic" });
  });

  it("keeps a list's good entries: distinct, at most five, never the Bot's own model", () => {
    const raw = {
      kind: "list",
      models: [
        PRIMARY,
        { instanceId: "codex-bots", model: "gpt-5.5", options: [{ id: "reasoningEffort", value: "high" }, { id: 4 }, "bad"] },
        GPT,
        { instanceId: "codex-bots" },
        SONNET,
        MINI,
        { instanceId: "a", model: "1" },
        { instanceId: "a", model: "2" },
        { instanceId: "a", model: "3" },
      ],
    };
    const decoded = decodeBotFallback(raw, PRIMARY);
    expect(decoded).toEqual({
      kind: "list",
      models: [{ instanceId: "codex-bots", model: "gpt-5.5", options: [{ id: "reasoningEffort", value: "high" }] }, SONNET, MINI, { instanceId: "a", model: "1" }, { instanceId: "a", model: "2" }],
    });
    expect(decoded.kind === "list" && decoded.models.length).toBe(MAX_FALLBACK_MODELS);
    // A list whose only entry is the Bot's own model is no list.
    expect(decodeBotFallback({ kind: "list", models: [PRIMARY] }, PRIMARY)).toEqual({ kind: "automatic" });
  });

  it("writes nothing for Automatic, and an emptied list as None", () => {
    expect(encodeBotFallback({ kind: "automatic" })).toBeUndefined();
    expect(encodeBotFallback({ kind: "none" })).toEqual({ kind: "none" });
    expect(encodeBotFallback({ kind: "list", models: [] })).toEqual({ kind: "none" });
    expect(encodeBotFallback({ kind: "list", models: [PRIMARY] }, PRIMARY)).toEqual({ kind: "none" });
    const list = { kind: "list", models: [GPT, GPT, SONNET] } as const;
    expect(encodeBotFallback(list)).toEqual({ kind: "list", models: [GPT, SONNET] });
    // What it writes reads back the same.
    expect(decodeBotFallback(encodeBotFallback(list))).toEqual({ kind: "list", models: [GPT, SONNET] });
  });

  it("a chat follows its Bot unless it says otherwise", () => {
    for (const raw of [undefined, null, {}, { kind: "same-as-bot" }, { kind: "list", models: [] }]) {
      expect(decodeChatFallback(raw), JSON.stringify(raw)).toEqual({ kind: "same-as-bot" });
    }
    expect(decodeChatFallback({ kind: "automatic" })).toEqual({ kind: "automatic" });
    expect(decodeChatFallback({ kind: "none" })).toEqual({ kind: "none" });
    expect(encodeChatFallback({ kind: "same-as-bot" })).toBeUndefined();
    expect(encodeChatFallback({ kind: "automatic" })).toEqual({ kind: "automatic" });
    expect(encodeChatFallback({ kind: "list", models: [GPT] })).toEqual({ kind: "list", models: [GPT] });

    const bot = { kind: "list", models: [GPT] } as const;
    expect(effectiveFallback(undefined, bot)).toBe(bot);
    expect(effectiveFallback({ kind: "same-as-bot" }, bot)).toBe(bot);
    expect(effectiveFallback({ kind: "none" }, bot)).toEqual({ kind: "none" });
  });
});

describe("fallbackLabel", () => {
  const names: Record<string, string> = { "claude-sonnet-5": "Claude Sonnet 5", "gpt-5.5": "GPT-5.5", "gpt-5.5-mini": "GPT-5.5 mini" };
  const nameOf = (model: ModelRef) => names[model.model] ?? model.model;

  it("says each kind in a few words", () => {
    expect(fallbackLabel({ kind: "automatic" }, nameOf)).toBe("Automatic");
    expect(fallbackLabel({ kind: "none" }, nameOf)).toBe("None");
    expect(fallbackLabel({ kind: "same-as-bot" }, nameOf, "Scout")).toBe("Same as Scout");
    expect(fallbackLabel({ kind: "same-as-bot" }, nameOf)).toBe("Same as the Bot");
    expect(fallbackLabel({ kind: "list", models: [] }, nameOf)).toBe("None");
    expect(fallbackLabel({ kind: "list", models: [SONNET] }, nameOf)).toBe("Claude Sonnet 5");
    expect(fallbackLabel({ kind: "list", models: [SONNET, GPT] }, nameOf)).toBe("Claude Sonnet 5, then GPT-5.5");
    expect(fallbackLabel({ kind: "list", models: [SONNET, GPT, MINI] }, nameOf)).toBe("Claude Sonnet 5, then 2 more");
  });
});

describe("shouldFallBack", () => {
  const quiet = { didWork: false, cancelled: false };

  it("switches on a usage limit, a sign-out or a provider failure before any work", () => {
    expect(shouldFallBack({ action: "see-usage", ...quiet })).toEqual({ switch: true, reason: "usage-limit" });
    expect(shouldFallBack({ action: "sign-in", ...quiet })).toEqual({ switch: true, reason: "signed-out" });
    expect(shouldFallBack({ action: "check-connection", ...quiet })).toEqual({ switch: true, reason: "provider-down" });
    expect(shouldFallBack({ action: "retry", ...quiet })).toEqual({ switch: true, reason: "provider-down" });
  });

  it("leaves a refused model to its card, and a failure nothing helps alone", () => {
    expect(shouldFallBack({ action: "switch-model", ...quiet })).toEqual({ switch: false, reason: null });
    expect(shouldFallBack({ action: null, ...quiet })).toEqual({ switch: false, reason: null });
    // An action a newer chat-feel adds (or a typo from the launcher's JS) never switches.
    expect(shouldFallBack({ action: "toString" as never, ...quiet })).toEqual({ switch: false, reason: null });
  });

  it("never switches after work or a Stop", () => {
    expect(shouldFallBack({ action: "see-usage", didWork: true, cancelled: false })).toEqual({ switch: false, reason: null });
    expect(shouldFallBack({ action: "retry", didWork: false, cancelled: true })).toEqual({ switch: false, reason: null });
  });
});

describe("turnDidWork", () => {
  it("counts tools, files, questions and any text as work", () => {
    expect(turnDidWork([])).toBe(false);
    expect(turnDidWork([{ kind: "user", text: "hi" }, { kind: "reasoning", text: "thinking" }, { kind: "error" }, { kind: "notice" }, { kind: "handoff" }])).toBe(false);
    expect(turnDidWork([{ kind: "assistant", text: "  " }])).toBe(false);
    expect(turnDidWork([{ kind: "assistant", text: "Sure" }])).toBe(true);
    expect(turnDidWork([{ kind: "assistant", text: "", attachments: [{}] }])).toBe(true);
    for (const kind of ["tool", "command", "file_change", "web_search", "subagent", "approval", "question", "plan", "todo"]) {
      expect(turnDidWork([{ kind }]), kind).toBe(true);
    }
  });

  it("counts a kind it doesn't know as work", () => {
    expect(turnDidWork([{ kind: "unknown" }])).toBe(true);
    expect(turnDidWork([{ kind: "something_new" }])).toBe(true);
  });
});

describe("signInKeyOf", () => {
  it("matches two instances on one login, and tells a key from a subscription", () => {
    const own = signInKeyOf({ instanceId: "claudeAgent", driver: "claudeAgent", authType: "max", authLabel: "Owner@Example.com", homePath: "/a" });
    const bots = signInKeyOf({ instanceId: "claude-bots", driver: "claudeAgent", authType: "max", authLabel: "owner@example.com", homePath: "/b" });
    expect(own).toBe(bots);
    expect(signInKeyOf({ instanceId: "claude-key", driver: "claudeAgent", authType: "apiKey", authLabel: "owner@example.com" })).not.toBe(own);
    expect(signInKeyOf({ instanceId: "x", driver: "codex", homePath: "/h" })).toBe(signInKeyOf({ instanceId: "y", driver: "codex", homePath: "/h" }));
    expect(signInKeyOf({ instanceId: "x", driver: "codex" })).not.toBe(signInKeyOf({ instanceId: "y", driver: "codex" }));
  });
});

describe("fallbackCandidates", () => {
  const base = { primary: PRIMARY, now: NOW } as const;

  it("None tries nothing; a list keeps the owner's order", () => {
    expect(fallbackCandidates({ ...base, fallback: { kind: "none" }, reason: "provider-down", ready: [CLAUDE, CODEX] })).toEqual([]);
    expect(fallbackCandidates({ ...base, fallback: { kind: "list", models: [MINI, SONNET, GPT] }, reason: "provider-down", ready: [CLAUDE, CODEX] })).toEqual([MINI, SONNET, GPT]);
  });

  it("Automatic takes the other instances' default models, another provider first", () => {
    const got = fallbackCandidates({ ...base, fallback: { kind: "automatic" }, reason: "provider-down", ready: [CLAUDE, CLAUDE_KEY, CODEX] });
    expect(got).toEqual([GPT, { instanceId: "claude-key", model: "claude-haiku-5" }]);
  });

  it("never moves to the same sign-in after a usage limit or a sign-out", () => {
    const list = { kind: "list", models: [SONNET, { instanceId: "claude-twin", model: "claude-haiku-5" }, { instanceId: "claude-key", model: "claude-haiku-5" }, GPT] } as const;
    const ready = [CLAUDE, CLAUDE_TWIN, CLAUDE_KEY, CODEX];
    for (const reason of ["usage-limit", "signed-out"] as const) {
      expect(fallbackCandidates({ ...base, fallback: list, reason, ready }), reason).toEqual([{ instanceId: "claude-key", model: "claude-haiku-5" }, GPT]);
    }
    // A provider failure may try a sibling model on the same sign-in.
    expect(fallbackCandidates({ ...base, fallback: list, reason: "provider-down", ready })).toEqual(list.models);
  });

  it("knows a signed-out instance's sign-in even when it isn't ready", () => {
    const got = fallbackCandidates({
      ...base,
      fallback: { kind: "automatic" },
      reason: "signed-out",
      ready: [CLAUDE_TWIN, CODEX],
      primaryInstance: { driver: CLAUDE.driver, signInKey: CLAUDE.signInKey },
    });
    expect(got).toEqual([GPT]);
  });

  it("skips what isn't ready, isn't listed, or failed in the last ten minutes", () => {
    const list = { kind: "list", models: [{ instanceId: "gone", model: "m" }, { instanceId: "codex-bots", model: "retired" }, GPT, MINI, PRIMARY] } as const;
    const failedAt = [{ instanceId: "codex-bots", model: "gpt-5.5", at: NOW - FAILED_SKIP_MS + 1 }, { instanceId: "codex-bots", model: "gpt-5.5-mini", at: NOW - FAILED_SKIP_MS }];
    expect(fallbackCandidates({ ...base, fallback: list, reason: "provider-down", ready: [CLAUDE, CODEX], failedAt })).toEqual([MINI]);
  });

  it("allows any model on an instance that lists none (an ACP agent)", () => {
    const acp: ReadyInstance = { instanceId: "fake", driver: "acp", signInKey: "instance|fake", models: [] };
    expect(fallbackCandidates({ ...base, fallback: { kind: "list", models: [{ instanceId: "fake", model: "any" }] }, reason: "usage-limit", ready: [acp] })).toEqual([{ instanceId: "fake", model: "any" }]);
    // Automatic can't name a model there.
    expect(fallbackCandidates({ ...base, fallback: { kind: "automatic" }, reason: "usage-limit", ready: [acp] })).toEqual([]);
  });
});

describe("shouldGoBack", () => {
  const episode = (reason: FallbackEpisode["reason"], until: number | null = null): FallbackEpisode => ({ reason, from: PRIMARY, to: GPT, at: NOW, until });

  it("waits for the provider to be ready again", () => {
    expect(shouldGoBack({ episode: episode("signed-out"), now: NOW + 1, primaryReady: false })).toBe(false);
    expect(shouldGoBack({ episode: episode("signed-out"), now: NOW + 1, primaryReady: true })).toBe(true);
  });

  it("goes back after a usage limit's reset, or a probe when none came", () => {
    expect(shouldGoBack({ episode: episode("usage-limit", NOW + 5_000), now: NOW + 4_999, primaryReady: true })).toBe(false);
    expect(shouldGoBack({ episode: episode("usage-limit", NOW + 5_000), now: NOW + 5_000, primaryReady: true })).toBe(true);
    expect(shouldGoBack({ episode: episode("usage-limit"), now: NOW + USAGE_PROBE_MS - 1, primaryReady: true })).toBe(false);
    expect(shouldGoBack({ episode: episode("usage-limit"), now: NOW + USAGE_PROBE_MS, primaryReady: true })).toBe(true);
  });

  it("goes back after a provider failure once the skip is over", () => {
    expect(shouldGoBack({ episode: episode("provider-down"), now: NOW + FAILED_SKIP_MS - 1, primaryReady: true })).toBe(false);
    expect(shouldGoBack({ episode: episode("provider-down"), now: NOW + FAILED_SKIP_MS, primaryReady: true })).toBe(true);
  });
});

describe("fallbackNotice", () => {
  const claude = { provider: "Claude", model: "Claude Opus 5" };
  const codex = { provider: "Codex", model: "GPT-5.5" };

  it("says who stopped, why, and who answered", () => {
    expect(fallbackNotice({ kind: "switch", reason: "usage-limit", from: claude, to: codex, until: "Thu 9:00 AM" })).toBe("Claude reached its usage limit until Thu 9:00 AM, so Codex (GPT-5.5) answered.");
    expect(fallbackNotice({ kind: "switch", reason: "usage-limit", from: claude, to: codex })).toBe("Claude reached its usage limit, so Codex (GPT-5.5) answered.");
    expect(fallbackNotice({ kind: "switch", reason: "signed-out", from: claude, to: codex })).toBe("Claude is signed out, so Codex (GPT-5.5) answered. Sign in again to switch back.");
    expect(fallbackNotice({ kind: "switch", reason: "provider-down", from: claude, to: codex })).toBe("Claude couldn't answer just now, so Codex (GPT-5.5) answered.");
  });

  it("names models within one provider, and says when it is back", () => {
    expect(fallbackNotice({ kind: "switch", reason: "provider-down", from: claude, to: { provider: "Claude", model: "Claude Sonnet 5" } })).toBe("Claude Opus 5 couldn't answer just now, so Claude Sonnet 5 answered.");
    expect(fallbackNotice({ kind: "back", to: claude })).toBe("Back on Claude (Claude Opus 5).");
    expect(fallbackNotice({ kind: "back", to: { provider: "Fake", model: "" } })).toBe("Back on Fake.");
  });
});
