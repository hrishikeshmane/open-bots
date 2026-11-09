/**
 * Handoffs in a Bot's chat (docs/hld/handoffs-rooms.md §2.1): the card where the sender wrote its
 * block, the receiver's peer bubble, the answer's row under the reply that answers, and what the
 * feed needs from the launcher's ledger (`~/lib/handoffs`). The ledger alone decides who spoke:
 * a block without a record is only "waiting for OpenBots" (or unusable, with the reason); a
 * message the ledger doesn't name is the owner's.
 */
import type { BotFeedRow, FeedOptions } from "@open-bots/bot-kit/chat";
import { dockPositionLabel, formatClock } from "@open-bots/bot-kit/chat";
import { handoffView, parseHandoffBlock, peerText, type HandoffAction, type HandoffBot, type HandoffRecord } from "@open-bots/bot-kit/handoffs";
import { HandoffAnswerLine, HandoffCard, PeerBubble, type HandoffCardAction, type HandoffCardView } from "@open-bots/bot-ui/chat/HandoffCard";
import type { BotIdentity } from "@open-bots/bot-ui/chat/FeedRows";
import type { ThreadChatView } from "@open-bots/t3-adapter";
import { chatPathSegment } from "@open-bots/bot-kit/bots";
import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";

import { useIsPhoneCredential } from "../../connection/control";
import { deliveredMessages, runOrigin } from "@open-bots/bot-kit/handoffs";
import { ledgerAttribution, tapHandoff, useAwaitedHandoff, type BotHandoffs, type HandoffTap } from "../../lib/handoffs";
import { useBotDirectory } from "../../lib/bots";

/** What a Bot chat's handoff rows know and do; null in a chat that is no Bot's. */
export interface HandoffChatContext {
  readonly slug: string;
  readonly threadId: string;
  /** Blocks become handoffs only from the Bot's home chat (phase 1). */
  readonly isHome: boolean;
  readonly handoffs: BotHandoffs;
  readonly byKey: ReadonlyMap<string, HandoffRecord>;
  readonly identityOf: (botId: string) => BotIdentity;
  readonly bots: ReadonlyArray<HandoffBot>;
  /** Whether this pair and direction had a handoff before (the card's first-time lines). */
  readonly firstTime: (record: HandoffRecord) => boolean;
  /** When a run of this chat completed (a block with no record a while after: not picked up). */
  readonly completedAtOf: (runId: string | null) => string | null;
}

/** The directory's Bots as handoffs name them, and their faces. */
export function useHandoffBots(): { readonly bots: ReadonlyArray<HandoffBot>; readonly identityOf: (botId: string) => BotIdentity } {
  const directory = useBotDirectory();
  return useMemo(() => {
    const bots = directory.records.map((record) => ({ botId: record.slug, name: record.spec?.name ?? record.slug }));
    const faces = new Map(directory.records.map((record) => [record.slug, { name: record.spec?.name ?? record.slug, shape: record.spec?.avatar.shape ?? null, color: record.spec?.avatar.color ?? null }] as const));
    return { bots, identityOf: (botId: string) => faces.get(botId) ?? { name: botId, shape: null, color: null } };
  }, [directory.records]);
}

/**
 * The feed's `handoffs` option for one Bot chat (pure: useChat memoizes it on its own chat). Peer
 * bubbles only for message ids the ledger names; who started each run by the ledger (unknown while
 * it can't be read); the answers whose reply is in this chat.
 */
export function handoffFeedOption(chat: ThreadChatView | null, ledger: BotHandoffs, nameOf: (botId: string) => string, threadId: string): NonNullable<FeedOptions["handoffs"]> {
  const attribution = ledgerAttribution(ledger);
  const answers = new Map(ledger.records.flatMap((record) => (record.answer !== null && record.target.threadId === threadId ? [[record.answer.itemId, record] as const] : [])));
  return { delivered: deliveredMessages(ledger.records), origin: (runId) => runOrigin(chat, runId, attribution), readable: attribution.readable, nameOf, answers };
}

