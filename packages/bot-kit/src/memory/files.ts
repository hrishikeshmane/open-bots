/**
 * Which Bot-folder files are the Bot's memory, and what the details pane may do with each.
 * ONE rule, used for listing, search results and saving:
 *
 *   MEMORY.md                  edit    durable facts (the Bot writes it; so may you)
 *   memory/…/<name>.md         edit    longer notes ("longer notes go in memory/"); .markdown and .txt: view
 *   USER.md                    edit    about you: the Bot keeps it and you may fill it in (F2 seeds
 *                                      its questions once and never rewrites it)
 *   DREAMS.md                  view    the Bot's own reflections
 *   anything else              hidden  persona and harness files (CLAUDE.md, AGENTS.md, SOUL.md,
 *                                      IDENTITY.md, BOOTSTRAP.md, bot.json, .claude/, .mcp.json…),
 *                                      dotfiles, skills, knowledge
 *
 * Names the CLIs load as instructions (CLAUDE.md, AGENTS.md, GEMINI.md…) are hidden at any depth.
 * Saves never rest on this rule alone: they go through the launcher's memory API, which refuses a
 * symlink anywhere on the path (bot-web memorySave); the list shows only regular files.
 */
import { DREAMS_FILE, HARNESS_NAMES, MEMORY_DIR, MEMORY_FILE, USER_FILE } from "../domain/files.ts";

export type MemoryAccess = "edit" | "view" | "hidden";

const NOTE_EXTENSIONS = /\.(?:md|markdown|txt)$/i;

/** Workspace-relative, forward slashes, no empty, dot or dot-dot segments; else null. */
export function normalizeMemoryPath(path: string): string | null {
  const segments = path.replace(/\\/g, "/").replace(/^\.?\//, "").split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) return null;
  return segments.join("/");
}

/** Names the CLIs load as instructions at any depth (domain HARNESS_NAMES, files only), any case. */
const INSTRUCTION_NAMES = new Set(HARNESS_NAMES.filter((name) => name.endsWith(".md")).map((name) => name.toLowerCase()));
/** memory/a/b/c.md is the deepest note (the launcher's memory API refuses deeper). */
const MAX_NOTE_SEGMENTS = 4;

export function memoryAccess(path: string): MemoryAccess {
  const normalized = normalizeMemoryPath(path);
  if (normalized === null) return "hidden";
  const segments = normalized.split("/");
  if (segments.some((segment) => segment.startsWith(".") || INSTRUCTION_NAMES.has(segment.toLowerCase()))) return "hidden";
  if (segments.length === 1) {
    if (normalized === MEMORY_FILE || normalized === USER_FILE) return "edit";
    if (normalized === DREAMS_FILE) return "view";
    return "hidden";
  }
  if (segments[0] !== MEMORY_DIR || segments.length > MAX_NOTE_SEGMENTS || !NOTE_EXTENSIONS.test(normalized)) return "hidden";
  // Only Markdown notes are written (the launcher's rule); other text notes are shown.
  return /\.md$/.test(normalized) ? "edit" : "view";
}

/** The root names to look for (each is listed only when T3 reports it as a regular file). */
export const MEMORY_ROOT_FILES: ReadonlyArray<string> = [MEMORY_FILE, USER_FILE, DREAMS_FILE];
export { MEMORY_DIR };
/** How deep to walk memory/ (memory/a/b/c.md is the deepest listed). */
export const MEMORY_DIR_DEPTH = 3;

const ROOT_ORDER: Readonly<Record<string, number>> = { [MEMORY_FILE]: 0, [USER_FILE]: 1, [DREAMS_FILE]: 2 };

/** MEMORY.md, USER.md, DREAMS.md, then memory/ notes by path. */
export function compareMemoryPaths(a: string, b: string): number {
  const rank = (path: string) => ROOT_ORDER[path] ?? 10;
  return rank(a) - rank(b) || a.localeCompare(b);
}

/** "MEMORY.md" → "Memory", "USER.md" → "About you", "memory/projects/q4.md" → "q4". */
export function memoryFileLabel(path: string): string {
  if (path === MEMORY_FILE) return "Memory";
  if (path === USER_FILE) return "About you";
  if (path === DREAMS_FILE) return "Dreams";
  return (path.split("/").at(-1) ?? path).replace(NOTE_EXTENSIONS, "");
}

/** Only memory files, in memory order, grouped by file (search results through `projects.searchContents`). */
export function memorySearchGroups<M extends { readonly path: string }>(matches: ReadonlyArray<M>): ReadonlyArray<{ readonly path: string; readonly access: MemoryAccess; readonly matches: ReadonlyArray<M> }> {
  const groups = new Map<string, Array<M>>();
  for (const match of matches) {
    const path = normalizeMemoryPath(match.path);
    if (path === null || memoryAccess(path) === "hidden") continue;
    const list = groups.get(path);
    if (list) list.push(match);
    else groups.set(path, [match]);
  }
  return [...groups.entries()].toSorted(([a], [b]) => compareMemoryPaths(a, b)).map(([path, list]) => ({ path, access: memoryAccess(path), matches: list }));
}
