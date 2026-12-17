/**
 * Rows the chat feed's deriver (feed.ts `createBotFeedDeriver`) builds with no cache of its own:
 * the one live pending slot, a reply's words and the cards written into it, the "Messages from …"
 * captions before other Bots' messages, and a lone 👍 folded into a reaction. Each is handed what
 * it reads; none keeps state between derives, and none reads the deriver.
 */
import type { ChatItem, ThreadChatView } from "@open-bots/t3-adapter/types";
import { mayBecomeQuiet, withoutClosingQuietStart, withoutClosingToken } from "../routines/outcome.ts";
import type { RunOrigin } from "../handoffs/origin.ts";
import { replyBlocks } from "./fenced.ts";
import { derivePendingStatus, todoProgress, WORKING, type StepRow } from "./steps.ts";
import { type BotRowLayout, ACK_EMOJI, type AckEmoji, type PeerSender, type BotFeedRow, type FeedOptions, type AssistantItem } from "./feedRows.ts";
import { cardRefusal, waitingMs } from "./feedRules.ts";

export type Pre =
  // `item`: what made the row (`bot`); `reasoning`: the step is a thought (both read by `foldAcknowledgements`).
  | { readonly bot: true; readonly runId: string | null; readonly at: string | null; readonly row: DistributiveOmit<BotRowOf, "header" | "continues">; readonly item?: ChatItem | null }
  | { readonly bot: false; readonly runId: string | null; readonly at: string | null; readonly row: Exclude<BotFeedRow, BotRowOf> }
  | { readonly step: StepRow; readonly runId: string | null; readonly at: string | null; readonly reasoning?: boolean };

export type BotRowOf = Extract<BotFeedRow, BotRowLayout>;

export type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** The single live slot ("Comparing offsite venues 12s"), or null when nothing is under way. */
export function pendingRow(
  chat: ThreadChatView,
  items: ReadonlyArray<ChatItem>,
  options: FeedOptions,
  localSending: boolean,
  runItems: (runId: string) => ReadonlyArray<ChatItem>,
  stepCounts: ReadonlyMap<string, number>,
): Extract<BotFeedRow, { kind: "pending" }> | null {
  if (!chat.activity.working && !localSending) return null;
  const status = chat.activity.working ? derivePendingStatus(chat) : { label: WORKING, since: null };
  if (status === null) return null;
  const runId = chat.activity.activeRunId ?? chat.activity.interruptibleRunId;
  return {
    kind: "pending",
    key: "pending",
    label: status.label,
    startedAt: status.since,
    waitedMs: runId === null ? 0 : waitingMs(runItems(runId)),
    runId,
    expanded: runId !== null && options.expandedRunIds.has(runId),
    stepCount: runId === null ? 0 : (stepCounts.get(runId) ?? 0),
    progress: todoProgress(items, runId),
  };
}

/**
 * A reply's words and the cards written into it, in order (header and layout come later). The
 * cards a Bot writes as fenced blocks (routine proposals, app requests, handoffs) come out of the
 * text where they were written (an unclosed one is hidden while it streams), read by the one
 * function the launcher's worker reads handoffs with (chat/fenced.ts `replyBlocks`). The first
 * text part keeps the reply's own key. A routine's reply never shows a closing token (nor its
 * start while it streams).
 */
export function replyRows(item: AssistantItem, streaming: boolean, routineRun: boolean, origin: () => RunOrigin): Array<DistributiveOmit<BotRowOf, "header" | "continues">> {
  const runId = item.runId;
  const shown = !routineRun ? item.text : streaming ? withoutClosingQuietStart(item.text) : withoutClosingToken(item.text);
  const split = replyBlocks(shown, { streaming });
  const at = item.startedAt ?? item.updatedAt;
  if (!split.parts.some((part) => part.kind !== "text")) {
    return [{ kind: "assistant", key: `assistant:${item.id}`, itemId: item.id, messageId: item.messageId, runId, text: split.text, streaming, attachments: item.attachments, at }];
  }
  const rows: Array<DistributiveOmit<BotRowOf, "header" | "continues">> = [];
  let texts = 0;
  for (const part of split.parts) {
    // Indexes count per kind across the reply, in the order written: each card keeps its identity as
    // text streams in, and a handoff's is the launcher's `handoff:<itemId>:<index>`.
    if (part.kind === "handoff") {
      rows.push({ kind: "handoff", key: `handoff:${item.id}:${part.index}`, itemId: item.id, runId, index: part.index, json: part.json, nested: part.nested });
      continue;
    }
    if (part.kind === "app") {
      rows.push({ kind: "app-request", key: `app:${item.id}:${part.index}`, itemId: item.id, runId, index: part.index, json: part.json, refused: cardRefusal("app-request", origin()) });
      continue;
    }
    if (part.kind === "proposal") {
      rows.push({ kind: "proposal", key: `proposal:${item.id}:${part.index}`, itemId: item.id, runId, index: part.index, json: part.json, refused: cardRefusal("proposal", origin()) });
      continue;
    }
    const key = texts === 0 ? `assistant:${item.id}` : `assistant:${item.id}:${texts}`;
    texts += 1;
    // Attachments go with the reply's first text (cards carry none).
    rows.push({ kind: "assistant", key, itemId: item.id, messageId: item.messageId, runId, text: part.text, streaming, attachments: texts === 1 ? item.attachments : [], at });
  }
  return rows;
}