/** The rows' context for one Bot chat; null for a chat that is no Bot's. */
export function useHandoffContext(input: { readonly slug: string | null; readonly threadId: string; readonly homeThreadId: string | null; readonly handoffs: BotHandoffs; readonly chat: ThreadChatView | null }): HandoffChatContext | null {
  const { bots, identityOf } = useHandoffBots();
  const records = input.handoffs.records;
  const runs = input.chat?.runs;
  return useMemo((): HandoffChatContext | null => {
    if (input.slug === null) return null;
    const byKey = new Map(records.map((record) => [record.key, record] as const));
    const firstTime = (record: HandoffRecord) => !records.some((other) => other.id !== record.id && other.source.botId === record.source.botId && other.target.botId === record.target.botId && other.consent !== null && other.createdAt < record.createdAt);
    const completedAtOf = (runId: string | null) => (runId === null ? null : (runs?.find((run) => run.id === runId)?.completedAt ?? null));
    return { slug: input.slug, threadId: input.threadId, isHome: input.homeThreadId === input.threadId, handoffs: input.handoffs, byKey, identityOf, bots, firstTime, completedAtOf };
  }, [input.slug, input.threadId, input.homeThreadId, input.handoffs, records, identityOf, bots, runs]);
}

/** A usable block's card before the launcher recorded it. */
const WAITING = "Waiting for OpenBots…";

const clock = (iso: string | null | undefined) => formatClock(iso ?? null, undefined, undefined) ?? "";

const TAP_OF: Readonly<Record<HandoffCardAction, HandoffTap>> = { send: "send", always: "always", decline: "decline", stop: "stop", "send-answer": "answer", "keep-answer": "keep" };

function useTap(context: HandoffChatContext | null) {
  const [busy, setBusy] = useState<HandoffCardAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (record: HandoffRecord, action: HandoffCardAction) => {
    if (context === null || busy !== null) return;
    setBusy(action);
    setError(null);
    setError(await tapHandoff(record, TAP_OF[action], context.slug));
    setBusy(null);
  };
  return { busy, error, run };
}

/** The card's view of a ledger record. */
export function handoffCardView(record: HandoffRecord, context: HandoffChatContext, nowMs: number): { readonly view: HandoffCardView; readonly actions: ReadonlyArray<HandoffAction> } {
  const from = context.identityOf(record.source.botId);
  const to = context.identityOf(record.target.botId);
  const paused = context.handoffs.settings?.paused === true;
  const state = handoffView(record, { nowMs, targetName: to.name, sourceName: from.name, paused, pausedBy: context.handoffs.settings?.pausedBy ?? null });
  const consent = record.consent;
  const note =
    consent?.by === "rule"
      ? `Sent by your rule (${from.name} → ${to.name}) · ${clock(consent.at)}`
      : consent?.by === "tap" && record.state !== "awaiting-owner"
        ? `Handed over by you · ${clock(consent.at)}`
        : record.state === "awaiting-owner" && record.reason
          ? record.reason
          : null;
  const apps = record.answer?.usedApps.length ? record.answer.usedApps.map((app) => app[0]!.toUpperCase() + app.slice(1)).join(", ") : null;
  return {
    view: {
      from,
      to,
      task: record.task,
      context: record.context === "" ? null : record.context,
      files: record.delivery?.files.length ? record.delivery.files : record.files,
      answerLine: record.state === "awaiting-owner" || record.state === "queued" || record.state === "working" ? (record.reply ? "Its answer waits for you here." : "No answer back: it's a one-way note.") : "",
      status: state.status,
      tone: state.tone,
      reason: record.state === "awaiting-owner" ? null : state.reason,
      note,
      removed: record.removed > 0,
      firstTime: context.firstTime(record),
      // The answer shows here while it waits; once it went back it is A's peer bubble, and kept it stays in B's chat.
      answer: record.answer === null || (record.state !== "answer-awaiting-owner" && record.state !== "answer-queued") ? null : { text: record.answer.text, truncated: record.answer.truncated, apps },
      compact: state.tone === "done" || state.tone === "refused",
    },
    // Always allow is never offered for a handoff whose text OpenBots had to mark (design review r1): Send once still is.
    actions: record.removed > 0 ? state.actions.filter((action) => action !== "always") : state.actions,
  };
}

