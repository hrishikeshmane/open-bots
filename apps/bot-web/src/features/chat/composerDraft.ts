/**
 * Unsent composer text per thread (QA-037): kept in this tab's sessionStorage, so switching Bots
 * or reloading keeps a half-written message, and closing the tab forgets it. Cleared on send.
 * `openbots.draft.v1:<env>/<thread>`; a very long paste isn't kept (storage is small).
 */
const PREFIX = "openbots.draft.v1:";
/** Characters kept at most (a long paste stays in the box, just not across a reload). */
export const MAX_DRAFT_CHARS = 100_000;

export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const session = (): DraftStorage | null => {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
};

export const draftKey = (environmentId: string, threadId: string) => `${PREFIX}${environmentId}/${threadId}`;

export function readDraft(key: string, storage: DraftStorage | null = session()): string {
  try {
    return storage?.getItem(key) ?? "";
  } catch {
    return "";
  }
}

/** Saves the text (an empty or blank one removes the draft). Never throws (storage full or blocked). */
export function writeDraft(key: string, text: string, storage: DraftStorage | null = session()): void {
  if (!storage) return;
  try {
    if (!text.trim() || text.length > MAX_DRAFT_CHARS) storage.removeItem(key);
    else storage.setItem(key, text);
  } catch {
    // The draft lasts while the composer is open.
  }
}

/**
 * The words of a new message whose send failed: the failed bubble and its Retry live
 * in the page, so a reload or a switch of Bots would lose them. They are kept here, by message id,
 * until the message is sent (a Retry, or the server's copy shows up) or the bubble is deleted; a
 * page that no longer shows the bubble gives them back to its composer's field (`givenBackText`),
 * never to a send: the person sends them again, or not.
 * `openbots.unsent.v1:<env>/<thread>`, this tab's sessionStorage, as the draft is.
 */
const UNSENT_PREFIX = "openbots.unsent.v1:";

export interface UnsentMessage {
  readonly messageId: string;
  /** The person's words, as the bubble showed them. */
  readonly text: string;
  /**
   * The server can't have it: it refused it (a full disk) or it never left (the computer
   * unreachable), and no try is on its way. Otherwise ("Couldn't tell whether it reached the Bot",
   * or a Retry in flight) its words come back only once the live chat shows it isn't there.
   */
  readonly sure: boolean;
}

export const unsentKey = (environmentId: string, threadId: string) => `${UNSENT_PREFIX}${environmentId}/${threadId}`;

export function readUnsent(key: string, storage: DraftStorage | null = session()): ReadonlyArray<UnsentMessage> {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(key) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((entry: unknown) => {
      const { messageId, text, sure } = (entry ?? {}) as Record<string, unknown>;
      return typeof messageId === "string" && typeof text === "string" && typeof sure === "boolean" ? [{ messageId, text, sure }] : [];
    });
  } catch {
    return [];
  }
}

function writeUnsent(key: string, messages: ReadonlyArray<UnsentMessage>, storage: DraftStorage | null): void {
  if (!storage) return;
  try {
    if (messages.length === 0) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify(messages));
  } catch {
    // The words last while the page shows the failed bubble.
  }
}

/** Keeps (or updates, in place) a failed message's words. Blank or very long words aren't kept, as a draft's aren't. */
export function holdUnsent(key: string, message: UnsentMessage, storage: DraftStorage | null = session()): void {
  if (!message.text.trim() || message.text.length > MAX_DRAFT_CHARS) return;
  const held = readUnsent(key, storage);
  const at = held.findIndex((entry) => entry.messageId === message.messageId);
  writeUnsent(key, at === -1 ? [...held, message] : held.map((entry, index) => (index === at ? message : entry)), storage);
}

/** Forgets these messages' words: sent, or deleted. */
export function dropUnsent(key: string, messageIds: Iterable<string>, storage: DraftStorage | null = session()): void {
  const drop = new Set(messageIds);
  if (drop.size === 0) return;
  const held = readUnsent(key, storage);
  const kept = held.filter((entry) => !drop.has(entry.messageId));
  if (kept.length !== held.length) writeUnsent(key, kept, storage);
}

/**
 * The field after words come back to it: the given-back words first (they were written before),
 * then what the person has typed since, never lost and never doubled.
 */
export function givenBackText(typed: string, given: string): string {
  if (!given.trim() || typed.includes(given)) return typed;
  return typed.trim() === "" ? given : `${given}\n${typed}`;
}

/**
 * What stays in the field once `sent` went, when the person typed on while its files uploaded: only
 * the words that went leave. Edited in the middle, all of it stays (sent twice is seen, lost is not).
 */
export function leftAfterSend(now: string, sent: string): string {
  if (sent.startsWith(now)) return "";
  if (now.startsWith(sent)) return now.slice(sent.length).trimStart();
  if (now.endsWith(sent)) return now.slice(0, now.length - sent.length).trimEnd();
  return now;
}

/** Gives words back to a saved draft whose composer isn't on screen: its field reads them when it opens. */
export function giveBackToDraft(key: string, given: string, storage: DraftStorage | null = session()): void {
  writeDraft(key, givenBackText(readDraft(key, storage), given), storage);
}

/**
 * A chat just made here (a new side chat, QA pass 2 shot 52) asks for its composer's focus: the
 * Composer with that `draftKey` takes it once it can be typed in. Kept a short while, once.
 */
const focusRequests = new Map<string, number>();
const FOCUS_REQUEST_MS = 15_000;

export function requestComposerFocus(key: string, now = Date.now()): void {
  focusRequests.set(key, now);
}

/** Whether a composer with `key` should take focus now (the request is used up). */
export function takeComposerFocus(key: string, now = Date.now()): boolean {
  const at = focusRequests.get(key);
  if (at === undefined) return false;
  focusRequests.delete(key);
  return now - at < FOCUS_REQUEST_MS;
}
