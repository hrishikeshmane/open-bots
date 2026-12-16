/**
 * The fallback switch in the feed (docs/design/fallback.md "What the chat shows"): the failed
 * message shows once, its error card goes, the server's "Switched to" chips around the switch go,
 * and one note says who could not answer, why, and who answered this one.
 */
import type { ChatItem, ThreadChatView } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import { FALLBACK_ANSWER_WAIT_MS, fallbackAnswering, fallbackTryAgainIds } from "../fallback/index.ts";
import { createBotFeedDeriver } from "./feed.ts";
import type { BotFeedRow, FeedOptions } from "./feedRows.ts";
import { modelNameKey } from "./feedRules.ts";

const T0 = "2026-12-14T15:00:00.000Z";
const at = (seconds: number) => `2026-12-14T15:${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}.000Z`;
let position = 0;
function item(kind: ChatItem["kind"], runId: string | null, fields: Record<string, unknown> = {}): ChatItem {
  position += 1;
  return { id: `i${position}`, type: kind, status: "completed", title: null, runId, providerTurnId: null, nativeId: null, parentItemId: null, position, visibility: "local", startedAt: at(position), completedAt: at(position + 1), updatedAt: at(position + 1), kind, ...fields } as unknown as ChatItem;
}
const user = (runId: string, messageId: string, text: string) => item("user", runId, { messageId, text, attachments: [], inputIntent: "turn_start", createdBy: "user", creationSource: "web", scheduledTaskId: null, senderThreadId: null });
const say = (runId: string, text: string) => item("assistant", runId, { messageId: `a-${position}`, text, streaming: false, attachments: [] });
const failure = (runId: string, message: string, resetAt: string | null = null) => item("error", runId, { status: "failed", failureClass: "provider_error", code: "-32603", message, retryable: null, resetAt, retry: null });
const handoff = (toProviderInstanceId: string, toModel: string) => item("handoff", null, { toProviderInstanceId, toModel });

const run = (id: string, userMessageId: string, status: string, instanceId: string, model: string) => ({ id, ordinal: 1, status, userMessageId, requestedAt: T0, startedAt: T0, completedAt: at(60) as string | null, workStartedAt: T0, queueHeld: false, instanceId, model });
function chat(runs: ReadonlyArray<ReturnType<typeof run>>, items: ReadonlyArray<ChatItem>): ThreadChatView {
  return {
    threadId: "t1",
    projectId: "p1",
    title: "Scout",
    model: { instanceId: "claude-bots", model: "claude-sonnet-5-5" },
    runtimeMode: "approval-required",
    interactionMode: "default",
    sync: { status: "live", error: null },
    history: { hasMore: false, loading: false, error: null },
    runs,
    activity: { working: false, workStartedAt: null, runStatus: "completed", activeRunId: null, interruptibleRunId: null, lastError: null },
    items,
    pending: { approvals: [], questions: [] },
    requests: [],
    queue: { messages: [], held: false, canPromoteToSteer: false },
    capabilities: { steer: false, queue: true },
  } as unknown as ThreadChatView;
}
const modelNames = new Map([
  [modelNameKey("claude-bots", "claude-sonnet-5-5"), "Claude Sonnet 5.5"],
  [modelNameKey("claude-bots", "claude-opus-5-5"), "Claude Opus 5.5"],
  [modelNameKey("codex-bots", "gpt-5.5"), "GPT-5.5"],
]);
const derive = (view: ThreadChatView, overrides: Partial<FeedOptions> = {}) => createBotFeedDeriver()(view, { expandedRunIds: new Set(), now: Date.parse(T0), locale: "en-US", timeZone: "UTC", modelNames, ...overrides });
const kinds = (rows: ReadonlyArray<BotFeedRow>) => rows.map((row) => (row.kind === "chip" ? `chip:${row.text}${row.strong ? ` ${row.strong}` : ""}` : row.kind === "user" ? `user:${row.text}` : row.kind === "assistant" ? `assistant:${(row as { text?: string }).text ?? ""}` : row.kind));

