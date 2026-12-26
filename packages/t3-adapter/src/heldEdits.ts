/**
 * A person's Allow of a Claude Bot's file edit, held while a command of the same Bot runs: the
 * launcher sends it, once no command may be running in the Bot's folder (its POST
 * /v1/bots/:bot/allow-edit), and this asks it again for as long as the person's page is there. An
 * Allow sent straight to T3 would be written at once, whatever the command does to the path
 * meanwhile, so nothing is ever sent instead: when the launcher can't, the card stays and says why.
 *
 * One press per card. The person can take it back, a Deny takes its place, and closing the page
 * ends it (the request goes with it). Pure: plain types only.
 */
import type { AllowEditAnswer, HeldEdit } from "./types.ts";

/** How long one ask waits at the launcher. Short, so an Allow taken back can't be sent much later where the hang-up gets lost on the way. */
export const HELD_ASK_MS = 2_000;
/** Lost answers in a row before the card says it isn't known. Asking again is safe: the launcher sends once per card. */
const LOST_MAX = 3;
const PAUSE_MS = 250;
/** Without a word from the launcher for this long a press is over: it hangs up, and the card says it isn't known. */
export const NO_WORD_MS = 30_000;

export interface AllowEditAsk {
  readonly bot: string;
  readonly threadId: string;
  readonly requestId: string;
  /** Where the card said the file really goes (a link on its path), or null when it said nothing of it. */
  readonly place: string | null;
  /** Every later edit of this session too. */
  readonly session: boolean;
  readonly waitMs: number;
  readonly signal: AbortSignal;
}
export type AllowEdit = (ask: AllowEditAsk) => Promise<AllowEditAnswer>;

export type HeldOutcome =
  | { readonly kind: "sent"; readonly session: boolean | null }
  /** Not the launcher's to hold: the caller sends it itself. */
  | { readonly kind: "direct" }
  /** The card isn't open any more. */
  | { readonly kind: "gone" }
  | { readonly kind: "taken-back" | "superseded" }
  /** The card says why (`note`). */
  | { readonly kind: "not-sent"; readonly note: HeldEdit };

/**
 * What a card says of an Allow that waits or didn't go through. The command and the place are the
 * card's to show beside it (masked). `own`: a press on this page, which ends when the page closes.
 */
export function heldEditText(note: HeldEdit, own = true): string {
  switch (note.kind) {
    case "waiting":
      return own ? "Waiting for a command to finish. Keep this open: the edit is allowed then." : "Waiting for a command to finish. The edit is allowed then.";
    case "moved":
      return note.place === null ? "A link that led this path elsewhere is gone, so nothing was allowed yet. Check the path, then allow it again." : "A link in this path leads somewhere the card didn't say, so nothing was allowed yet. Check the place, then allow it again.";
    case "refused":
      return note.why;
    case "unsure":
      return "No answer came back, so it isn't known whether the edit was allowed. While this card stays, it wasn't: you can allow it again.";
  }
}

interface Press {
  readonly hangUp: AbortController;
  how: "taken-back" | "superseded" | null;
}

export class HeldEdits {
  private readonly presses = new Map<string, Press>();
  private readonly notes = new Map<string, HeldEdit>();
  /** Where a card's file goes now, once the launcher said it moved: what the card shows from then on. */
  private readonly places = new Map<string, string | null>();
  private readonly listeners = new Set<() => void>();
  private changes = 0;

  private readonly sleep: (ms: number) => Promise<void>;

