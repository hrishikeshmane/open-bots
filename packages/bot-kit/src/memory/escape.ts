/**
 * `@` imports in memory. CLAUDE.md imports MEMORY.md and USER.md, and Claude Code follows
 * `@path` recursively in every imported file, so an import in memory pulls that file into every
 * session: `@~/.claude/CLAUDE.md` or `@../other-bot/MEMORY.md` would reach outside the Bot,
 * `@AGENTS.md` would load persona text twice, and `@skills/x.md` would load a file nobody sees
 * in the memory panel. The policy, one rule for the panel's list and for every save:
 *
 *   safe   a memory file the panel lists, as Markdown: `@memory/projects.md` (up to the panel's
 *          depth), `@MEMORY.md`, `@USER.md`, `@DREAMS.md`. Bots chain their notes this way, and
 *          you can read every one of them here.
 *   unsafe anything else: an absolute or home path, `..`, a dotfile or dot-folder, a persona or
 *          harness file (CLAUDE.md, AGENTS.md, SOUL.md, IDENTITY.md, BOOTSTRAP.md, bot.json),
 *          `.openbots/` state, a file the panel doesn't list (`@notes.md`, `@knowledge/…`,
 *          `@skills/…`, deeper `memory/` paths, non-Markdown notes); or not a path at all
 *          (a typed "@ana").
 *
 * On save every unsafe site is written `\@` (F2's escape: a Markdown escape that starts no token),
 * wherever it came from (the Bot may have planted it); safe sites stay. So what the panel calls
 * unsafe is exactly what the next save escapes. The panel lists every site (`memoryImports`) with
 * a Neutralize action (`neutralizeImport`) for safe ones too. Emails survive (their `@` follows a
 * letter or digit), as in F2's `importSites`.
 */
import { importSites } from "../bots/persona.ts";
import { classifyBundlePath, HARNESS_NAMES } from "../domain/files.ts";
import { memoryAccess } from "./files.ts";

export type ImportVerdict = "memory" | "unlisted" | "outside" | "dot-path" | "persona" | "not-a-path";

export interface MemoryImport {
  /** Index of the `@` in the text. */
  readonly site: number;
  /** "@memory/projects.md" */
  readonly token: string;
  /** What it would load: "memory/projects.md". */
  readonly target: string;
  readonly verdict: ImportVerdict;
  /** Kept on save; everything else is escaped. */
  readonly safe: boolean;
}

const PLAIN_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
/** Instruction files the CLIs load at any depth (CLAUDE.md, AGENTS.md, GEMINI.md…), any case. */
const INSTRUCTION_NAMES = new Set(HARNESS_NAMES.map((name) => name.toLowerCase()));

/** The `@token` at an import site: the `@` and the non-space characters after it. */
function tokenAt(text: string, site: number): string {
  return /^@\S*/.exec(text.slice(site))?.[0] ?? "@";
}

/** What an import target is, by its spelling only (no file system). */
export function importVerdict(target: string): ImportVerdict {
  if (target === "") return "not-a-path";
  if (target.startsWith("/") || target.startsWith("~") || target.startsWith("\\") || /^[A-Za-z]:/.test(target)) return "outside";
  const segments = target.replace(/^\.\//, "").split("/");
  if (segments.some((segment) => segment === "..")) return "outside";
  if (segments.some((segment) => segment.startsWith("."))) return "dot-path";
  if (segments.some((segment) => !PLAIN_SEGMENT.test(segment))) return "not-a-path";
  if (segments.some((segment) => INSTRUCTION_NAMES.has(segment.toLowerCase()))) return "persona";
  const path = segments.join("/");
  const role = classifyBundlePath(path);
  if (role === "spec" || role === "generated" || role === "harness" || role === "state") return "persona";
  if (role === "hidden") return "dot-path";
  // Only what the panel lists, and only Markdown (what Claude reads as instructions-adjacent text).
  if (memoryAccess(path) !== "hidden" && /\.md$/i.test(path)) return "memory";
  return "unlisted";
}

/** Every import site in a memory file, in order. */
export function memoryImports(text: string): ReadonlyArray<MemoryImport> {
  return importSites(text).map((site) => {
    const token = tokenAt(text, site);
    const target = token.slice(1);
    const verdict = importVerdict(target);
    return { site, token, target, verdict, safe: verdict === "memory" };
  });
}

function escapeSites(text: string, sites: ReadonlyArray<number>): string {
  if (sites.length === 0) return text;
  let out = "";
  let last = 0;
  for (const site of [...sites].toSorted((a, b) => a - b)) {
    out += `${text.slice(last, site)}\\`;
    last = site;
  }
  return out + text.slice(last);
}

/** The text a save writes: every unsafe import escaped, wherever it is (safe memory chains stay). */
export function escapeUnsafeImports(text: string): { readonly text: string; readonly escaped: number } {
  const sites = memoryImports(text)
    .filter((found) => !found.safe)
    .map((found) => found.site);
  return { text: escapeSites(text, sites), escaped: sites.length };
}

/** The text with one import site (by its index in `memoryImports`) escaped. */
export function neutralizeImport(text: string, site: number): string {
  return memoryImports(text).some((found) => found.site === site) ? escapeSites(text, [site]) : text;
}

/**
 * The memory files a session reads when it starts: MEMORY.md and USER.md (CLAUDE.md imports both)
 * and every memory note they import safely, followed the way Claude follows imports (up to five
 * hops from CLAUDE.md). A nested note's import counts both from the Bot folder (how the panel reads
 * it) and from the note's own folder (how Claude resolves a relative import), so an edit of either
 * file restarts; the set may name files that don't exist yet (creating one is an edit too).
 * `contentsOf` gives a file's text, null when it isn't there or isn't read. An
 * owner's edit of any of them must restart the Bot's sessions to reach it (real-Claude QA RC-02).
 */
export function sessionStartMemoryPaths(contentsOf: (path: string) => string | null): ReadonlySet<string> {
  const loaded = new Set<string>();
  const visit = (path: string, hops: number) => {
    if (loaded.has(path) || hops > 5) return;
    loaded.add(path);
    const text = contentsOf(path);
    if (text === null) return;
    const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "";
    for (const found of memoryImports(text)) {
      // importVerdict rules on the target without a leading "./": follow that same path.
      const target = found.target.replace(/^\.\//, "");
      if (found.safe) visit(target, hops + 1);
      const relative = `${folder}${target}`;
      if (folder !== "" && importVerdict(relative) === "memory") visit(relative, hops + 1);
    }
  };
  visit("MEMORY.md", 1);
  visit("USER.md", 1);
  return loaded;
}
