/**
 * What a Bot's roster row says about its handoffs (QA v0.2 design note; Fable as-built r1's
 * "should": roster status lines), from the ledger only (`GET /v1/handoffs?bot=`), never from
 * message text:
 *
 *   rosterHandoffs(records, botId, nameOf, cardIn)  the row's lines: a tap the owner owes in this
 *                                            Bot's chat, or a card waiting in a handoff's own chat
 *                                            (needs-you), else an answer it still waits for
 *   botsWaitingOnOwner(records)              the Bot each open decision counts on (the needs-you badge): one per record
 *
 * A tap is owed in every chat whose card offers it: a handoff waits in its sender's chat; an answer
 * waits in the chat of the Bot that wrote it (where the push goes, handoffEvents.mjs) and on the
 * sender's card too (Send back, Keep here), so both rows need you (qa-fresh Q-21: the sender read
 * "Waiting for <B>'s answer" while its own card held the decision).
 */
import type { RosterHandoffs } from "../roster/view.ts";
import type { HandoffRecord, HandoffState } from "./record.ts";

/** A handoff's answer is still to come back to its sender in these states (one that asked for one). */
const ANSWER_PENDING: ReadonlySet<HandoffState> = new Set(["queued", "working", "answer-awaiting-owner", "answer-queued"]);

interface Tap {
  readonly botId: string;
  /** "handoff": one it wants to send; "answer-for": an answer it wrote; "answer-from": the answer it waits for. */
  readonly kind: "handoff" | "answer-for" | "answer-from";
  readonly other: string;
}

/** The Bots whose chats hold the owner's tap for this record (none when none is owed). */
function owedIn(record: HandoffRecord): ReadonlyArray<Tap> {
  if (record.state === "awaiting-owner") return [{ botId: record.source.botId, kind: "handoff", other: record.target.botId }];
  if (record.state === "answer-awaiting-owner") {
    return [
      { botId: record.target.botId, kind: "answer-for", other: record.source.botId },
      { botId: record.source.botId, kind: "answer-from", other: record.target.botId },
    ];
  }
  return [];
}

const tapsOf = (record: HandoffRecord, botId: string): ReadonlyArray<Tap> => owedIn(record).filter((tap) => tap.botId === botId);

/** How a roster line that needs you starts. */
const WAITS_FOR_YOU = "Waits for you";

const byCreated = (a: HandoffRecord, b: HandoffRecord) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id.localeCompare(b.id));

/**
 * A Bot's roster lines from its records (sent and received, as the route lists them), or null when
 * there is nothing to say. `nameOf` names the other Bot (its display name; the id when unknown).
 *   waiting   "Waits for you · Handoff to Inbox Concierge", "Waits for you · Answer for Research
 *             Analyst", or "Waits for you · 3 handoffs": the state first, so a narrow row cuts
 *             only the name (review of v0.3 polish: "Handoff to Inbox Concier…")
 *   awaiting  "Waiting for Inbox Concierge's answer" (its oldest one; the others follow it)
 */
export function rosterHandoffs(
  records: ReadonlyArray<HandoffRecord>,
  botId: string,
  nameOf: (botId: string) => string,
  /**
   * Whether a chat has a card waiting on the owner (T3's shell: a pending request). A handoff's own
   * chat (or an answer's) with one makes its Bot's row need you, as its home chat would (v0.5 QA bug 7).
   */
  cardIn: (threadId: string) => boolean = () => false,
): RosterHandoffs | null {
  const mine = records.filter((record) => record.source.botId === botId || record.target.botId === botId).toSorted(byCreated);
  const owed = mine.flatMap((record) => tapsOf(record, botId));
  const cardOf = (record: HandoffRecord): ReadonlyArray<{ readonly kind: "handoff" | "answer"; readonly other: string }> => {
    const delivered = record.delivery?.threadId;
    if (record.target.botId === botId && typeof delivered === "string" && cardIn(delivered)) return [{ kind: "handoff", other: record.source.botId }];
    const answered = record.answer?.delivery?.threadId;
    if (record.source.botId === botId && typeof answered === "string" && answered !== record.source.threadId && cardIn(answered)) return [{ kind: "answer", other: record.target.botId }];
    return [];
  };
  const cards = mine.flatMap(cardOf);
  // When the newest thing that waits on the owner came: its record's last change.
  const waitingTimes = mine.filter((record) => tapsOf(record, botId).length > 0 || cardOf(record).length > 0).map((record) => Date.parse(record.updatedAt)).filter(Number.isFinite);
  const name = (id: string) => nameOf(id).trim() || id;
  // A card in a handoff's own chat says who it came from; the row's word already says "Handoff" (v0.5 review).
  const count = owed.length + cards.length;
  const waiting =
    count === 0
      ? null
      : count > 1
        ? `${WAITS_FOR_YOU} · ${count} handoffs`
        : owed[0] !== undefined
          ? owed[0].kind === "handoff"
            ? `${WAITS_FOR_YOU} · Handoff to ${name(owed[0].other)}`
            : owed[0].kind === "answer-for"
              ? `${WAITS_FOR_YOU} · Answer for ${name(owed[0].other)}`
              : `${WAITS_FOR_YOU} · Answer from ${name(owed[0].other)}`
          : cards[0]!.kind === "handoff"
            ? `${WAITS_FOR_YOU} · From ${name(cards[0]!.other)}`
            : `${WAITS_FOR_YOU} · Answer from ${name(cards[0]!.other)}`;
  // An answer that arrived waits on the owner, not on the other Bot: the line above says so.
  const from = mine.find((record) => record.source.botId === botId && record.target.botId !== botId && record.reply && ANSWER_PENDING.has(record.state) && tapsOf(record, botId).length === 0);
  const awaiting = from === undefined ? null : `Waiting for ${name(from.target.botId)}'s answer`;
  return waiting === null && awaiting === null ? null : { waiting, awaiting, waitingAt: waiting === null || waitingTimes.length === 0 ? null : Math.max(...waitingTimes) };
}

/** Every Bot (id) whose chat holds a tap the owner owes: a waiting handoff it wrote, or a waiting answer it gave. */
/**
 * How many of the owner's taps a Bot's home chat holds now (a handoff it wants to send, an answer
 * it wrote): what its chat header counts as needing you, with its cards (design review of M1).
 */
export function handoffTapsOwedIn(records: ReadonlyArray<HandoffRecord>, botId: string): number {
  return records.filter((record) => tapsOf(record, botId).length > 0).length;
}

/**
 * The Bots each open decision counts on in the badge and "N Bots need you": ONE per record. A
 * handoff counts on its sender; an answer on the Bot that wrote it (where its push opens), not
 * also on the Bot it is for, whose row still says so (`rosterHandoffs`): one decision, one count
 * (the Tasks page shows it as one row, tasks `buildTasks`).
 */
export function botsWaitingOnOwner(records: ReadonlyArray<HandoffRecord>): ReadonlySet<string> {
  const out = new Set<string>();
  for (const record of records) {
    const tap = owedIn(record)[0];
    if (tap !== undefined) out.add(tap.botId);
  }
  return out;
}