describe("a fallback's switch in the feed", () => {
  it("shows the message once, one note, and the answer: no error card, no switch chips", () => {
    const view = chat(
      [run("r1", "m1", "failed", "claude-bots", "claude-sonnet-5-5"), run("r2", "fallback:m1", "completed", "codex-bots", "gpt-5.5"), run("r3", "m2", "completed", "claude-bots", "claude-sonnet-5-5")],
      [user("r1", "m1", "Summarise my inbox"), failure("r1", "Claude AI usage limit reached."), handoff("codex-bots", "gpt-5.5"), user("r2", "fallback:m1", "Summarise my inbox"), say("r2", "Three new threads."), handoff("claude-bots", "claude-sonnet-5-5"), user("r3", "m2", "Thanks"), say("r3", "Any time.")],
    );
    const rows = kinds(derive(view));
    expect(rows.filter((row) => row === "user:Summarise my inbox")).toHaveLength(1);
    expect(rows).toContain("chip:Claude Sonnet 5.5 could not answer (usage limit). GPT-5.5 answered this one.");
    expect(rows.some((row) => row.startsWith("chip:Switched to"))).toBe(false);
    expect(rows).not.toContain("error");
    expect(rows.indexOf("user:Summarise my inbox")).toBeLessThan(rows.indexOf("chip:Claude Sonnet 5.5 could not answer (usage limit). GPT-5.5 answered this one."));
    expect(rows).toContain("user:Thanks");
  });

  it("says until when a usage limit named its reset, as the usage card words it", () => {
    const view = chat(
      [run("r1", "m1", "failed", "claude-bots", "claude-sonnet-5-5"), run("r2", "fallback:m1", "completed", "claude-bots", "claude-opus-5-5")],
      [user("r1", "m1", "Hi"), failure("r1", "You've hit your limit", "2026-12-14T15:40:00.000Z"), user("r2", "fallback:m1", "Hi"), say("r2", "Hello.")],
    );
    expect(kinds(derive(view)).find((row) => row.startsWith("chip:Claude Sonnet"))).toBe("chip:Claude Sonnet 5.5 could not answer (usage limit until Mon 3:40 PM). Claude Opus 5.5 answered this one.");
  });

  it("shows the retry's own card when the fallback failed too, and never the first one's", () => {
    const view = chat(
      [run("r1", "m1", "failed", "claude-bots", "claude-sonnet-5-5"), run("r2", "fallback:m1", "failed", "codex-bots", "gpt-5.5")],
      [user("r1", "m1", "Hi"), failure("r1", "API Error: Connection error."), user("r2", "fallback:m1", "Hi"), failure("r2", "API Error: Connection error.")],
    );
    const rows = derive(view);
    expect(rows.filter((row) => row.kind === "error")).toHaveLength(1);
    expect(rows.find((row) => row.kind === "error")).toMatchObject({ runId: "r2" });
  });

  it("says another sign-in answered when both list the model under one name", () => {
    const view = chat(
      [run("r1", "m1", "failed", "claude-bots", "claude-sonnet-5-5"), run("r2", "fallback:m1", "completed", "claude-key", "claude-sonnet-5-5")],
      [user("r1", "m1", "Hi"), failure("r1", "Claude AI usage limit reached."), user("r2", "fallback:m1", "Hi"), say("r2", "Hello.")],
    );
    const names = new Map([...modelNames, [modelNameKey("claude-key", "claude-sonnet-5-5"), "Claude Sonnet 5.5"]]);
    expect(kinds(derive(view, { modelNames: names }))).toContain("chip:Claude Sonnet 5.5 could not answer (usage limit). The same model on another sign-in answered this one.");
  });

  it("leaves a chat with no switch exactly as it was", () => {
    const view = chat([run("r1", "m1", "failed", "claude-bots", "claude-sonnet-5-5")], [user("r1", "m1", "Hi"), failure("r1", "Claude AI usage limit reached."), handoff("codex-bots", "gpt-5.5")]);
    const rows = kinds(derive(view));
    expect(rows).toContain("error");
    expect(rows.some((row) => row.startsWith("chip:Switched to"))).toBe(true);
  });
});

