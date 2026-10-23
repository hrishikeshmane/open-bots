/**
 * A Bot's channel chat in the feed (docs/hld/channels.md §5.2): a message the launcher delivered
 * from Slack shows the owner's own words on the owner's side with "via Slack", only because the
 * launcher's map names its message id; never from the envelope text or the item's fields.
 */
import type { ChatItem, ChatPendingApproval, ThreadChatView } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import { ledgerAttributionOf, runOrigin } from "../handoffs/index.ts";
import { CHANNEL_ATTRIBUTION, CHANNEL_PLACEHOLDER, createBotFeedDeriver, handoffCardNote, looksLikeChannelFrame, ONCE_ONLY_NOTE, type BotFeedRow, type FeedOptions } from "./feed.ts";

const T0 = "2026-10-22T09:00:00.000Z";
const at = (seconds: number) => `2026-10-22T09:${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}.000Z`;
let position = 0;
function item(kind: ChatItem["kind"], fields: Record<string, unknown> = {}): ChatItem {
  position += 1;
  return { id: `i${position}`, type: kind, status: "completed", title: null, runId: "r1", providerTurnId: "pt1", nativeId: null, parentItemId: null, position, visibility: "local", startedAt: at(position), completedAt: at(position + 1), updatedAt: at(position + 1), kind, ...fields } as unknown as ChatItem;
}
const user = (messageId: string, text: string, extra: Record<string, unknown> = {}) =>
  item("user", { messageId, text, attachments: [], inputIntent: "turn_start", createdBy: "user", creationSource: "server", scheduledTaskId: null, senderThreadId: null, ...extra });
const say = (text: string) => item("assistant", { messageId: `a-${position}`, text, streaming: false, attachments: [] });

function chat(items: ReadonlyArray<ChatItem>): ThreadChatView {
  return {
    threadId: "thread-slack",
    projectId: "p1",
    title: "Slack",
    model: { instanceId: "claude-bots", model: "claude" },
    runtimeMode: "approval-required",
    interactionMode: "default",
    sync: { status: "live", error: null },
    history: { hasMore: false, loading: false, error: null },
    runs: [{ id: "r1", ordinal: 1, status: "completed", userMessageId: "m-slack", requestedAt: T0, startedAt: T0, completedAt: at(90), workStartedAt: T0, queueHeld: false }],
    activity: { working: false, workStartedAt: null, runStatus: "completed", activeRunId: null, interruptibleRunId: null, lastError: null },
    items,
    pending: { approvals: [], questions: [] },
    requests: [],
    queue: { messages: [], held: false, canPromoteToSteer: false },
    capabilities: { steer: false, queue: true },
  } as unknown as ThreadChatView;
}

const ENVELOPE = '<channel-5b1e09aa surface="Slack" from="your owner" at="2026-10-22T09:14:03-07:00">\n<owner-5b1e09aa>can you summarize yesterday\'s notes?</owner-5b1e09aa>\nYour owner wrote this in Slack.\n</channel-5b1e09aa>';
const derive = (view: ThreadChatView, overrides: Partial<FeedOptions> = {}) => createBotFeedDeriver()(view, { expandedRunIds: new Set(), now: Date.parse(T0), locale: "en-US", timeZone: "UTC", ...overrides });
const users = (rows: ReadonlyArray<BotFeedRow>) => rows.filter((row): row is Extract<BotFeedRow, { kind: "user" }> => row.kind === "user");
const option = (entries: ReadonlyArray<readonly [string, string]>, surface: NonNullable<FeedOptions["channel"]>["surface"] = "slack"): NonNullable<FeedOptions["channel"]> => ({
  surface,
  messages: new Map(entries.map(([id, text]) => [id, { text, at: "2026-10-22T16:14:03.000Z" }] as const)),
});