  constructor(sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {
    this.sleep = sleep;
  }

  /** What the card says of the person's Allow (the same object until it changes), or null. */
  note(key: string): HeldEdit | null {
    return this.notes.get(key) ?? null;
  }

  /** The place the launcher named last, or undefined when it never had to. */
  place(key: string): string | null | undefined {
    return this.places.get(key);
  }

  /** Another number after every change (a store's snapshot). */
  version(): number {
    return this.changes;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private say(key: string, note: HeldEdit | null): void {
    const before = this.notes.get(key) ?? null;
    if (JSON.stringify(before) === JSON.stringify(note)) return;
    if (note === null) this.notes.delete(key);
    else this.notes.set(key, note);
    this.changes += 1;
    for (const listener of this.listeners) listener();
  }

  /** The person's own way out: nothing is allowed, the card stays. False: no Allow of theirs is out. */
  takeBack(key: string): boolean {
    return this.end(key, "taken-back");
  }

  /** A Stop of the chat: none of its Allows goes on (its keys start with `prefix`). */
  takeBackAll(prefix: string): void {
    for (const key of [...this.presses.keys()]) if (key.startsWith(prefix)) this.end(key, "taken-back");
  }

  /** The card is answered some other way: what it said of an Allow is over. */
  settled(key: string): void {
    if (!this.presses.has(key)) this.say(key, null);
  }

  /** A Deny takes the Allow's place. */
  supersede(key: string): boolean {
    return this.end(key, "superseded");
  }

  private end(key: string, how: "taken-back" | "superseded"): boolean {
    const press = this.presses.get(key);
    if (press === undefined || press.how !== null) return false;
    press.how = how;
    press.hangUp.abort();
    this.say(key, null);
    return true;
  }

  async allow(key: string, ask: Omit<AllowEditAsk, "waitMs" | "signal">, send: AllowEdit): Promise<HeldOutcome> {
    const press: Press = { hangUp: new AbortController(), how: null };
    this.presses.set(key, press);
    this.say(key, null);
    const signal = press.hangUp.signal;
    const hungUp = new Promise<null>((resolve) => signal.addEventListener("abort", () => resolve(null), { once: true }));
    let heard = Date.now();
    let noWord: ReturnType<typeof setTimeout> | undefined;
    const waitForWord = () => {
      heard = Date.now();
      clearTimeout(noWord);
      noWord = setTimeout(() => press.hangUp.abort(), NO_WORD_MS);
    };
    waitForWord();
    let lost = 0;
    // The first ask doesn't wait, so what is in the way is said at once.
    let waitMs = 0;
    const settle = (outcome: HeldOutcome): HeldOutcome => {
      if (press.how === null) this.say(key, outcome.kind === "not-sent" ? outcome.note : null);
      return outcome;
    };
    try {
      for (;;) {
        const from = Date.now();
        // By the clock, not the timer: that one comes late in a hidden tab, or after the computer slept.
        if (press.how === null && from - heard >= NO_WORD_MS) return settle({ kind: "not-sent", note: { kind: "unsure" } });
        const answer = await Promise.race([hungUp, send({ ...ask, waitMs, signal }).catch((): AllowEditAnswer => ({ state: "unknown" }))]);
        // Sent in the very moment it was taken back: said as it is.
        if (answer?.state === "sent") return settle({ kind: "sent", session: answer.session });
        if (answer === null && press.how === null) return settle({ kind: "not-sent", note: { kind: "unsure" } });
        if (answer === null || press.how !== null) return { kind: press.how! };
        if (answer.state === "unknown") {
          lost += 1;
          if (lost >= LOST_MAX) return settle({ kind: "not-sent", note: { kind: "unsure" } });
          await Promise.race([hungUp, this.sleep(PAUSE_MS * 4)]);
          continue;
        }
        switch (answer.state) {
          case "waiting":
            lost = 0;
            waitForWord();
            this.say(key, { kind: "waiting", command: answer.command?.command ?? null, threadId: answer.command?.threadId ?? null });
            // The launcher waits, not this page: a hidden tab's timers run once a minute.
            if (waitMs > 0 && Date.now() - from < PAUSE_MS) await Promise.race([hungUp, this.sleep(PAUSE_MS)]);
            waitMs = HELD_ASK_MS;
            continue;
          case "direct":
            return settle({ kind: "direct" });
          case "gone":
            // After a lost answer it may be this very Allow that closed it: the chat says what was decided.
            return settle(lost > 0 ? { kind: "sent", session: null } : { kind: "gone" });
          case "changed":
            this.places.set(key, answer.place);
            return settle({ kind: "not-sent", note: { kind: "moved", place: answer.place } });
          case "refused":
            return settle({ kind: "not-sent", note: { kind: "refused", why: answer.why } });
        }
      }
    } finally {
      clearTimeout(noWord);
      if (this.presses.get(key) === press) this.presses.delete(key);
    }
  }
}
