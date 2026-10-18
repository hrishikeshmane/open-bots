/**
 * "Learned today" (mockup: the amber dot and "rules.md · learned today").
 *
 * T3 reports no file times (`projects.listEntries` gives path and kind, `readFile` contents and
 * size), so "when did the Bot learn this" can't come from mtimes. It comes from a small ledger of
 * entry hashes instead: the first time the pane sees a Bot's memory, everything there is the
 * baseline; after that, an entry with a new hash was learned when it first appeared. Two
 * refinements keep it honest:
 *   - entries YOU save from the pane are recorded as yours, never "learned";
 *   - when the home chat shows the Bot writing that file (a completed file change), the entry is
 *     dated by that write rather than by when the pane happened to look.
 * The ledger is per Bot and per browser (bot-web keeps it in localStorage; see FOUNDATION.md §12
 * for why it is not in BotState yet).
 */
import { dayKey, epochOf } from "../chat/format.ts";
import type { MemoryEntry } from "./entries.ts";

export const MEMORY_LEDGER_VERSION = 1 as const;
/** Oldest entries are dropped past this, so the stored ledger stays small. */
export const MAX_LEDGER_ENTRIES = 2_000;

/** b: baseline (was there when the pane first looked), a: appeared later (the Bot), u: you saved it. */
export type LedgerSource = "b" | "a" | "u";

export interface MemoryLedger {
  readonly version: typeof MEMORY_LEDGER_VERSION;
  /** First look (ISO). */
  readonly baselineAt: string;
  /** Last look (ISO): a chat write before this was already seen. */
  readonly observedAt: string;
  /** Entry hash → [first seen ISO, source]. */
  readonly seen: Readonly<Record<string, readonly [string, LedgerSource]>>;
}

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const isIso = (value: unknown): value is string => typeof value === "string" && epochOf(value) !== null;

/** A stored ledger, or null when missing or not one (start a new baseline). */
export function decodeLedger(raw: unknown): MemoryLedger | null {
  if (!isRecord(raw) || raw.version !== MEMORY_LEDGER_VERSION || !isIso(raw.baselineAt) || !isRecord(raw.seen)) return null;
  const seen: Record<string, readonly [string, LedgerSource]> = {};
  for (const [hash, value] of Object.entries(raw.seen)) {
    if (!/^[0-9a-f]{16}$/.test(hash) || !Array.isArray(value) || !isIso(value[0]) || !["b", "a", "u"].includes(value[1] as string)) continue;
    seen[hash] = [value[0], value[1] as LedgerSource];
  }
  return { version: MEMORY_LEDGER_VERSION, baselineAt: raw.baselineAt, observedAt: isIso(raw.observedAt) ? raw.observedAt : raw.baselineAt, seen };
}

function prune(seen: Record<string, readonly [string, LedgerSource]>): Record<string, readonly [string, LedgerSource]> {
  const keys = Object.keys(seen);
  if (keys.length <= MAX_LEDGER_ENTRIES) return seen;
  const keep = keys.toSorted((a, b) => (epochOf(seen[b]![0]) ?? 0) - (epochOf(seen[a]![0]) ?? 0)).slice(0, MAX_LEDGER_ENTRIES);
  return Object.fromEntries(keep.map((key) => [key, seen[key]!]));
}

export interface ObserveOptions {
  readonly nowIso: string;
  /** The Bot's latest completed write per memory path (ISO), from the home chat's file changes. */
  readonly writes?: ReadonlyMap<string, string>;
}

/**
 * Folds what the pane sees now into the ledger. A null ledger starts the baseline (nothing is
 * "learned" on the first look). `changed` says whether to store the result.
 */
