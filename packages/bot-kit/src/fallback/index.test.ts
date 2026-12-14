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
  fallbackRetryCommandId,
  fallbackRetryId,
  isFallbackRetry,
  MAX_FALLBACK_HOPS,
  MAX_FALLBACK_MODELS,
  MAX_SWITCHES_PER_HOUR,
  planFallback,
  type ReadyInstance,
  shouldFallBack,
  shouldGoBack,
  signInKeyOf,
  SWITCH_WINDOW_MS,
  turnDidWork,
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
  it("reads anything that isn't a list the owner picked as None (off)", () => {
    for (const raw of [undefined, null, 3, "none", [], {}, { kind: "list" }, { kind: "list", models: "x" }, { kind: "list", models: [{ instanceId: "", model: "m" }] }, { kind: "other" }, { kind: "automatic" }]) {
      expect(decodeBotFallback(raw), JSON.stringify(raw)).toEqual({ kind: "none" });
    }
    expect(decodeBotFallback({ kind: "none" })).toEqual({ kind: "none" });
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
    expect(decodeBotFallback({ kind: "list", models: [PRIMARY] }, PRIMARY)).toEqual({ kind: "none" });
  });

  it("writes nothing for None, or for an emptied list", () => {
    expect(encodeBotFallback({ kind: "none" })).toBeUndefined();
    expect(encodeBotFallback({ kind: "list", models: [] })).toBeUndefined();
    expect(encodeBotFallback({ kind: "list", models: [PRIMARY] }, PRIMARY)).toBeUndefined();
    const list = { kind: "list", models: [GPT, GPT, SONNET] } as const;
    expect(encodeBotFallback(list)).toEqual({ kind: "list", models: [GPT, SONNET] });
    // What it writes reads back the same.
    expect(decodeBotFallback(encodeBotFallback(list))).toEqual({ kind: "list", models: [GPT, SONNET] });
  });

  it("a chat follows its Bot unless it says otherwise", () => {
    for (const raw of [undefined, null, {}, { kind: "same-as-bot" }, { kind: "list", models: [] }]) {
      expect(decodeChatFallback(raw), JSON.stringify(raw)).toEqual({ kind: "same-as-bot" });
    }
    expect(decodeChatFallback({ kind: "automatic" })).toEqual({ kind: "none" });
    expect(decodeChatFallback({ kind: "none" })).toEqual({ kind: "none" });
    expect(encodeChatFallback({ kind: "same-as-bot" })).toBeUndefined();
    // A chat that turned it off says so (absent would follow the Bot).
    expect(encodeChatFallback({ kind: "none" })).toEqual({ kind: "none" });
    expect(encodeChatFallback({ kind: "list", models: [] })).toEqual({ kind: "none" });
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

  it("switches on a usage limit, a sign-out, an overload or the network before any work", () => {
    expect(shouldFallBack({ cause: "usage-limit", ...quiet })).toEqual({ switch: true, reason: "usage-limit" });
    expect(shouldFallBack({ cause: "signed-out", ...quiet })).toEqual({ switch: true, reason: "signed-out" });
    expect(shouldFallBack({ cause: "overloaded", ...quiet })).toEqual({ switch: true, reason: "provider-down" });
    expect(shouldFallBack({ cause: "network", ...quiet })).toEqual({ switch: true, reason: "provider-down" });
  });

  it("never switches for a failure nothing names (D128)", () => {
    expect(shouldFallBack({ cause: null, ...quiet })).toEqual({ switch: false, reason: null });
    // A cause a newer classifier adds, an old card action, or a typo from the launcher's JS never switches.
    for (const cause of ["toString", "retry", "switch-model", "see-usage"]) expect(shouldFallBack({ cause: cause as never, ...quiet })).toEqual({ switch: false, reason: null });
  });

  it("never switches after work or a Stop", () => {
    expect(shouldFallBack({ cause: "usage-limit", didWork: true, cancelled: false })).toEqual({ switch: false, reason: null });
    expect(shouldFallBack({ cause: "network", didWork: false, cancelled: true })).toEqual({ switch: false, reason: null });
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

  it("never picks a model the owner did not pick", () => {
    // A draft's "automatic" kind, if it ever reached here, tries nothing.
    expect(fallbackCandidates({ ...base, fallback: { kind: "automatic" } as never, reason: "provider-down", ready: [CLAUDE, CLAUDE_KEY, CODEX] })).toEqual([]);
    // A list on a provider nobody signed in to (not ready) tries nothing.
    expect(fallbackCandidates({ ...base, fallback: { kind: "list", models: [GPT] }, reason: "usage-limit", ready: [CLAUDE] })).toEqual([]);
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
      fallback: { kind: "list", models: [{ instanceId: "claude-twin", model: "claude-haiku-5" }, GPT] },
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
  });
});

describe("planFallback", () => {
  const failure = (message: string, code = "-32603") => ({ failureClass: "provider_error", code, message, retryable: null });
  const USAGE = failure("Claude AI usage limit reached.");
  const failedRun = [{ kind: "user", text: "hi" }, { kind: "error" }];
  const base = {
    threadId: "t1",
    messageId: "m1",
    runStatus: "failed",
    failure: USAGE,
    items: failedRun,
    fallback: { kind: "list", models: [SONNET, GPT] },
    primary: PRIMARY,
    ready: [CLAUDE, CODEX],
    switches: [],
    now: NOW,
  } as const;

  it("switches one hop to the first picked model that is signed in, with a fixed retry id", () => {
    // A usage limit never stays on the same sign-in, so Sonnet (same Claude login) is skipped.
    expect(planFallback(base)).toEqual({ switch: true, to: GPT, reason: "usage-limit", cause: "usage-limit", until: null, retryMessageId: "fallback:m1", retryCommandId: "fallback-command:m1" });
    // An overload may try a sibling on the same sign-in.
    const overload = planFallback({ ...base, failure: failure('API Error: 529 {"type":"error","error":{"type":"overloaded_error"}}') });
    expect(overload).toMatchObject({ switch: true, to: SONNET, reason: "provider-down", cause: "overloaded" });
    expect(MAX_FALLBACK_HOPS).toBe(1);
  });

  it("carries a usage limit's reset, and only a future one", () => {
    expect(planFallback({ ...base, resetAt: NOW + 60_000 })).toMatchObject({ switch: true, until: NOW + 60_000 });
    expect(planFallback({ ...base, resetAt: NOW - 1 })).toMatchObject({ switch: true, until: null });
    expect(planFallback({ ...base, failure: failure("API Error: Connection error."), resetAt: NOW + 60_000 })).toMatchObject({ switch: true, until: null });
  });

  it("is off unless the owner picked a fallback", () => {
    expect(planFallback({ ...base, fallback: { kind: "none" } })).toEqual({ switch: false, why: "off" });
  });

  it("never switches for an unnamed failure or a refused model (D128)", () => {
    expect(planFallback({ ...base, failure: failure("Fake agent: scripted failure") })).toEqual({ switch: false, why: "unnamed" });
    expect(planFallback({ ...base, failure: failure("API Error (claude-haiku-4-5): 400 The provided model identifier is invalid.") })).toEqual({ switch: false, why: "unnamed" });
    expect(planFallback({ ...base, failure: null })).toEqual({ switch: false, why: "unnamed" });
  });

  it("never switches after any work: a tool or text already ran, and a retry would repeat it", () => {
    for (const item of [{ kind: "assistant", text: "Half an answer" }, { kind: "dynamic_tool" }, { kind: "command" }, { kind: "file_change" }, { kind: "approval" }]) {
      expect(planFallback({ ...base, items: [{ kind: "user", text: "hi" }, item, { kind: "error" }] }), item.kind).toEqual({ switch: false, why: "did-work" });
    }
  });

  it("never switches after a tool or text, whatever words the error carries (coordinator review)", () => {
    // Two no longer read as a cause at all; two still do, and the work before them is what stops them.
    const shaped = [
      ["ENOENT: no such file overloaded.txt", "unnamed"],
      ["psql: could not authenticate to the database", "unnamed"],
      ['Tool failed: user asked "why did I hit my usage limit?"', "did-work"],
      ["Claude AI usage limit reached.", "did-work"],
    ] as const;
    for (const [message, why] of shaped) {
      for (const work of [{ kind: "dynamic_tool" }, { kind: "command" }, { kind: "assistant", text: "Let me check." }]) {
        expect(planFallback({ ...base, failure: failure(message), items: [{ kind: "user", text: "hi" }, work, { kind: "error" }] }), `${message} after ${work.kind}`).toEqual({ switch: false, why });
      }
    }
    // The one of them still named with no work before it (a usage limit asked about in words) is stopped by the work only.
    expect(planFallback({ ...base, failure: failure('Tool failed: user asked "why did I hit my usage limit?"'), items: [{ kind: "user", text: "hi" }, { kind: "dynamic_tool" }, { kind: "error" }] })).toEqual({ switch: false, why: "did-work" });
  });

  it("never switches a run that answered, still works, or was stopped", () => {
    expect(planFallback({ ...base, runStatus: "completed" })).toEqual({ switch: false, why: "not-failed" });
    expect(planFallback({ ...base, runStatus: "running" })).toEqual({ switch: false, why: "not-failed" });
    expect(planFallback({ ...base, runStatus: "interrupted" })).toEqual({ switch: false, why: "stopped" });
    expect(planFallback({ ...base, runStatus: "cancelled" })).toEqual({ switch: false, why: "stopped" });
  });

  it("one hop per message: the retry's own failure never switches, and a message never switches twice", () => {
    expect(fallbackRetryId("m1")).toBe("fallback:m1");
    expect(fallbackRetryCommandId("m1")).toBe("fallback-command:m1");
    expect(isFallbackRetry("fallback:m1")).toBe(true);
    expect(isFallbackRetry("m1")).toBe(false);
    expect(planFallback({ ...base, messageId: "fallback:m1" })).toEqual({ switch: false, why: "is-retry" });
    // A second look at the same failed run (a launcher restart) finds the ledger's record.
    expect(planFallback({ ...base, switches: [{ threadId: "t1", messageId: "m1", at: NOW - 5_000 }] })).toEqual({ switch: false, why: "already-switched" });
  });

  it("caps switches per chat per hour", () => {
    const full = Array.from({ length: MAX_SWITCHES_PER_HOUR }, (_, index) => ({ threadId: "t1", messageId: `old${index}`, at: NOW - SWITCH_WINDOW_MS + 1 + index }));
    expect(planFallback({ ...base, switches: full })).toEqual({ switch: false, why: "cap" });
    // Another chat's switches, or ones an hour old, don't count.
    expect(planFallback({ ...base, switches: full.map((entry) => ({ ...entry, threadId: "t2" })) })).toMatchObject({ switch: true });
    expect(planFallback({ ...base, switches: full.map((entry) => ({ ...entry, at: NOW - SWITCH_WINDOW_MS })) })).toMatchObject({ switch: true });
  });

  it("says when no picked model is usable", () => {
    expect(planFallback({ ...base, ready: [CLAUDE] })).toEqual({ switch: false, why: "no-candidate" });
    expect(planFallback({ ...base, failedAt: [{ instanceId: "codex-bots", model: "gpt-5.5", at: NOW - 1 }] })).toEqual({ switch: false, why: "no-candidate" });
  });
});

describe("shouldGoBack", () => {
  const episode = (reason: FallbackEpisode["reason"], until: number | null = null): FallbackEpisode => ({ reason, from: PRIMARY, to: GPT, at: NOW, until });

  it("goes back for the next message once the own model's provider is ready", () => {
    for (const reason of ["provider-down", "signed-out", "usage-limit"] as const) {
      expect(shouldGoBack({ episode: episode(reason), now: NOW + 1, primaryReady: true }), reason).toBe(true);
      expect(shouldGoBack({ episode: episode(reason), now: NOW + 1, primaryReady: false }), reason).toBe(false);
    }
  });

  it("stays on the fallback until a usage limit's named reset", () => {
    expect(shouldGoBack({ episode: episode("usage-limit", NOW + 5_000), now: NOW + 4_999, primaryReady: true })).toBe(false);
    expect(shouldGoBack({ episode: episode("usage-limit", NOW + 5_000), now: NOW + 5_000, primaryReady: true })).toBe(true);
  });
});

describe("fallbackNotice", () => {
  it("says, once, who could not answer, why, and who answered this one", () => {
    expect(fallbackNotice({ cause: "usage-limit", from: "Sonnet", to: "Opus", until: "3:40 PM" })).toBe("Sonnet could not answer (usage limit until 3:40 PM). Opus answered this one.");
    expect(fallbackNotice({ cause: "usage-limit", from: "Sonnet", to: "Opus" })).toBe("Sonnet could not answer (usage limit). Opus answered this one.");
    expect(fallbackNotice({ cause: "signed-out", from: "Claude Sonnet 5.5", to: "GPT-5.5" })).toBe("Claude Sonnet 5.5 could not answer (signed out). GPT-5.5 answered this one.");
    expect(fallbackNotice({ cause: "overloaded", from: "Sonnet", to: "Opus", until: "3:40 PM" })).toBe("Sonnet could not answer (overloaded). Opus answered this one.");
    expect(fallbackNotice({ cause: "network", from: "Sonnet", to: "GPT-5.5" })).toBe("Sonnet could not answer (no connection). GPT-5.5 answered this one.");
  });

  it("never uses the words people must not read", () => {
    for (const cause of ["usage-limit", "signed-out", "overloaded", "network"] as const) {
      expect(fallbackNotice({ cause, from: "A", to: "B", until: "9 AM" })).not.toMatch(/\bT3\b|\bthread\b|\brun\b|error|fail/i);
    }
  });
});