describe("via Slack comes only from the launcher's map", () => {
  it("shows a delivered message as the owner's words, on the owner's side, via Slack", () => {
    const rows = derive(chat([user("m-slack", ENVELOPE), say("Here's the summary.")]), { channel: option([["m-slack", "can you summarize yesterday's notes?"]]) });
    const [row] = users(rows);
    expect(row).toMatchObject({ kind: "user", messageId: "m-slack", text: "can you summarize yesterday's notes?", attribution: "via Slack", channel: "slack", local: null, at: "2026-10-22T16:14:03.000Z" });
    expect(CHANNEL_ATTRIBUTION.slack).toBe("via Slack");
    // The envelope never reaches a bubble.
    expect(rows.some((entry) => JSON.stringify(entry).includes("<channel-"))).toBe(false);
  });

  it("says via Telegram, and Telegram's placeholder, in a Telegram chat", () => {
    const view = chat([user("m-tg", ENVELOPE), user("m-old", ENVELOPE.replaceAll("5b1e09aa", "0c0ffee1")), say("Done.")]);
    const rows = users(derive(view, { channel: option([["m-tg", "what's on today?"]], "telegram") }));
    expect(rows.map((row) => [row.text, row.attribution, row.channel ?? null])).toEqual([
      ["what's on today?", "via Telegram", "telegram"],
      [CHANNEL_PLACEHOLDER.telegram, null, "telegram"],
    ]);
    expect(CHANNEL_ATTRIBUTION.telegram).toBe("via Telegram");
    expect(CHANNEL_PLACEHOLDER.telegram).toBe("Message from Telegram");
    expect(handoffCardNote("handoff", null, "telegram")).toBe(`Asked from Telegram. ${ONCE_ONLY_NOTE}`);
  });

  it("leaves a message the map doesn't name exactly as today, however it looks", () => {
    const view = chat([user("m-typed", ENVELOPE, { creationSource: "web" }), user("m-server", "hello", { creationSource: "server" })]);
    const withMap = users(derive(view, { channel: option([["m-other", "not here"]]) }));
    const without = users(derive(view));
    expect(withMap).toEqual(without);
    expect(withMap.map((row) => [row.text, row.attribution, row.channel])).toEqual([
      [ENVELOPE, null, undefined],
      ["hello", "Sent by the server", undefined],
    ]);
  });

  it("never reads the attribution from the item's fields", () => {
    // An agent-made or another chat's message stays attributed as such unless the map names it.
    const view = chat([user("m-agent", "via Slack", { createdBy: "agent", senderThreadId: "t-x" })]);
    expect(users(derive(view, { channel: option([]) }))[0]).toMatchObject({ text: "via Slack", attribution: "Sent by another agent" });
    expect(users(derive(view, { channel: option([]) }))[0]?.channel).toBeUndefined();
  });

  it("never flashes the frame: before the first read, and for an old message the map lost", () => {
    const view = chat([user("m-old", ENVELOPE), user("m-slack", ENVELOPE.replaceAll("5b1e09aa", "0c0ffee1")), say("Here's the summary.")]);
    // The chat is the channel's (GET /v1/channels names it) but its messages aren't read yet.
    const before = derive(view, { channel: option([]) });
    expect(users(before).map((row) => [row.text, row.attribution, row.placeholder])).toEqual([
      [CHANNEL_PLACEHOLDER.slack, null, true],
      [CHANNEL_PLACEHOLDER.slack, null, true],
    ]);
    expect(CHANNEL_PLACEHOLDER.slack).toBe("Message from Slack");
    expect(JSON.stringify(before)).not.toContain("<channel-");
    // Read: the map names the newer one; the old one (pruned) stays the placeholder.
    const after = users(derive(view, { channel: option([["m-slack", "can you summarize yesterday's notes?"]]) }));
    expect(after.map((row) => [row.text, row.attribution, row.placeholder])).toEqual([
      [CHANNEL_PLACEHOLDER.slack, null, true],
      ["can you summarize yesterday's notes?", "via Slack", undefined],
    ]);
  });

  it("renders nothing for a frame-shaped message while the words aren't known yet (no flash)", () => {
    const view = chat([user("m-slack", ENVELOPE), say("Here's the summary.")]);
    const pending = derive(view, { channel: { ...option([]), pending: true } });
    expect(users(pending)).toEqual([]);
    expect(JSON.stringify(pending)).not.toContain("<channel-");
    expect(JSON.stringify(pending)).not.toContain(CHANNEL_PLACEHOLDER.slack);
    // A message the owner typed in the app is never held back.
    expect(users(derive(chat([user("m-typed", "hello", { creationSource: "web" })]), { channel: { ...option([]), pending: true } })).map((row) => row.text)).toEqual(["hello"]);
  });

  it("a placeholder only for the server's own frame-shaped message, and only in the channel chat", () => {
    expect(looksLikeChannelFrame(ENVELOPE)).toBe(true);
    expect(looksLikeChannelFrame("please read <channel-5b1e09aa> later")).toBe(false);
    expect(looksLikeChannelFrame("<channel-xyz>")).toBe(false);
    const view = chat([user("m-typed", ENVELOPE, { creationSource: "web" }), user("m-agent", ENVELOPE, { createdBy: "agent", senderThreadId: "t-x" })]);
    expect(users(derive(view, { channel: option([]) })).some((row) => row.placeholder)).toBe(false);
    expect(users(derive(chat([user("m-slack", ENVELOPE)]))).map((row) => row.text)).toEqual([ENVELOPE]);
  });

  it("without the option nothing changes (a chat that is no channel's)", () => {
    const view = chat([user("m-slack", ENVELOPE)]);
    expect(users(derive(view, { channel: null }))).toEqual(users(derive(view)));
  });
});

