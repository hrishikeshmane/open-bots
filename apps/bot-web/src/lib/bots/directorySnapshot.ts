/**
 * The Bot directory as this browser last read it, kept across page loads: the launcher's listing
 * and each Bot's bot.json, per server, in localStorage (read before the first render, so the
 * roster and a Bot's header paint from it while the launcher and the server are still answering,
 * or are out of reach).
 *
 * What it may stand for (directory.ts): a restored listing shows its Bots and settles nothing. It
 * never says a Bot is gone, and a folder the server said has no bot.json is not kept at all, so
 * "missing" always comes from this page load's own answers. It lives exactly as long as this
 * browser's launcher token for that server: `setLauncherControl(environmentId, null)` drops it, and
 * so does a launcher that refuses the token.
 *
 * Storage only (no React, no adapter), so `connection/control.ts` can drop it without a cycle.
 */
import type { BotsListing } from "@open-bots/bot-kit/control";

/** A bot.json as it was read, with what it was read for (specCache.ts `SpecRead`). */
export interface StoredSpec {
  readonly workspaceRoot: string;
  readonly projectId: string;
  readonly expected: string | null;
  readonly contents: string;
}

export interface DirectorySnapshot {
  readonly listing: BotsListing;
  readonly specs: ReadonlyArray<StoredSpec>;
}

const PREFIX = "openbots:bot-directory:v1:";
/** Larger than this (JSON characters) is not kept, and the older copy goes too. */
export const SNAPSHOT_MAX_CHARS = 2_000_000;

const keyOf = (environmentId: string) => `${PREFIX}${environmentId}`;

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isStrings = (value: unknown): value is ReadonlyArray<string> => Array.isArray(value) && value.every((item) => typeof item === "string");

function listingOf(value: unknown): BotsListing | null {
  if (!isRecord(value) || typeof value.root !== "string" || !isStrings(value.taken) || !Array.isArray(value.bots)) return null;
  if (value.roots !== undefined && !isStrings(value.roots)) return null;
  if (value.destinationSalt !== undefined && typeof value.destinationSalt !== "string") return null;
  for (const bot of value.bots) {
    if (!isRecord(bot) || typeof bot.botId !== "string" || typeof bot.folder !== "boolean") return null;
    if (bot.problem !== null && typeof bot.problem !== "string") return null;
    if (bot.revision !== null && typeof bot.revision !== "string") return null;
  }
  return value as unknown as BotsListing;
}

function specOf(value: unknown): StoredSpec | null {
  if (!isRecord(value) || typeof value.workspaceRoot !== "string" || typeof value.projectId !== "string" || typeof value.contents !== "string") return null;
  if (value.expected !== null && typeof value.expected !== "string") return null;
  return { workspaceRoot: value.workspaceRoot, projectId: value.projectId, expected: value.expected, contents: value.contents };
}

/** The directory kept for a server, or null: none, or a copy that doesn't read as one (which is removed). */
export function readDirectorySnapshot(environmentId: string): DirectorySnapshot | null {
  const store = storage();
  let raw: string | null = null;
  try {
    raw = store?.getItem(keyOf(environmentId)) ?? null;
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    const listing = isRecord(parsed) ? listingOf(parsed.listing) : null;
    const specs = isRecord(parsed) && Array.isArray(parsed.specs) ? parsed.specs.map(specOf) : null;
    if (listing !== null && specs !== null && specs.every((spec) => spec !== null)) return { listing, specs: specs as ReadonlyArray<StoredSpec> };
  } catch {
    // corrupt: dropped below
  }
  dropDirectorySnapshot(environmentId);
  return null;
}

/** Keeps a server's directory. One that is too large, or that storage refuses, leaves no copy at all. */
export function writeDirectorySnapshot(environmentId: string, snapshot: DirectorySnapshot): void {
  const store = storage();
  if (store === null) return;
  try {
    const payload = JSON.stringify(snapshot);
    if (payload.length > SNAPSHOT_MAX_CHARS) store.removeItem(keyOf(environmentId));
    else store.setItem(keyOf(environmentId), payload);
  } catch {
    dropDirectorySnapshot(environmentId);
  }
}

/** Forgets a server's kept directory (its launcher token was dropped or refused). */
export function dropDirectorySnapshot(environmentId: string): void {
  try {
    storage()?.removeItem(keyOf(environmentId));
  } catch {
    // storage off: nothing was kept
  }
}
