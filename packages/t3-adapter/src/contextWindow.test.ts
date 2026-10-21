import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  contextWindowLabel,
  contextWindowView,
  deriveLatestContextWindowSnapshot,
  formatContextWindowCost,
  formatContextWindowPercentage,
  formatContextWindowTokens,
  latestProviderTurnTokenUsage,
} from "./contextWindow.ts";
import { isResumeCompactionQuestion, keepEverythingAnswers, presentResumeCompaction, RESUME_COMPACTION_ANSWERS } from "./resumeCompaction.ts";

const compaction = (id: string, extra: Record<string, unknown> = {}) => ({
  item: {
    id: id as never,
    threadId: "thread-1" as never,
    runId: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    status: "completed",
    title: null,
    startedAt: null,
    completedAt: null,
    updatedAt: DateTime.makeUnsafe("2026-06-20T00:00:00.000Z"),
    type: "compaction",
    driver: null,
    beforeTokenCount: 10_000,
    afterTokenCount: 2_000,
    ...extra,
  } as never,
});

// T3's own cases (apps/web/src/lib/contextWindow.test.ts @ 88d104a3).
describe("V2 context window presentation (T3's cases)", () => {
  it("uses retained compaction token data when available", () => {
    const snapshot = deriveLatestContextWindowSnapshot([compaction("compaction-1")]);
    expect(snapshot?.usedTokens).toBe(2_000);
    expect(snapshot?.totalProcessedTokens).toBe(10_000);
  });

  it("prefers current provider usage and preserves ACP cost", () => {
    const snapshot = deriveLatestContextWindowSnapshot([], undefined, {
      contextUsage: { usedTokens: 2_500, maxTokens: 10_000, cost: { amount: 0.42, currency: "USD" } },
      updatedAt: DateTime.makeUnsafe("2026-08-23T00:00:00.000Z"),
    });
    expect(snapshot).toMatchObject({ usedTokens: 2_500, maxTokens: 10_000, remainingTokens: 7_500, usedPercentage: 25, cost: { amount: 0.42, currency: "USD" } });
  });

  it("formats compact token values", () => {
    expect(formatContextWindowTokens(1_500)).toBe("1.5k");
  });

  it.each([
    [999_499, "999k"],
    [999_500, "1m"],
    [999_999, "1m"],
    [1_000_000, "1m"],
    [1_100_000, "1.1m"],
  ])("formats %d tokens as %s at the million boundary", (tokens, expected) => {
    expect(formatContextWindowTokens(tokens)).toBe(expected);
  });

  it("prefers the provider's live report over compaction items", () => {
    const snapshot = deriveLatestContextWindowSnapshot([compaction("c")], { usedTokens: 42_000, maxTokens: 200_000, inputTokens: 40_000, outputTokens: 2_000, updatedAt: "2026-08-27T00:00:00.000Z" });
    expect(snapshot?.usedTokens).toBe(42_000);
    expect(snapshot?.maxTokens).toBe(200_000);
    expect(snapshot?.remainingTokens).toBe(158_000);
    expect(snapshot?.usedPercentage).toBe(21);
  });

  it("handles a report without a known context window", () => {
    const snapshot = deriveLatestContextWindowSnapshot([], { usedTokens: 42_000, updatedAt: "2026-08-27T00:00:00.000Z" });
    expect(snapshot?.maxTokens).toBeNull();
    expect(snapshot?.usedPercentage).toBeNull();
  });

  it("picks the newest report, not the last turn in snapshot order", () => {
    const usage = (usedTokens: number, updatedAt: string) => ({ tokenUsage: { usedTokens, updatedAt } });
    const latest = latestProviderTurnTokenUsage([usage(300_000, "2026-06-20T12:00:00.000Z"), {}, usage(90_000, "2026-06-20T09:00:00.000Z")]);
    expect(latest?.usedTokens).toBe(300_000);
  });

  it("keeps ordinary and sub-cent ACP costs readable", () => {
    expect(formatContextWindowCost({ amount: 1.5, currency: "USD" })).toBe("USD 1.50");
    expect(formatContextWindowCost({ amount: 0.0042, currency: "USD" })).toBe("USD 0.0042");
  });
});