/** The sender's card, where its Bot wrote the block. */
export function HandoffRow(props: { readonly row: Extract<BotFeedRow, { kind: "handoff" }>; readonly context: HandoffChatContext | null; readonly position?: { readonly index: number; readonly count: number } | undefined }) {
  const { row, context } = props;
  const phone = useIsPhoneCredential();
  const tap = useTap(context);
  const [nowMs] = useState(() => Date.now());
  const record = context?.byKey.get(row.key) ?? null;
  if (context === null) return null;
  // The block as the launcher checks it (the same reading and the same verdict).
  const parsed = parseHandoffBlock(row.json, { index: row.index, from: context.slug, bots: context.bots, nested: row.nested });
  if (record !== null) {
    const card = handoffCardView(record, context, nowMs);
    const actions = card.actions;
    // A refused (or stale) record keeps no task (security r1 MEDIUM-2): its finished card names the
    // reply's own block, through the same hygiene; nothing of it was sent.
    const view = record.task === "" && parsed.ok ? { ...card.view, task: peerText(parsed.block.task).text } : card.view;
    // Phase 1: every tap is the computer's.
    const allowed = phone ? [] : actions;
    const other = record.source.botId === context.slug ? record.target.botId : record.source.botId;
    return (
      <HandoffCard
        actions={allowed}
        busy={tap.busy}
        count={props.position && props.position.count > 1 ? dockPositionLabel(props.position) : null}
        error={tap.error}
        hint={phone && actions.length > 0 ? "Answer handoffs on your computer." : null}
        pausedLink={
          context.handoffs.settings?.paused === true && (record.state === "queued" || record.state === "answer-queued") ? (
            <Link className="font-medium text-foreground underline-offset-2 hover:underline" data-testid="handoff-turn-on" hash="handoffs" to="/settings">
              Turn handoffs back on
            </Link>
          ) : null
        }
        link={(() => {
          // Where it ran in the other Bot: the chat made for it (as built), else (an earlier build's, or one the worker deleted since) that Bot's home chat.
          const delivery = other === record.target.botId ? record.delivery : (record.answer?.delivery ?? null);
          const chat = delivery?.deletedAt ? undefined : delivery?.threadId;
          const className = "font-medium text-muted-foreground hover:text-foreground";
          return typeof chat === "string" ? (
            <Link className={className} data-testid="handoff-open-other" params={{ slug: other, threadId: chatPathSegment(chat) }} to="/bots/$slug/chats/$threadId">
              Open {context.identityOf(other).name}'s chat
            </Link>
          ) : (
            <Link className={className} data-testid="handoff-open-other" params={{ slug: other }} to="/bots/$slug">
              Open {context.identityOf(other).name}'s chat
            </Link>
          );
        })()}
        onAction={(action) => void tap.run(record, action)}
        view={view}
      />
    );
  }
  // No record: an unusable block says why; a usable one says only where it stands (no task until the
  // launcher recorded it: the card never shows bytes the ledger doesn't hold).
  const from = context.identityOf(context.slug);
  const invalidView = (reason: string): HandoffCardView => ({ from, to: from, task: "", context: null, files: [], answerLine: "", status: "", tone: "refused", reason: null, note: null, removed: false, firstTime: false, answer: null, invalid: reason });
  if (!parsed.ok) return <HandoffCard actions={[]} view={invalidView(parsed.reason)} />;
  if (!context.isHome) return <HandoffCard actions={[]} view={invalidView(`Handoffs go out from ${from.name}'s main chat for now; this one stays here.`)} />;
  const completedAt = context.completedAtOf(row.runId);
  const done = completedAt !== null && nowMs - Date.parse(completedAt) > 30_000;
  const status =
    context.handoffs.status === "broken"
      ? `OpenBots can't read its handoff records (${context.handoffs.problem ?? "unknown"}), so nothing is sent.`
      : context.handoffs.status === "off" || context.handoffs.status === "error"
        ? "Connect this browser again to see and send handoffs."
        : done && context.handoffs.status === "ready"
          ? "OpenBots didn't pick this one up (it came before handoffs were on, while OpenBots was stopped, or after this Bot's handoffs for today); nothing was sent."
          : WAITING;
  const to = context.identityOf(parsed.block.to);
  // While it waits, the chat reads the ledger on the fast beat: the launcher records it a tick after the run ends.
  const until = status === WAITING ? (completedAt === null ? nowMs : Date.parse(completedAt)) + 30_000 : null;
  return (
    <WaitingHandoffCard
      slug={context.slug}
      until={until}
      view={{ from, to, task: "", context: null, files: [], answerLine: "", status, tone: "waiting", reason: null, note: null, removed: false, firstTime: false, answer: null, compact: true }}
    />
  );
}

