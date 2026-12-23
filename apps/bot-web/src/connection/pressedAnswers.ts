/**
 * What this browser remembers of a card the person answered, until the answer is known to have
 * left (the decisions dock, features/chat/DecisionDock.tsx). A card leaves the dock on the press and
 * its answer goes over the app's socket afterwards; a tab that closes, a page that navigates or a
 * phone that sleeps in that moment loses the answer, and the card is back on the next load. With
 * this record the card comes back saying so ("You pressed Allow once, but it didn't reach your
 * computer"), so the person is never left believing they answered. Nothing is ever sent again on
 * its own: the person presses again, on what is on screen now.
 *
 * Kept: the server, the request's id, the label pressed and a hash of what the card asked (never
 * its text, never an answer's words or an edit). Deleted when the answer is sent or refused, after
 * PRESS_KEEP_MS, and with everything else this browser keeps of a server on sign-out (keptData.ts).
 * Storage only (no React, no adapter).
 */
const KEY = "openbots:pressed:v1";

/**
 * A press is about a tap the person just made: a phone woken within minutes still links the note
 * to it; past that the card reads as what it is, a request waiting, and a "you pressed" about a tap
 * long ago would confuse more than help.
 */
export const PRESS_KEEP_MS = 10 * 60 * 1000;
/** At most this many are kept (oldest dropped): one per card answered in the last minutes. */
const MAX_PRESSES = 50;

export interface Press {
  readonly environmentId: string;
  readonly requestId: string;
  /** The label pressed ("Allow once", "Not now"), or null for a question's answer. */
  readonly choice: string | null;
  /** Send with the person's edit: the edit itself is not kept. */
  readonly edited: boolean;
  /** `fingerprint` of what the card asked when it was pressed. */
  readonly what: string;
  readonly at: number;
  /** An edit's Allow that waited for a command to end: it did reach the computer, and ended with the page. */
  readonly waited?: boolean;
}

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function read(): ReadonlyArray<Press> {
  try {
    const parsed = JSON.parse(storage()?.getItem(KEY) ?? "[]") as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is Press =>
        typeof entry?.environmentId === "string" &&
        typeof entry.requestId === "string" &&
        (entry.choice === null || typeof entry.choice === "string") &&
        typeof entry.edited === "boolean" &&
        typeof entry.what === "string" &&
        typeof entry.at === "number",
    );
  } catch {
    return [];
  }
}

function write(presses: ReadonlyArray<Press>): void {
  try {
    if (presses.length === 0) storage()?.removeItem(KEY);
    else storage()?.setItem(KEY, JSON.stringify(presses.slice(-MAX_PRESSES)));
  } catch {
    // storage off: nothing is remembered, and the card comes back as it does without this
  }
}

const fresh = (press: Press, now: number) => now >= press.at && now - press.at < PRESS_KEEP_MS;

/** Before the answer is sent. */
export function rememberPress(press: Press): void {
  write([...read().filter((entry) => fresh(entry, press.at) && !(entry.environmentId === press.environmentId && entry.requestId === press.requestId)), press]);
}

/** The press waits for a command to end (the card says so). */
export function pressWaits(environmentId: string, requestId: string): void {
  const presses = read();
  if (presses.some((entry) => entry.environmentId === environmentId && entry.requestId === requestId && entry.waited !== true))
    write(presses.map((entry) => (entry.environmentId === environmentId && entry.requestId === requestId ? { ...entry, waited: true } : entry)));
}

/**
 * Sends an answer with its press remembered until `send` settles: the one way to answer a card, so
 * a page that goes away mid-send leaves the press behind for the dock to say on the next load.
 * `send` resolves null when sent, or a failure.
 */
export async function sendRemembered(press: Press, send: () => Promise<string | null>): Promise<string | null> {
  rememberPress(press);
  try {
    return await send();
  } finally {
    // Only this press: a Deny that took an Allow's place is still on its way.
    write(read().filter((entry) => !(entry.environmentId === press.environmentId && entry.requestId === press.requestId && entry.at === press.at && entry.choice === press.choice)));
  }
}

/** The answer was sent, or refused (the card is back on this page, said in a toast). */
export function forgetPress(environmentId: string, requestId: string): void {
  const presses = read();
  const rest = presses.filter((entry) => !(entry.environmentId === environmentId && entry.requestId === requestId));
  if (rest.length !== presses.length) write(rest);
}

/**
 * A press on this card that never reached the server: the same request, still asking exactly what
 * it asked then (`what`), pressed less than PRESS_KEEP_MS ago. A press on a request that asks
 * something else now is dropped, never shown on it.
 */
export function lostPress(environmentId: string, requestId: string, what: string, now: number = Date.now()): Press | null {
  const presses = read();
  const press = presses.find((entry) => entry.environmentId === environmentId && entry.requestId === requestId) ?? null;
  if (press === null) return null;
  if (fresh(press, now) && press.what === what) return press;
  write(presses.filter((entry) => entry !== press));
  return null;
}

/** Signed out of the server, or the server forgotten: none of its presses are kept. */
export function dropPresses(environmentId: string): void {
  const presses = read();
  const rest = presses.filter((entry) => entry.environmentId !== environmentId);
  if (rest.length !== presses.length) write(rest);
}

/** A short hash of what a card asks (not a secret, only "the same or not"): cyrb53 of its JSON. */
export function fingerprint(value: unknown): string {
  const text = JSON.stringify(value) ?? "";
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