describe("while the switch is due, the failure card can't race it (coordinator review)", () => {
  const PICKED = { kind: "list", models: [{ instanceId: "codex-bots", model: "gpt-5.5" }] } as const;
  const failedChat = () => chat([run("r1", "m1", "failed", "claude-bots", "claude-sonnet-5-5")], [user("r1", "m1", "Summarise my inbox"), failure("r1", "API Error: Connection error.")]);
  // The run ended at T0 + 60 s (run fixture's completedAt).
  const ended = Date.parse(T0) + 60_000;

  it("shows one line asking the fallback and no card to press, for the wait", () => {
    const rows = derive(failedChat(), { fallback: PICKED, now: ended + 1_000 });
    expect(rows.some((row) => row.kind === "error")).toBe(false);
    expect(kinds(rows)).toContain("chip:Claude Sonnet 5.5 could not answer (no connection). Asking GPT-5.5…");
  });

  it("is today's card, with Try again, once the wait is over or with no fallback picked", () => {
    for (const options of [{ fallback: PICKED, now: ended + FALLBACK_ANSWER_WAIT_MS }, { fallback: null, now: ended + 1_000 }]) {
      const card = derive(failedChat(), options).find((row) => row.kind === "error");
      expect(card).toMatchObject({ canRetry: true, action: "check-connection" });
    }
  });

  it("offers no Try again in the beat between the error landing and its run ending (qa-5: one frame of it in 15 of 20 runs)", () => {
    // The error item comes a render before the run's own status: the run still reads as live.
    for (const status of ["running", "starting", "waiting"]) {
      const view = chat([{ ...run("r1", "m1", status, "claude-bots", "claude-sonnet-5-5"), completedAt: null }], [user("r1", "m1", "Summarise my inbox"), failure("r1", "API Error: Connection error.")]);
      const rows = derive(view, { fallback: PICKED, now: ended - 30_000 });
      expect(rows.some((row) => row.kind === "error")).toBe(false);
      expect(kinds(rows)).toContain("chip:Claude Sonnet 5.5 could not answer (no connection). Asking GPT-5.5…");
    }
  });

  it("still shows a live run's card where the switch would not take it: no fallback, or work after the error", () => {
    const live = { ...run("r1", "m1", "running", "claude-bots", "claude-sonnet-5-5"), completedAt: null };
    const noFallback = derive(chat([live], [user("r1", "m1", "Hi"), failure("r1", "API Error: Connection error.")]), { fallback: null, now: ended - 30_000 });
    expect(noFallback.some((row) => row.kind === "error")).toBe(true);
    // The run went on after the error (it is not the run's last item): not the beat before its end.
    const wentOn = derive(chat([live], [user("r1", "m1", "Hi"), failure("r1", "API Error: Connection error."), say("r1", "Back again")]), { fallback: PICKED, now: ended - 30_000 });
    expect(kinds(wentOn).some((row) => row.startsWith("chip:") && row.includes("Asking"))).toBe(false);
  });

  it("derives again when the wait ends, though the chat did not change", () => {
    const deriver = createBotFeedDeriver();
    const view = failedChat();
    const base = { expandedRunIds: new Set<string>(), locale: "en-US", timeZone: "UTC", modelNames, fallback: PICKED };
    expect(deriver(view, { ...base, now: ended + 1_000 }).some((row) => row.kind === "error")).toBe(false);
    expect(deriver(view, { ...base, now: ended + FALLBACK_ANSWER_WAIT_MS + 1 }).some((row) => row.kind === "error")).toBe(true);
  });

  it("never waits for a failure the switch won't take: unnamed, after work, or a retry's own", () => {
    const unnamed = chat([run("r1", "m1", "failed", "claude-bots", "claude-sonnet-5-5")], [user("r1", "m1", "Hi"), failure("r1", "Fake agent: scripted failure")]);
    const worked = chat([run("r1", "m1", "failed", "claude-bots", "claude-sonnet-5-5")], [user("r1", "m1", "Hi"), say("r1", "Half"), failure("r1", "API Error: Connection error.")]);
    for (const view of [unnamed, worked]) expect(derive(view, { fallback: PICKED, now: ended + 1_000 }).some((row) => row.kind === "error")).toBe(true);
  });

  it("Try again sends with the switch's own ids, so the server keeps one message", () => {
    expect(fallbackTryAgainIds(failedChat(), PICKED)).toEqual({ messageId: "fallback:m1", commandId: "fallback-command:m1" });
    expect(fallbackTryAgainIds(failedChat(), null)).toBeNull();
    expect(fallbackAnswering(failedChat(), PICKED, ended + 1_000)).toEqual({ runId: "r1", cause: "network", until: ended + FALLBACK_ANSWER_WAIT_MS });
  });

  it("shows a Try again that beat the switch to the server as an ordinary retry, not a switch", () => {
    const view = chat(
      [run("r1", "m1", "failed", "claude-bots", "claude-sonnet-5-5"), run("r2", "fallback:m1", "completed", "claude-bots", "claude-sonnet-5-5")],
      [user("r1", "m1", "Hi"), failure("r1", "API Error: Connection error."), user("r2", "fallback:m1", "Hi"), say("r2", "Hello.")],
    );
    const rows = kinds(derive(view, { fallback: PICKED, now: ended + 1_000 }));
    expect(rows.some((row) => row.includes("answered this one"))).toBe(false);
    expect(rows.filter((row) => row === "user:Hi")).toHaveLength(2);
  });
});
