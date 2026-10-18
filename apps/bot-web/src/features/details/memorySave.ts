/**
 * The conflict-safe save of one memory file, with its I/O passed in (memoryStore wires the
 * launcher, T3 and the ledger; tests pass fakes):
 *
 *   1. re-read the file (with its revision);
 *   2. unchanged since the editor loaded it → write yours over that revision, and record your new
 *      entries as yours;
 *   3. changed → first record the Bot's new entries (they are learned, not yours), then
 *      - merge cleanly → return the merge for review (nothing written yet),
 *      - overlap → return a conflict (keep mine / use the Bot's / copy mine);
 *   4. gone → say so (write it back only if asked).
 * `force` skips 3 and 4 (the user chose "Keep mine"); it still writes over the revision it just
 * read. A write the server refuses because the file changed in between goes round again.
 * Every write escapes unsafe `@` imports (bot-kit `escapeUnsafeImports`: CLAUDE.md imports MEMORY.md).
 *
 * Where it writes: the launcher's memory API whenever this browser has its token (no symlink on
 * the way, O_NOFOLLOW, atomic, If-Match), because T3's `projects.writeFile` follows symlinks.
 * Without a token it falls back to T3, and right before EVERY write re-lists each folder on the
 * way and refuses unless the path is still plain folders and a regular file (`guardT3Write`).
 *
 * What may be written: bot-kit's memory rule (`memoryAccess === "edit"`) AND, at the folder's
 * root, the adapter's Bot-folder allowlist minus the persona files F2's edit flow owns, which
 * leaves MEMORY.md and USER.md (seeded once by F2, never rewritten: the owner may fill it in).
 * memory/ notes are the only other writable files.
 */
import { BOT_SPEC_FILE, CLAUDE_MD_FILE, PERSONA_FILES } from "@open-bots/bot-kit/domain";
import { checkSave, escapeUnsafeImports, memoryAccess, mergeText, observeMemory, parseMemoryEntries, recordOwnEdit, type MemoryLedger } from "@open-bots/bot-kit/memory";
import { BOT_FOLDER_FILES } from "@open-bots/t3-adapter";

/** Owned by F2's Bot settings: never written from the memory panel. */
const PERSONA_OWNED: ReadonlySet<string> = new Set([BOT_SPEC_FILE, CLAUDE_MD_FILE, ...Object.values(PERSONA_FILES)]);

/** Root-level files the panel may write (the adapter's allowlist minus persona files): MEMORY.md, USER.md. */
export const WRITABLE_ROOT_FILES: ReadonlyArray<string> = BOT_FOLDER_FILES.filter((path) => !PERSONA_OWNED.has(path));

export function canWriteMemory(path: string): boolean {
  if (memoryAccess(path) !== "edit") return false;
  return path.includes("/") ? /\.md$/.test(path) : WRITABLE_ROOT_FILES.includes(path);
}

export type SaveOutcome =
  | { readonly kind: "saved"; readonly contents: string; readonly escapedImports: number }
  | { readonly kind: "merged"; readonly contents: string; readonly theirs: string }
  | { readonly kind: "conflict"; readonly theirs: string; readonly conflicts: number }
  | { readonly kind: "gone" }
  | { readonly kind: "error"; readonly error: string };

export type ReadResult =
  | { readonly ok: true; readonly contents: string; readonly truncated: boolean; readonly revision: string | null }
  | { readonly ok: false; readonly missing: boolean; readonly error: string };

export type WriteResult = { readonly ok: true } | { readonly ok: false; readonly changed: boolean; readonly error: string };

export interface SaveDeps {
  /** The file now, with the revision to write over (null where the store has none, T3). */
  readonly read: (path: string) => Promise<ReadResult>;
  /** Writes over `revision` (null: a new file). `changed`: it changed since that read (retry). */
  readonly write: (path: string, contents: string, revision: string | null) => Promise<WriteResult>;
  /** The newest ledger (never a stale snapshot: a save folds into it). */
  readonly getLedger: () => MemoryLedger | null;
  readonly setLedger: (ledger: MemoryLedger) => void;
  readonly nowIso: () => string;
}

const MAX_ATTEMPTS = 3;

export async function saveMemory(
  deps: SaveDeps,
  path: string,
  loaded: string,
  mine: string,
  options: { readonly force?: boolean; readonly writes?: ReadonlyMap<string, string> } = {},
): Promise<SaveOutcome> {
  if (!canWriteMemory(path)) return { kind: "error", error: `${path} is not editable here.` };
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const current = await deps.read(path);
    if (!current.ok && !current.missing) return { kind: "error", error: current.error };
    if (current.ok && current.truncated) return { kind: "error", error: `${path} is too large to edit here.` };
    const check = checkSave(loaded, current.ok ? current.contents : null);
    if (!options.force) {
      if (check.kind === "gone") return { kind: "gone" };
      if (check.kind === "changed") {
        const observed = observeMemory(deps.getLedger(), parseMemoryEntries(path, check.theirs), { nowIso: deps.nowIso(), writes: options.writes ?? new Map() });
        if (observed.changed) deps.setLedger(observed.ledger);
        const merged = mergeText(loaded, mine, check.theirs);
        return merged.clean ? { kind: "merged", contents: merged.text, theirs: check.theirs } : { kind: "conflict", theirs: check.theirs, conflicts: merged.conflicts };
      }
    }
    const { text, escaped } = escapeUnsafeImports(mine);
    const written = await deps.write(path, text, current.ok ? current.revision : null);
    if (written.ok) {
      deps.setLedger(recordOwnEdit(deps.getLedger(), parseMemoryEntries(path, text), deps.nowIso()));
      return { kind: "saved", contents: text, escapedImports: escaped };
    }
    if (!written.changed) return { kind: "error", error: written.error };
    // Changed between the read and the write: read again (a normal save now sees the change).
  }
  return { kind: "error", error: `${path} kept changing while saving; try again.` };
}

/** One directory listing entry, as T3 reports it (symlinks are never listed). */
export interface ListedEntry {
  readonly path: string;
  readonly kind: string;
}

/**
 * The T3 fallback's check right before a write: every folder on the way is listed as a plain
 * directory and the file is listed as a regular file, or (a new file) nothing is at its name.
 * `list(dir)` is T3's listing of a folder's children; `exists(path)` whether T3 can read the name
 * at all (something unlisted there, like a symlink, makes it refuse). Null when it may write.
 */
export async function guardT3Write(
  path: string,
  list: (directory: string) => Promise<ReadonlyArray<ListedEntry> | null>,
  exists: (path: string) => Promise<boolean>,
): Promise<string | null> {
  const segments = path.split("/");
  for (let index = 0; index < segments.length; index += 1) {
    const parent = segments.slice(0, index).join("/");
    const name = segments.slice(0, index + 1).join("/");
    const entries = await list(parent);
    if (entries === null) return `Couldn't check ${parent || "the Bot folder"} before saving.`;
    const entry = entries.find((candidate) => candidate.path === name);
    const last = index === segments.length - 1;
    if (entry) {
      if (entry.kind !== (last ? "file" : "directory")) return `${name} is no longer a plain ${last ? "file" : "folder"}; refusing to save.`;
      continue;
    }
    // Not listed: fine only when nothing at all is there (a new note or folder).
    if (await exists(name)) return `${name} is not a plain ${last ? "file" : "folder"}; refusing to save.`;
    if (!last) return null; // the rest is created by the write
  }
  return null;
}