export function observeMemory(ledger: MemoryLedger | null, entries: ReadonlyArray<MemoryEntry>, options: ObserveOptions): { readonly ledger: MemoryLedger; readonly changed: boolean } {
  if (ledger === null) {
    const seen: Record<string, readonly [string, LedgerSource]> = {};
    for (const entry of entries) seen[entry.hash] = [options.nowIso, "b"];
    return { ledger: { version: MEMORY_LEDGER_VERSION, baselineAt: options.nowIso, observedAt: options.nowIso, seen: prune(seen) }, changed: true };
  }
  const observed = epochOf(ledger.observedAt) ?? 0;
  const now = epochOf(options.nowIso) ?? observed;
  let seen: Record<string, readonly [string, LedgerSource]> | null = null;
  for (const entry of entries) {
    if (ledger.seen[entry.hash] || seen?.[entry.hash]) continue;
    const write = options.writes?.get(entry.path);
    const writeAt = epochOf(write);
    // A chat write after the last look (and not in the future) dates the entry; else "now".
    const at = write && writeAt !== null && writeAt > observed && writeAt <= now ? write : options.nowIso;
    seen ??= { ...ledger.seen };
    seen[entry.hash] = [at, "a"];
  }
  if (seen === null) {
    // Nothing new: move `observedAt` only when the day changed, so stores stay rare.
    const sameDay = dayKey(observed) === dayKey(now);
    return sameDay ? { ledger, changed: false } : { ledger: { ...ledger, observedAt: options.nowIso }, changed: true };
  }
  return { ledger: { ...ledger, observedAt: options.nowIso, seen: prune(seen) }, changed: true };
}

/** Entries in a file the user just saved: whatever the ledger hasn't seen is the user's, not learned. */
export function recordOwnEdit(ledger: MemoryLedger | null, entries: ReadonlyArray<MemoryEntry>, nowIso: string): MemoryLedger {
  const base = ledger ?? { version: MEMORY_LEDGER_VERSION, baselineAt: nowIso, observedAt: nowIso, seen: {} };
  const seen: Record<string, readonly [string, LedgerSource]> = { ...base.seen };
  for (const entry of entries) if (!seen[entry.hash]) seen[entry.hash] = [nowIso, "u"];
  return { ...base, observedAt: nowIso, seen: prune(seen) };
}

/** When the Bot learned this entry (ISO), or null: baseline, yours, or not seen yet. */
export function learnedAt(ledger: MemoryLedger | null, entry: Pick<MemoryEntry, "hash">): string | null {
  const record = ledger?.seen[entry.hash];
  return record && record[1] === "a" ? record[0] : null;
}

export function isLearnedToday(ledger: MemoryLedger | null, entry: Pick<MemoryEntry, "hash">, options: { readonly nowMs: number; readonly timeZone?: string }): boolean {
  const at = epochOf(learnedAt(ledger, entry));
  return at !== null && dayKey(at, options.timeZone) === dayKey(options.nowMs, options.timeZone);
}

/**
 * The entries the pane shows (mockup: three): learned today first (newest first), then the rest in
 * file order (MEMORY.md is "newest first" by the persona's rule).
 */
export function featuredEntries(entries: ReadonlyArray<MemoryEntry>, ledger: MemoryLedger | null, options: { readonly nowMs: number; readonly timeZone?: string; readonly limit?: number }): ReadonlyArray<MemoryEntry & { readonly learnedToday: boolean }> {
  const marked = entries.map((entry, order) => ({ ...entry, learnedToday: isLearnedToday(ledger, entry, options), order, at: epochOf(learnedAt(ledger, entry)) ?? 0 }));
  const seenHashes = new Set<string>();
  return marked
    .toSorted((a, b) => Number(b.learnedToday) - Number(a.learnedToday) || (a.learnedToday && b.learnedToday ? b.at - a.at : 0) || a.order - b.order)
    .filter((entry) => (seenHashes.has(entry.hash) ? false : (seenHashes.add(entry.hash), true)))
    .slice(0, options.limit ?? 3)
    .map(({ order: _order, at: _at, ...entry }) => entry);
}

/** The Bot's latest completed write per path, from chat items (file changes with their paths). */
export function memoryWritesFromItems(items: ReadonlyArray<{ readonly kind: string; readonly status: string; readonly completedAt: string | null; readonly paths?: ReadonlyArray<string> }>, workspaceRoot: string | null): ReadonlyMap<string, string> {
  const writes = new Map<string, string>();
  const root = workspaceRoot?.replace(/\/+$/, "") ?? null;
  for (const item of items) {
    if (item.kind !== "file_change" || item.status !== "completed" || !item.completedAt || !item.paths) continue;
    for (const raw of item.paths) {
      const path = root && raw.startsWith(`${root}/`) ? raw.slice(root.length + 1) : raw.replace(/^\.\//, "");
      const previous = writes.get(path);
      if (!previous || (epochOf(item.completedAt) ?? 0) > (epochOf(previous) ?? 0)) writes.set(path, item.completedAt);
    }
  }
  return writes;
}
