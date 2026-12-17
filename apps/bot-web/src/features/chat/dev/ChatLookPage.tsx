/**
 * Dev-only (`/dev/chat-look`, Vite dev builds): two 1:1 chats with Bots of different colours over
 * the real feed, so QA can compare the chat's look in both themes and sizes without a model call.
 * `?bot=coach` or `?bot=trading` shows one chat at full height (a phone). `&live=1` plays a turn
 * through the real live path on a `chat-look:play` event: your message arrives, then the reply
 * streams in words (motion and layout-shift checks without a model). Buttons do nothing here.
 */
import { createBotFeedDeriver } from "@open-bots/bot-kit/chat";
import type { ChatItem, ThreadChatView } from "@open-bots/t3-adapter";
import { useEffect, useMemo, useState, type CSSProperties } from "react";

import { usePrefs } from "~/lib/prefs";

import { Feed } from "../Feed";
import type { FeedActions } from "../FeedRow";
import type { MessageActions } from "../MessageRows";

const T0 = "2026-10-14T16:40:00.000Z";
const pad = (value: number) => String(value).padStart(2, "0");
const at = (seconds: number) => {
  const total = 16 * 3_600 + 40 * 60 + seconds;
  return `2026-10-14T${pad(Math.floor(total / 3_600))}:${pad(Math.floor((total % 3_600) / 60))}:${pad(total % 60)}.000Z`;
};

interface Turn {
  readonly user: string;
  readonly replies: ReadonlyArray<string>;
  /** The last reply is still streaming. */
  readonly streaming?: boolean | undefined;
}

function chat(id: string, turns: ReadonlyArray<Turn>): ThreadChatView {
  const items: Array<ChatItem> = [];
  const runs: Array<ThreadChatView["runs"][number]> = [];
  const base = { status: "completed", title: null, providerTurnId: "pt", nativeId: null, parentItemId: null, visibility: "local" };
  turns.forEach((turn, index) => {
    const runId = `${id}-r${index}`;
    const push = (kind: ChatItem["kind"], fields: Record<string, unknown>) => {
      const position = items.length + 1;
      items.push({ ...base, id: `${id}-${position}`, type: kind, kind, runId, position, startedAt: at(position * 20), completedAt: at(position * 20 + 1), updatedAt: at(position * 20 + 1), ...fields } as unknown as ChatItem);
    };
    push("user", { messageId: `${id}-m${index}`, text: turn.user, attachments: [], inputIntent: "turn_start", createdBy: "user", creationSource: "web", scheduledTaskId: null, senderThreadId: null });
    turn.replies.forEach((reply, at) => push("assistant", { messageId: `${id}-a${index}-${at}`, text: reply, streaming: turn.streaming === true && at === turn.replies.length - 1, attachments: [] }));
    runs.push({ id: runId, ordinal: index + 1, status: turn.streaming ? "running" : "completed", userMessageId: `${id}-m${index}`, requestedAt: T0, startedAt: T0, completedAt: at(900), workStartedAt: T0, queueHeld: false } as never);
  });
  return {
    threadId: id as never,
    projectId: id as never,
    title: id,
    model: { instanceId: "claude-bots", model: "claude" },
    runtimeMode: "full-access",
    interactionMode: "default",
    sync: { status: "live", error: null },
    history: { hasMore: false, loading: false, error: null },
    runs,
    activity: { working: false, workStartedAt: null, runStatus: "completed", activeRunId: null, interruptibleRunId: null, lastError: null },
    items,
    pending: { approvals: [], questions: [] },
    requests: [],
    queue: { messages: [], held: false, canPromoteToSteer: false },
    capabilities: { steer: true, queue: true },
  } as unknown as ThreadChatView;
}

const LIVE_REPLY =
  "Short version: walk twenty minutes after lunch, keep your bedtime inside the same half hour, and drink water before coffee. **Why it works:** the walk flattens the afternoon dip, a steady bedtime does more for sleep than its length, and the water stops the 3 PM headache. I'll check your numbers on Friday and tell you which one moved.";

const COACH_TURNS: ReadonlyArray<Turn> = [
  { user: "I'm on iPhone now. How can you sync with Apple Health?", replies: [
        "There's no direct live link between me and Apple Health, but from your iPhone you've got two easy options.\n\n**Send me everything now:** open the Health app, tap your profile picture, scroll down to **Export All Health Data**, and tap Export. Save the zip to Files, then attach it here.\n\n**Keep me updated automatically:** a Shortcut that runs every night and emails me your steps, workouts, heart rate and sleep.\n\nI'd start with the export so we have your history, then add the nightly sync.",
      ] },
      { user: "Do the nightly sync.", replies: ["👍", "Set. I'll read your numbers each night and only message you when something moves."] },
];

