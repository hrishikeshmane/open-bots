/**
 * bot.json per Bot folder, as this tab last read it, and when that copy may stand for the Bot.
 * A folder's copy is only used for the project it was read for (a Bot deleted and made again with
 * the same slug is a new project), and only while the Bot's state names the digest it was read
 * against or the digest it has (this tab's own save). Otherwise it must be re-read before it is
 * shown or compared for drift: another tab or device may have rewritten it (QA-042 review).
 * Pure (no T3, no React), so the rules are unit tested; directory.ts does the reads.
 */
import { integrityOf } from "@open-bots/bot-kit/domain";

export interface SpecEntry {
  /** The text, or null when the server said the folder has no bot.json (a failed read is never stored). */
  readonly contents: string | null;
  readonly integrity: string | null;
  /** The T3 project the folder belonged to when it was read. */
  readonly projectId: string;
  /** `BotState.generated["bot.json"]` when it was read (null: no state, or none recorded). */
  readonly expected: string | null;
  /** Also valid for this digest: the state this tab's own save replaces, until the new one is read. */
  readonly replaces?: string | null;
}

/** What a Bot's bot.json must be read for: its folder, project and expected digest. */
export interface SpecRead {
  readonly workspaceRoot: string;
  readonly projectId: string;
  readonly expected: string | null;
}

export function makeSpecCache() {
  const entries = new Map<string, SpecEntry>();
  const key = (environmentId: string, workspaceRoot: string) => `${environmentId}\u0000${workspaceRoot}`;

  return {
    /** The copy to use for a Bot ({ contents }), or null: read it (again) first. */
    lookup(environmentId: string, read: SpecRead): { readonly contents: string | null } | null {
      const entry = entries.get(key(environmentId, read.workspaceRoot));
      if (entry === undefined || entry.projectId !== read.projectId) return null;
      if (entry.replaces !== undefined && entry.integrity === read.expected) {
        // The new state is here: the one it replaced no longer counts.
        entries.set(key(environmentId, read.workspaceRoot), { contents: entry.contents, integrity: entry.integrity, projectId: entry.projectId, expected: entry.expected });
        return { contents: entry.contents };
      }
      if (entry.expected === read.expected || (entry.integrity !== null && entry.integrity === read.expected) || (entry.replaces !== undefined && entry.replaces === read.expected)) {
        return { contents: entry.contents };
      }
      return null;
    },
    /** Stores what a read found (`contents` null: the server said there is no bot.json). Never a failure. */
    store(environmentId: string, read: SpecRead, contents: string | null): void {
      entries.set(key(environmentId, read.workspaceRoot), { contents, integrity: contents === null ? null : integrityOf(contents), projectId: read.projectId, expected: read.expected });
    },
    /**
     * What this tab just wrote: valid for the state that records its digest, and for the one it
     * replaces (`replaces`, the digest the state had) until the new state is read.
     */
    prime(environmentId: string, workspaceRoot: string, projectId: string, contents: string, replaces: string | null = null): void {
      const integrity = integrityOf(contents);
      entries.set(key(environmentId, workspaceRoot), { contents, integrity, projectId, expected: integrity, replaces });
    },
    invalidate(environmentId: string, workspaceRoot: string): void {
      entries.delete(key(environmentId, workspaceRoot));
    },
    /** Every bot.json text held for a server, with what it was read for (to keep for the next page load). A confirmed "none" is not one. */
    textsFor(environmentId: string): ReadonlyArray<SpecRead & { readonly contents: string }> {
      const prefix = `${environmentId}\u0000`;
      return [...entries].flatMap(([entryKey, entry]) =>
        entryKey.startsWith(prefix) && entry.contents !== null ? [{ workspaceRoot: entryKey.slice(prefix.length), projectId: entry.projectId, expected: entry.expected, contents: entry.contents }] : [],
      );
    },
    /** Every folder of a server this tab holds a copy for, with what it was read for (to re-read on focus). */
    readsFor(environmentId: string): ReadonlyArray<SpecRead> {
      const prefix = `${environmentId}\u0000`;
      return [...entries].flatMap(([entryKey, entry]) =>
        entryKey.startsWith(prefix) ? [{ workspaceRoot: entryKey.slice(prefix.length), projectId: entry.projectId, expected: entry.expected }] : [],
      );
    },
  };
}

export type SpecCache = ReturnType<typeof makeSpecCache>;