/**
 * The rows a reply still being written makes in a run that has not settled (the full derive's
 * "assistant" case when `streaming`): none while it is blank or may yet turn out quiet, else
 * `replyRows`. A settled run's reply can be quiet, a failure or an error's words; this one can't.
 */
export function streamingReplyRows(item: AssistantItem, routineRun: boolean, origin: () => RunOrigin): Array<DistributiveOmit<BotRowOf, "header" | "continues">> {
  if (!item.text.trim() || mayBecomeQuiet(item.text)) return [];
  return replyRows(item, true, routineRun, origin);
}

export const PEER_RUN: ReadonlySet<BotFeedRow["kind"]> = new Set(["peer", "handoff", "handoff-answer"]);

/**
 * Before each run of messages from other Bots (consecutive peer, handoff and handoff-answer rows
 * with at least one peer), a "Messages from …" caption naming the peers in order of first
 * appearance; it sits right above the run's first peer bubble (never between the Bot's words and
 * its own handoff card). The Bot's replies after the run, up to your next message, get those
 * names as `mentions` (DESIGN §7). The handoff rows themselves stay as they are.
 */
export function placePeerCaptions(out: Array<{ readonly bot: boolean; readonly runId: string | null; readonly at: string | null; readonly row: BotFeedRow | DistributiveOmit<BotRowOf, "header" | "continues"> }>): void {
  for (let start = 0; start < out.length; start += 1) {
    if (!PEER_RUN.has(out[start]!.row.kind)) continue;
    let end = start;
    let firstPeer = -1;
    const senders: Array<PeerSender> = [];
    for (; end < out.length && PEER_RUN.has(out[end]!.row.kind); end += 1) {
      const row = out[end]!.row;
      if (row.kind !== "peer") continue;
      if (firstPeer < 0) firstPeer = end;
      if (!senders.some((sender) => sender.id === row.from)) senders.push({ id: row.from, name: row.fromName });
    }
    if (firstPeer < 0) {
      start = end - 1;
      continue;
    }
    const peer = out[firstPeer]!;
    out.splice(firstPeer, 0, { bot: false, runId: null, at: peer.at, row: { kind: "peers", key: `peers:${peer.row.key}`, senders } });
    end += 1;
    for (let next = end; next < out.length; next += 1) {
      const entry = out[next]!;
      if (entry.row.kind === "user" || PEER_RUN.has(entry.row.kind)) break;
      if (entry.row.kind === "assistant") out[next] = { ...entry, row: { ...entry.row, mentions: senders } };
    }
    start = end - 1;
  }
}

export const ACKS: ReadonlySet<string> = new Set(ACK_EMOJI);

/**
 * A Bot's lone 👍 (✅, 👀) that is its turn's first output after the owner's message is the
 * acknowledge rule's one-emoji form (bots/persona.ts, DESIGN §6): it becomes `reaction` on that
 * message instead of a bubble. Anywhere else (after a tool call, after words, with words of its
 * own, after someone else's message) it stays a message. Thinking isn't output. While it streams
 * with nothing after it, it shows nowhere: more words may follow, and a pill that turned into a
 * bubble would jump.
 */
export function foldAcknowledgements(pre: Array<Pre>, items: ReadonlyArray<ChatItem>): void {
  // By id, made only for an entry that doesn't carry its item.
  let byId: Map<string, ChatItem> | null = null;
  const itemOf = (id: string) => (byId ??= new Map(items.map((item) => [item.id, item]))).get(id);
  for (let index = 0; index < pre.length; index += 1) {
    const owner = pre[index]!;
    if ("step" in owner || owner.row.kind !== "user" || owner.row.sender !== null || owner.row.local !== null || owner.row.placeholder === true || owner.runId === null) continue;
    const runId = owner.runId;
    let next = index + 1;
    for (; next < pre.length; next += 1) {
      const entry = pre[next]!;
      if (!("step" in entry) && entry.row.kind === "user") break;
      if (entry.runId !== runId) continue;
      if ("step" in entry && (entry.reasoning ?? itemOf(entry.step.itemId)?.kind === "reasoning")) continue;
      break;
    }
    const first = pre[next];
    if (first === undefined || "step" in first || first.runId !== runId || first.row.kind !== "assistant") continue;
    const found = first.bot && first.item?.id === first.row.itemId ? first.item : itemOf(first.row.itemId);
    if (found === undefined || found.kind !== "assistant" || first.row.key !== `assistant:${found.id}`) continue;
    const emoji = found.text.trim();
    if (!ACKS.has(emoji)) continue;
    pre.splice(next, 1);
    if (first.row.streaming && !items.slice(items.indexOf(found) + 1).some((other) => other.runId === runId)) continue;
    const row = owner.row;
    pre[index] = { bot: false, runId, at: owner.at, row: { ...row, reaction: { emoji: emoji as AckEmoji, by: found.id, at: found.startedAt ?? found.updatedAt } } };
  }
}
