/**
 * Whether this browser may keep (and show) a server's data from one page load to the next: the
 * chats, shell and server config in IndexedDB (the adapter's orchestration cache) and the Bot
 * directory in localStorage (lib/bots/directorySnapshot.ts). Both ask `mayKeep` before they read
 * or write, so there is one rule:
 *
 *   - signed out (the server refused this browser's session): nothing is kept or shown until the
 *     server accepts this browser again;
 *   - no connection the server accepted for KEEP_DAYS: what is kept is dropped on the next load.
 *     A browser cannot learn it was signed out while its computer is out of reach, so a copy it
 *     cannot confirm does not outlive this.
 *
 * Storage only (no React, no adapter): the adapter's host, the directory and the guard read it.
 */
import { dropHeldWords } from "./heldWords";
import { dropPictures } from "./keptPictures";
import { dropPresses } from "./pressedAnswers";

const KEY = "openbots:kept:v1";

/**
 * A server session lasts 30 days, so past 30 a silent browser is signed out for certain; a week
 * covers a computer that was off for a weekend or a holiday, and is the most a lost or revoked
 * device can still show.
 */
export const KEEP_DAYS = 7;
const KEEP_MS = KEEP_DAYS * 24 * 60 * 60 * 1000;
/** A confirmed connection is written down again at most this often. */
const CONFIRM_EVERY_MS = 60 * 60 * 1000;

type Entry = { readonly confirmedAt: number } | { readonly signedOutAt: number };
type Entries = Readonly<Record<string, Entry>>;

const listeners = new Set<() => void>();
let cached: { raw: string | null; value: Entries } = { raw: null, value: {} };

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function read(): Entries {
  let raw: string | null = null;
  try {
    raw = storage()?.getItem(KEY) ?? null;
  } catch {
    return {};
  }
  if (raw === cached.raw) return cached.value;
  const value: Record<string, Entry> = {};
  try {
    const parsed = raw === null ? null : (JSON.parse(raw) as unknown);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      for (const [environmentId, entry] of Object.entries(parsed as Record<string, { confirmedAt?: unknown; signedOutAt?: unknown } | null>)) {
        if (typeof entry?.signedOutAt === "number") value[environmentId] = { signedOutAt: entry.signedOutAt };
        else if (typeof entry?.confirmedAt === "number") value[environmentId] = { confirmedAt: entry.confirmedAt };
      }
    }
  } catch {
    // unreadable: nothing is known, so every server's clock starts again (mayKeep)
  }
  cached = { raw, value };
  return value;
}

function write(entries: Entries): void {
  try {
    if (Object.keys(entries).length === 0) storage()?.removeItem(KEY);
    else storage()?.setItem(KEY, JSON.stringify(entries));
  } catch {
    // storage off: nothing is kept there either
  }
  for (const listener of listeners) listener();
}

/**
 * May this browser read and write what it keeps of that server now? The first ask for a server
 * starts its clock, so a copy with no record never stays longer than KEEP_DAYS either.
 */
export function mayKeep(environmentId: string, now: number = Date.now()): boolean {
  const entry = read()[environmentId];
  if (entry === undefined) {
    write({ ...read(), [environmentId]: { confirmedAt: now } });
    return true;
  }
  if ("signedOutAt" in entry) return false;
  return now - entry.confirmedAt <= KEEP_MS;
}

/** The server accepted this browser's session just now. */
export function markConfirmed(environmentId: string, now: number = Date.now()): void {
  const entry = read()[environmentId];
  if (entry !== undefined && "confirmedAt" in entry && now >= entry.confirmedAt && now - entry.confirmedAt < CONFIRM_EVERY_MS) return;
  write({ ...read(), [environmentId]: { confirmedAt: now } });
}

/** The server refused this browser's session. */
export function markSignedOut(environmentId: string, now: number = Date.now()): void {
  dropPresses(environmentId);
  dropPictures(environmentId);
  dropHeldWords();
  if (isSignedOut(environmentId)) return;
  write({ ...read(), [environmentId]: { signedOutAt: now } });
}

/** The server was removed from this browser (Forget, Disconnect this browser, a phone's Sign out). */
export function forgetKept(environmentId: string): void {
  dropPresses(environmentId);
  dropPictures(environmentId);
  dropHeldWords();
  const { [environmentId]: gone, ...rest } = read();
  if (gone !== undefined) write(rest);
}

export function isSignedOut(environmentId: string | null): boolean {
  if (environmentId === null) return false;
  const entry = read()[environmentId];
  return entry !== undefined && "signedOutAt" in entry;
}

/** This browser is signed out of some server it has saved: nothing new about Bots is written down meanwhile. */
export function anySignedOut(): boolean {
  return Object.values(read()).some((entry) => "signedOutAt" in entry);
}

export function subscribeKept(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}
