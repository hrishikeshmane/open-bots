/**
 * A handoff as the launcher's ledger keeps it (`<state>/control/handoffs/ledger.json`, denied to
 * every Bot, read fail-closed) and as bot-web reads it (`GET /v1/handoffs`). The ledger is the only
 * source of who handed what to whom: the UI never trusts message text, `senderThreadId` or
 * `creationSource` for that (Fable r1 (b)). Phase 1 is depth 1: A hands to B, B's answer waits for
 * the owner's tap before it goes back to A, and a run a handoff (or an answer) started may not
 * hand off again.
 */

export type HandoffState =
  /** The block waits for the owner: Send once, Always allow, Don't send. */
  | "awaiting-owner"
  /** Consented (a tap or the pair's rule); waits for the target's chat to be quiet. */
  | "queued"
  /** Delivered: the target's handoff run started fresh and is working. */
  | "working"
  /** The target answered; the answer waits for the owner's Send or Keep here (every answer, Fable r1 change 3). */
  | "answer-awaiting-owner"
  /** The owner sent the answer back; it waits for the sender's chat to be quiet. */
  | "answer-queued"
  /** The answer was delivered into the sender's chat (its result run started fresh). */
  | "answer-delivered"
  /** The target finished and nothing goes back (no answer asked for, or `NO_REPLY`, or it failed). */
  | "done"
  /** The owner kept the answer in the target's chat. */
  | "kept"
  /** Don't send. */
  | "declined"
  /** Refused, with the reason (a cap, depth, a missing Bot, couldn't start it fresh, …). */
  | "refused"
  /** Stopped by the owner (on the card, or Stop in the target's chat). */
  | "stopped"
  /** No tap in time (7 days), or the target stayed busy too long. */
  | "expired";

export const OPEN_HANDOFF_STATES: ReadonlySet<HandoffState> = new Set(["awaiting-owner", "queued", "working", "answer-awaiting-owner", "answer-queued"]);
export const HANDOFF_STATES: ReadonlySet<string> = new Set([...OPEN_HANDOFF_STATES, "answer-delivered", "done", "kept", "declined", "refused", "stopped", "expired"]);

/** A delivery into a chat: the worker's fixed ids, the reservation's baseline, the run it started. */
export interface HandoffDelivery {
  /** The message id T3 stores (the ledger names it: peer bubbles render only for these). */
  readonly messageId: string;
  /** Attempts so far (each gets its own message id: a cancelled reservation's id is not reused). */
  readonly attempt: number;
  readonly nonce: string;
  /** The run of the current attempt (null until T3 made it). */
  readonly runId: string | null;
  /** When the current attempt reserved the chat (the 30 s release timeout counts from here). */
  readonly reservedAt: string | null;
  readonly startedAt: string | null;
  /** The receiver's copies of the files (`inbox/…`). */
  readonly files: ReadonlyArray<string>;
  /** Earlier attempts' message ids that T3 kept (an interrupted reservation leaves its message): never the owner's. */
  readonly withdrawn: ReadonlyArray<string>;
  /** The chat's highest run ordinal before the current attempt reserved it (delivery.ts: no run may come between); required once it reserved or started. */
  readonly baseline?: number | null;
  /** The agent conversations (native thread ids) the chat had before the reservation: the delivery may run in none of them. */
  readonly priorNatives?: ReadonlyArray<string>;
  /**
   * The chat it goes into: a new side chat of the receiving Bot, made for this delivery (T3 resumes a
   * chat's earlier conversation after a restart, so only a chat with no runs starts fresh: as built).
   * Absent on records an earlier build delivered into the home chat.
   */
  readonly threadId?: string;
  /** When the worker archived that chat, once its record closed (the owner may bring it back). */
  readonly archivedAt?: string | null;
  /** When the worker deleted it (beyond the newest 20 closed per Bot, or a month old, or never started): the card's Open goes to the home chat then. */
  readonly deletedAt?: string | null;
}

export interface HandoffAnswer {
  /** What goes back (stripped, at most 4,000 characters). */
  readonly text: string;
  readonly truncated: boolean;
  /** The target's reply it came from. */
  readonly itemId: string;
  readonly runId: string;
  /** Connector tools the run called (card copy only: "read Gmail while working on this"). */
  readonly usedApps: ReadonlyArray<string>;
  readonly at: string;
  readonly consent: { readonly by: "tap"; readonly at: string } | null;
  readonly delivery: HandoffDelivery | null;
}