describe("contextWindowView (the ring's numbers)", () => {
  it("reads 62% · 124k/200k", () => {
    const view = contextWindowView([], { usedTokens: 124_000, maxTokens: 200_000, updatedAt: "2026-10-21T09:00:00.000Z" });
    expect(view).not.toBeNull();
    expect(contextWindowLabel(view!)).toBe("62% · 124k/200k");
    expect(view?.compactions).toBe(0);
  });

  it("shows tokens only without a window size", () => {
    const view = contextWindowView([], { usedTokens: 4_200, updatedAt: "2026-10-21T09:00:00.000Z" });
    expect(contextWindowLabel(view!)).toBe("4.2k");
  });

  it("counts completed summaries and the newest one's time", () => {
    const view = contextWindowView(
      [
        compaction("a", { completedAt: DateTime.makeUnsafe("2026-10-19T08:00:00.000Z") }),
        compaction("b", { status: "inProgress" }),
        compaction("c", { completedAt: DateTime.makeUnsafe("2026-10-20T08:00:00.000Z") }),
      ],
      { usedTokens: 30_000, maxTokens: 200_000, updatedAt: "2026-10-21T09:00:00.000Z" },
    );
    expect(view?.compactions).toBe(2);
    expect(view?.lastCompactedAt).toBe("2026-10-20T08:00:00.000Z");
  });

  it("is null before the provider reports anything", () => {
    expect(contextWindowView([])).toBeNull();
  });

  it("formats small percentages with one decimal, as T3's meter", () => {
    expect(formatContextWindowPercentage(4.25)).toBe("4.3%");
    expect(formatContextWindowPercentage(62.4)).toBe("62%");
    expect(formatContextWindowPercentage(null)).toBeNull();
  });
});

describe("Claude's resume question", () => {
  const t3Question = "This session is 2h 5m old and uses 140,000 tokens. Compact it before continuing?";
  const base = { id: t3Question, header: "Resume session", question: t3Question, options: [], multiSelect: false, allowCustomAnswer: true, required: true, initialAnswer: null };

  it("recognises T3's exact question and nothing like it", () => {
    expect(isResumeCompactionQuestion(t3Question)).toBe(true);
    expect(isResumeCompactionQuestion("This session is long. Compact it before continuing?")).toBe(false);
    expect(isResumeCompactionQuestion(`Bot says: ${t3Question}`)).toBe(false);
  });

  it("is shown as Tidy up / Keep everything, with T3's values", () => {
    const shown = presentResumeCompaction(base);
    expect(shown.kind).toBe("resume-compaction");
    expect(shown.question).toBe("This chat is long. Tidy it up first?");
    expect(shown.options.map((option) => [option.label, option.value])).toEqual([
      ["Tidy up", RESUME_COMPACTION_ANSWERS.compact],
      ["Keep everything", RESUME_COMPACTION_ANSWERS.keep],
    ]);
    expect(shown.allowCustomAnswer).toBe(false);
    expect(shown.id).toBe(t3Question);
    // What a person reads never says "compact".
    expect([shown.header, shown.question, ...shown.options.flatMap((option) => [option.label, option.description])].join(" ")).not.toMatch(/compact/i);
  });

  it("leaves a Bot's own question as it is", () => {
    const own = { ...base, id: "q1", question: "Which venue?" };
    expect(presentResumeCompaction(own)).toBe(own);
  });

  it("answers Keep everything for a routine run, only for T3's question", () => {
    expect(keepEverythingAnswers([presentResumeCompaction(base)])).toEqual({ [t3Question]: "Keep full history" });
    expect(keepEverythingAnswers([{ ...base, id: "q1", question: "Which venue?" }])).toBeNull();
    expect(keepEverythingAnswers([])).toBeNull();
  });
});

describe("supportsCompact (Tidy up offered)", () => {
  it("is T3's rule (the provider lists compact), never on an ACP-registry agent T3 can't compact", async () => {
    const { supportsCompact } = await import("./providers.ts");
    const compact = [{ name: "compact", description: "" }];
    expect(supportsCompact({ driver: "claudeAgent", slashCommands: compact } as never)).toBe(true);
    expect(supportsCompact({ driver: "codex", slashCommands: compact } as never)).toBe(true);
    expect(supportsCompact({ driver: "claudeAgent", slashCommands: [] } as never)).toBe(false);
    expect(supportsCompact({ driver: "acpRegistry", slashCommands: compact } as never)).toBe(false);
  });
});