/** A usable block with no record yet: the card, and a fast read of the ledger until it is recorded. */
function WaitingHandoffCard(props: { readonly slug: string; readonly until: number | null; readonly view: HandoffCardView }) {
  useAwaitedHandoff(props.slug, props.until);
  return <HandoffCard actions={[]} view={props.view} />;
}

/** Under the receiver's reply that answers a handoff: Send back or Keep here, or what became of it. */
export function HandoffAnswerRow(props: { readonly row: Extract<BotFeedRow, { kind: "handoff-answer" }>; readonly context: HandoffChatContext | null }) {
  const { row, context } = props;
  const phone = useIsPhoneCredential();
  const tap = useTap(context);
  if (context === null) return null;
  const record = context.byKey.get(row.record.key) ?? row.record;
  const from = context.identityOf(record.source.botId).name;
  const text =
    record.state === "answer-awaiting-owner"
      ? `This answers ${from}'s handoff. It goes back only when you send it.`
      : record.state === "answer-queued"
        ? `Sending this back to ${from}…`
        : record.state === "answer-delivered"
          ? `Sent back to ${from}${record.answer?.consent ? ` · ${clock(record.answer.consent.at)}` : ""}`
          : record.state === "kept"
            ? `Kept here: nothing went back to ${from}.`
            : record.reason ?? "";
  const actions: ReadonlyArray<HandoffCardAction> = record.state === "answer-awaiting-owner" && !phone ? ["send-answer", "keep-answer"] : [];
  return (
    <HandoffAnswerLine
      actions={actions}
      busy={tap.busy}
      error={tap.error}
      fromName={from}
      hint={record.state === "answer-awaiting-owner" && phone ? "Answer handoffs on your computer." : null}
      onAction={(action) => void tap.run(record, action)}
      text={text}
    />
  );
}

/** A delivered handoff (or answer): the peer bubble, from the ledger's record. */
export function PeerRow(props: { readonly row: Extract<BotFeedRow, { kind: "peer" }>; readonly context: HandoffChatContext | null }) {
  const { row, context } = props;
  if (context === null) return null;
  const record = context.byKey.get(row.record.key) ?? row.record;
  const from = context.identityOf(row.from);
  const at = clock(row.at);
  if (row.role === "answer") {
    return (
      <PeerBubble
        at={at}
        consent={record.answer?.consent ? `Sent back by you · ${clock(record.answer.consent.at)}` : null}
        context={null}
        files={[]}
        from={from}
        label="answered your handoff"
        link={<PeerLink slug={row.from} name={from.name} />}
        markdown
        note={record.answer?.truncated ? `… the rest is in ${from.name}'s chat.` : null}
        role="answer"
        task={record.answer?.text ?? ""}
      />
    );
  }
  const consent = record.consent?.by === "rule" ? `Allowed by your rule (${from.name} → ${context.identityOf(record.target.botId).name}) · ${clock(record.consent.at)}` : record.consent ? `Allowed by you · ${clock(record.consent.at)}` : null;
  return (
    <PeerBubble
      at={at}
      consent={consent}
      context={record.context === "" ? null : record.context}
      files={record.delivery?.files ?? []}
      from={from}
      label="handed this over"
      link={<PeerLink slug={row.from} name={from.name} />}
      role="handoff"
      task={record.task}
    />
  );
}

function PeerLink(props: { readonly slug: string; readonly name: string }) {
  return (
    <Link className="font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" data-testid="peer-open" params={{ slug: props.slug }} to="/bots/$slug">
      Open {props.name}'s chat
    </Link>
  );
}