export interface HandoffRecord {
  readonly id: string;
  /** `handoff:<itemId>:<index>`: the reply and block it came from (re-reading it never makes a second one). */
  readonly key: string;
  readonly source: {
    readonly botId: string;
    readonly identity: string;
    readonly threadId: string;
    readonly itemId: string;
    readonly index: number;
    readonly runId: string | null;
  };
  readonly target: { readonly botId: string; readonly identity: string; readonly threadId: string };
  /** Depth 1: rooted in a message the owner typed, or in a routine's run. */
  readonly chain: { readonly rootKind: "owner" | "routine"; readonly hop: 1 };
  /** Post-strip, exactly what the card shows and the envelope carries. */
  readonly task: string;
  readonly context: string;
  /** As the block named them (`out/…`). */
  readonly files: ReadonlyArray<string>;
  readonly reply: boolean;
  /** Tag-shaped sequences replaced and hidden characters marked in the task and context (`peerText`): no Always allow then. */
  readonly removed: number;
  readonly state: HandoffState;
  readonly reason: string | null;
  readonly consent: { readonly by: "tap" | "rule"; readonly at: string; readonly ruleId?: string } | null;
  readonly delivery: HandoffDelivery | null;
  readonly answer: HandoffAnswer | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  /**
   * When the worker last found the chat it delivers into busy, while queued (or the answer
   * queued): the card says "<B> is busy; it's next" only then (QA v0.2 H4). Cleared when the
   * answer is queued; absent in records from before it.
   */
  readonly busySince?: string | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const str = (value: unknown): value is string => typeof value === "string";
const strOrNull = (value: unknown): value is string | null => value === null || typeof value === "string";
const strings = (value: unknown): value is ReadonlyArray<string> => Array.isArray(value) && value.every(str);

/**
 * A delivery this build understands. One that reserved or started a run carries the integer
 * baseline it was checked against: without it, recovery after a restart couldn't tell a fresh
 * start from a stale one (Fable as-built r1 F1), so the ledger reads broken instead.
 */
function deliveryOk(value: unknown): value is HandoffDelivery {
  if (!(isRecord(value) && str(value.messageId) && Number.isInteger(value.attempt) && str(value.nonce) && strOrNull(value.runId) && strOrNull(value.reservedAt) && strOrNull(value.startedAt) && strings(value.files) && strings(value.withdrawn))) return false;
  if ((value.reservedAt !== null || value.startedAt !== null) && !Number.isInteger(value.baseline)) return false;
  if (value.priorNatives !== undefined && !strings(value.priorNatives)) return false;
  if (value.threadId !== undefined && !str(value.threadId)) return false;
  if ((value.archivedAt !== undefined && !strOrNull(value.archivedAt)) || (value.deletedAt !== undefined && !strOrNull(value.deletedAt))) return false;
  return value.baseline === undefined || value.baseline === null || Number.isInteger(value.baseline);
}

/** Why `value` is not a ledger record this build understands, or null (the launcher fails closed on any). */
export function handoffRecordProblem(value: unknown): string | null {
  if (!isRecord(value)) return "not an object";
  if (!str(value.id) || !/^ho_[0-9a-f]{16}$/u.test(value.id)) return "bad id";
  if (!str(value.key)) return "bad key";
  const source = value.source;
  if (!isRecord(source) || !str(source.botId) || !str(source.identity) || !str(source.threadId) || !str(source.itemId) || !Number.isInteger(source.index) || !strOrNull(source.runId)) return "bad source";
  const target = value.target;
  if (!isRecord(target) || !str(target.botId) || !str(target.identity) || !str(target.threadId)) return "bad target";
  if (!isRecord(value.chain) || (value.chain.rootKind !== "owner" && value.chain.rootKind !== "routine") || value.chain.hop !== 1) return "bad chain";
  if (!str(value.task) || !str(value.context) || !strings(value.files) || typeof value.reply !== "boolean" || !Number.isInteger(value.removed)) return "bad request";
  if (!str(value.state) || !HANDOFF_STATES.has(value.state)) return "bad state";
  if (!strOrNull(value.reason)) return "bad reason";
  if (value.consent !== null && (!isRecord(value.consent) || (value.consent.by !== "tap" && value.consent.by !== "rule") || !str(value.consent.at))) return "bad consent";
  if (value.delivery !== null && !deliveryOk(value.delivery)) return "bad delivery";
  const answer = value.answer;
  if (answer !== null) {
    if (!isRecord(answer) || !str(answer.text) || typeof answer.truncated !== "boolean" || !str(answer.itemId) || !str(answer.runId) || !strings(answer.usedApps) || !str(answer.at)) return "bad answer";
    if (answer.consent !== null && (!isRecord(answer.consent) || answer.consent.by !== "tap" || !str(answer.consent.at))) return "bad answer consent";
    if (answer.delivery !== null && !deliveryOk(answer.delivery)) return "bad answer delivery";
  }
  if (!str(value.createdAt) || !str(value.updatedAt)) return "bad times";
  if (value.busySince !== undefined && !strOrNull(value.busySince)) return "bad busy";
  return null;
}

/** The records bot-web keeps from `GET /v1/handoffs` (a malformed one is dropped). */
export function normalizeHandoffRecords(raw: unknown): ReadonlyArray<HandoffRecord> {
  if (!Array.isArray(raw)) return [];
  return raw.filter((value): value is HandoffRecord => handoffRecordProblem(value) === null);
}

/** Every message id the ledger names as a delivery into a chat (handoffs and answers): peer bubbles render only for these. */
export type DeliveredKind = "handoff" | "answer" | "withdrawn";

export function deliveredMessages(records: ReadonlyArray<HandoffRecord>): ReadonlyMap<string, { readonly record: HandoffRecord; readonly kind: DeliveredKind }> {
  const out = new Map<string, { readonly record: HandoffRecord; readonly kind: DeliveredKind }>();
  for (const record of records) {
    for (const [delivery, kind] of [[record.delivery, "handoff"], [record.answer?.delivery ?? null, "answer"]] as const) {
      if (delivery === null) continue;
      for (const messageId of delivery.withdrawn) out.set(messageId, { record, kind: "withdrawn" });
      out.set(delivery.messageId, { record, kind });
    }
  }
  return out;
}

/**
 * The record an envelope found in Bot `botId`'s chat `threadId` belongs to (search results: whose
 * words they are), by its nonce: a handoff delivered into that chat, or an answer that came back
 * there (its own chat, as built, else the sender's chat: security review L3). The sender then is
 * the record's other Bot. Null when the ledger names none.
 */
export function envelopeRecord(records: ReadonlyArray<HandoffRecord>, envelope: { readonly nonce: string | null; readonly botId: string; readonly threadId: string }): { readonly record: HandoffRecord; readonly from: string } | null {
  if (envelope.nonce === null) return null;
  const handoff = records.find((record) => record.delivery?.nonce === envelope.nonce && record.target.botId === envelope.botId && (record.delivery.threadId ?? record.target.threadId) === envelope.threadId);
  if (handoff !== undefined) return { record: handoff, from: handoff.source.botId };
  const answer = records.find((record) => record.answer?.delivery?.nonce === envelope.nonce && record.source.botId === envelope.botId && (record.answer.delivery.threadId ?? record.source.threadId) === envelope.threadId);
  return answer === undefined ? null : { record: answer, from: answer.target.botId };
}

/**
 * Every chat the ledger names as one a delivery went into (a handoff's side chat, an answer's):
 * each of their runs is handoff-class, whoever typed it (origin.ts). Never a sender's home chat (an
 * earlier build's answer went there; its owner's own runs stay theirs).
 */
export function deliveryChats(records: ReadonlyArray<HandoffRecord>): ReadonlySet<string> {
  const out = new Set<string>();
  for (const record of records) {
    if (typeof record.delivery?.threadId === "string") out.add(record.delivery.threadId);
    const answered = record.answer?.delivery?.threadId;
    if (typeof answered === "string" && answered !== record.source.threadId) out.add(answered);
  }
  return out;
}

/** What the ledger lets a run's origin be told by (origin.ts `runOrigin`): `readable` false when it can't be read. */
export function ledgerAttributionOf(records: ReadonlyArray<HandoffRecord>, readable: boolean, named: ReadonlyArray<string> = []): { readonly readable: boolean; readonly delivered: ReadonlySet<string>; readonly chats: ReadonlySet<string> } {
  // `named`: the ledger's named chats (security review B1), which outlive their records' trim.
  return { readable, delivered: new Set(deliveredMessages(records).keys()), chats: new Set([...deliveryChats(records), ...named]) };
}

/** The run ids the ledger names as handoff or result runs (no saved rule, no session allow, no edit grant in them). */
export function handoffRunIds(records: ReadonlyArray<HandoffRecord>): ReadonlySet<string> {
  const out = new Set<string>();
  for (const record of records) {
    if (record.delivery?.runId) out.add(record.delivery.runId);
    if (record.answer?.delivery?.runId) out.add(record.answer.delivery.runId);
  }
  return out;
}