/** The live turn at `step` (0: not sent; 1: sent; then one more word each step until the reply is whole). */
function liveTurns(step: number): ReadonlyArray<Turn> {
  if (step === 0) return COACH_TURNS;
  const words = LIVE_REPLY.split(" ");
  const shown = Math.max(0, step - 2);
  const user = "Three small habits for this week?";
  if (shown === 0) return [...COACH_TURNS, { user, replies: [], streaming: true }];
  return [...COACH_TURNS, { user, replies: [words.slice(0, shown).join(" ")], streaming: shown < words.length }];
}

const CHATS = [
  {
    id: "coach",
    bot: { name: "Coach", shape: "triangle", color: "#e2477a" },
    view: chat("coach", COACH_TURNS),
  },
  {
    id: "trading",
    bot: { name: "Trading Bot", shape: "drop", color: "#3fb68b" },
    view: chat("trading", [
      { user: "do you have my robinhood?", replies: ["Robinhood is installed but not signed in yet. Sign in above and I'll take a look at your positions."] },
      { user: "signed in. how's the week looking?", replies: ["Up **2.4%** this week, mostly from two names:\n\n| Ticker | Week | Weight |\n| --- | --- | --- |\n| NVDA | +6.1% | 18% |\n| AAPL | +1.9% | 12% |\n\nNothing needs you today."] },
    ]),
  },
] as const;

const noop = async () => null;
const controllerFor = (rows: ReturnType<ReturnType<typeof createBotFeedDeriver>>) =>
  ({
    rows,
    chat: { history: { hasMore: false, loading: false, error: null }, sync: { status: "live", error: null } },
    respond: noop,
    answer: noop,
    dismiss: noop,
    answerSecret: noop,
    toggleRun: () => {},
    loadWork: async () => null,
    retryLocal: () => {},
    sentAt: null,
    sentHere: new Set<string>(),
    fullFetch: new Map(),
    retryFullInput: () => {},
    stop: noop,
    loadEarlier: async () => "noop",
  }) as never;

const feedActions: FeedActions = { onEditDraft: () => {}, onRetryRun: () => {} };

const messageActions = (threadId: string, botName: string, phone: boolean): MessageActions => ({
  environmentId: "dev",
  threadId,
  botName,
  phone,
  canSend: true,
  onQuote: () => {},
  onSendAgain: () => {},
  onEdit: () => {},
  onOpenQuote: () => true,
});

/**
 * The live turn's step: 0 until a `chat-look:play` event (so a capture is set up first), then one
 * more every 60 ms (a word a step once it streams).
 */
function useLiveStep(live: boolean): number {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (!live) return;
    const end = LIVE_REPLY.split(" ").length + 2;
    let timer: number | undefined;
    const tick = () =>
      setStep((current) => {
        if (current + 1 < end) timer = window.setTimeout(tick, 60);
        return current + 1;
      });
    window.addEventListener("chat-look:play", tick, { once: true });
    return () => {
      window.removeEventListener("chat-look:play", tick);
      window.clearTimeout(timer);
    };
  }, [live]);
  return step;
}

export function ChatLookPage() {
  const prefs = usePrefs();
  const params = new URLSearchParams(window.location.search);
  const only = params.get("bot");
  const step = useLiveStep(params.get("live") === "1");
  const phone = window.matchMedia("(max-width: 767px)").matches;
  const shown = useMemo(() => CHATS.filter((entry) => only === null || entry.id === only), [only]);
  // One deriver per chat, as a real chat keeps: rows that didn't change stay the same objects.
  const derivers = useMemo(() => new Map(CHATS.map((entry) => [entry.id, createBotFeedDeriver()])), []);
  const rows = useMemo(
    () =>
      shown.map((entry) =>
        derivers.get(entry.id)!(entry.id === "coach" && step > 0 ? chat("coach", liveTurns(step)) : entry.view, { expandedRunIds: new Set(), now: Date.parse("2026-10-14T18:00:00Z"), locale: "en-US", timeZone: "UTC" }),
      ),
    [derivers, shown, step],
  );
  return (
    <div className="grid min-h-0 flex-1 gap-px bg-border md:grid-flow-col md:auto-cols-fr" data-testid="chat-look">
      {shown.map((entry, index) => (
        <div
          className="relative flex min-h-0 flex-col bg-canvas"
          data-bot-scope=""
          data-bubbles={prefs.accent === "bot" ? "tinted" : "plain"}
          data-chat-ready=""
          key={entry.id}
          style={{ "--bot": entry.bot.color } as CSSProperties}
        >
          <Feed actions={feedActions} bot={entry.bot} bottomInset={24} controller={controllerFor(rows[index]!)} empty={null} environmentId={"dev" as never} messageActions={messageActions(entry.id, entry.bot.name, phone)} />
        </div>
      ))}
    </div>
  );
}
