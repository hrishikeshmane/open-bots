/**
 * Words typed for a chat whose message box isn't open yet (app/shell/typedAhead), in this page's
 * memory only. One chat's at a time: typing for another one lets the earlier go. Kept here so that
 * signing out drops them with everything else (./keptData).
 */
let holding: { readonly chat: string; readonly words: string } | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

/**
 * How long they outlive their chat being on its way: it turned out shut (archived, offline, no such
 * Bot), or the person went elsewhere. A box that opens later never shows words long forgotten.
 */
export const HELD_WORDS_MS = 60_000;

export const heldWords = (chat: string | null): string => (holding !== null && holding.chat === chat ? holding.words : "");

export function holdWords(chat: string, words: string): void {
  keepHeldWords();
  holding = words === "" ? null : { chat, words };
}

export function dropHeldWords(): void {
  keepHeldWords();
  holding = null;
}

/** Their chat isn't coming any more: they go in a while, unless it comes after all. */
export function letHeldWordsGo(): void {
  if (holding !== null) timer ??= setTimeout(dropHeldWords, HELD_WORDS_MS);
}

export function keepHeldWords(): void {
  clearTimeout(timer);
  timer = undefined;
}
