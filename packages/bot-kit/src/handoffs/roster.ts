/**
 * What a Bot's roster row says about its handoffs (QA v0.2 design note; Fable as-built r1's
 * "should": roster status lines), from the ledger only (`GET /v1/handoffs?bot=`), never from
 * message text:
 *
 *   rosterHandoffs(records, botId, nameOf, cardIn)  the row's lines: a tap the owner owes in this
 *                                            Bot's chat, or a card waiting in a handoff's own chat
 *                                            (needs-you), else an answer it still waits for
 *   botsWaitingOnOwner(records)              every Bot that has such a tap (the needs-you badge)
 *
 * A tap is owed where the push sends the owner (handoffEvents.mjs): a handoff waits in its
 * sender's chat, an answer in the chat of the Bot that wrote it. So one tap counts for one Bot.
 */
import type { RosterHandoffs } from "../roster/view.ts";
import type { HandoffRecord, HandoffState } from "./record.ts";

/** A handoff's answer is still to come back to its sender in these states (one that asked for one). */
const ANSWER_PENDING: ReadonlySet<HandoffState> = new Set(["queued", "working", "answer-awaiting-owner", "answer-queued"]);

/** The Bot whose chat holds the owner's tap for this record, or null when none is owed. */
function owedIn(record: HandoffRecord): { readonly botId: string; readonly kind: "handoff" | "answer"; readonly other: string } | null {
  if (record.state === "awaiting-owner") return { botId: record.source.botId, kind: "handoff", other: record.target.botId };
  if (record.state === "answer-awaiting-owner") return { botId: record.target.botId, kind: "answer", other: record.source.botId };
  return null;
}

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
  const owed = mine.flatMap((record) => {
    const tap = owedIn(record);
    return tap !== null && tap.botId === botId ? [tap] : [];
  });
  const cards = mine.flatMap((record): ReadonlyArray<{ readonly kind: "handoff" | "answer"; readonly other: string }> => {
    const delivered = record.delivery?.threadId;
    if (record.target.botId === botId && typeof delivered === "string" && cardIn(delivered)) return [{ kind: "handoff", other: record.source.botId }];
    const answered = record.answer?.delivery?.threadId;
    if (record.source.botId === botId && typeof answered === "string" && answered !== record.source.threadId && cardIn(answered)) return [{ kind: "answer", other: record.target.botId }];
    return [];
  });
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
            : `${WAITS_FOR_YOU} · Answer for ${name(owed[0].other)}`
          : cards[0]!.kind === "handoff"
            ? `${WAITS_FOR_YOU} · From ${name(cards[0]!.other)}`
            : `${WAITS_FOR_YOU} · Answer from ${name(cards[0]!.other)}`;
  const from = mine.find((record) => record.source.botId === botId && record.target.botId !== botId && record.reply && ANSWER_PENDING.has(record.state));
  const awaiting = from === undefined ? null : `Waiting for ${name(from.target.botId)}'s answer`;
  return waiting === null && awaiting === null ? null : { waiting, awaiting };
}

/** Every Bot (id) whose chat holds a tap the owner owes: a waiting handoff it wrote, or a waiting answer it gave. */
/**
 * How many of the owner's taps a Bot's home chat holds now (a handoff it wants to send, an answer
 * it wrote): what its chat header counts as needing you, with its cards (design review of M1).
 */
export function handoffTapsOwedIn(records: ReadonlyArray<HandoffRecord>, botId: string): number {
  return records.filter((record) => owedIn(record)?.botId === botId).length;
}

export function botsWaitingOnOwner(records: ReadonlyArray<HandoffRecord>): ReadonlySet<string> {
  const out = new Set<string>();
  for (const record of records) {
    const tap = owedIn(record);
    if (tap !== null) out.add(tap.botId);
  }
  return out;
}