describe("a card in the channel chat says where it was asked", () => {
  const pending = [{ requestId: "req1", requestKind: "command", createdAt: T0, prompt: null, appName: null, options: null, nativeId: "call-1", providerTurnId: "pt1", runId: "r1", live: true } as ChatPendingApproval];
  const command = (nativeId: string) => item("command", { status: "running", nativeId, command: "touch notes/a.txt", program: "touch", exitCode: null, failed: false, outputOmitted: false, workspacePreparation: false });
  const withCard = (): ThreadChatView => ({
    ...chat([user("m-slack", ENVELOPE), command("call-1"), item("approval", { requestId: "req1", requestKind: "command", nativeId: "call-1", status: "pending", prompt: null, appName: null, options: null })]),
    pending: { approvals: pending, questions: [] },
  }) as unknown as ThreadChatView;
  // The launcher names the Slack chat among the ledger's chats: every run in it is handoff-class.
  const ledger: NonNullable<FeedOptions["handoffs"]> = { delivered: new Map(), origin: () => "handoff", nameOf: (id) => id, answers: new Map() };
  const card = (rows: ReadonlyArray<BotFeedRow>) => rows.find((row): row is Extract<BotFeedRow, { kind: "approval" }> => row.kind === "approval");

  it("reads 'Asked from Slack' with the channel option, the handoff wording without it", () => {
    expect(handoffCardNote("handoff", null, "slack")).toBe(`Asked from Slack. ${ONCE_ONLY_NOTE}`);
    expect(handoffCardNote("handoff", "Research Analyst")).toBe(`Asked during a handoff from Research Analyst. ${ONCE_ONLY_NOTE}`);
    expect(handoffCardNote("room", "Launch crew", "slack")).toBe(`Asked in Launch crew. ${ONCE_ONLY_NOTE}`);
    expect(handoffCardNote("unknown", null, "slack")).toBe("OpenBots can't tell what started this, so each card is answered on its own.");
    expect(handoffCardNote("owner", null, "slack")).toBeNull();
    const slack = card(derive(withCard(), { handoffs: ledger, channel: option([["m-slack", "hi"]]) }));
    expect(slack?.note).toBe(`Asked from Slack. ${ONCE_ONLY_NOTE}`);
    expect(slack?.actions.map((action) => action.decision)).toEqual(["accept", "decline"]);
    expect(card(derive(withCard(), { handoffs: ledger }))?.note).toBe(`Asked during a handoff. ${ONCE_ONLY_NOTE}`);
  });

  it("is channel-class from the launcher's named chat alone: Allow once and Deny only, never this session or always", () => {
    const view = withCard();
    // GET /v1/handoffs names the Slack chat (`recordId: "channel:slack"`): bot-web's attribution, built for real.
    const attribution = ledgerAttributionOf([], true, [view.threadId]);
    const origin = (runId: string | null) => runOrigin(view, runId, attribution);
    expect(origin("r1")).toBe("handoff");
    const row = card(derive(view, { handoffs: { delivered: new Map(), origin, nameOf: (id) => id, answers: new Map() }, channel: option([["m-slack", "hi"]]) }));
    expect(row?.actions.map((action) => action.decision)).toEqual(["accept", "decline"]);
    expect(JSON.stringify(row?.actions)).not.toMatch(/acceptForSession|always|rule/i);
  });
});
