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
