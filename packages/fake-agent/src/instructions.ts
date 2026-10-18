/**
 * What a real agent loads from its working folder when a session starts, so QA can see when a
 * session started over (real-Claude QA RC-02). Claude reads CLAUDE.md and every `@file` it
 * imports once per session; Codex reads AGENTS.md. The fake agent does the same when T3 opens a
 * session (`session/new`): CLAUDE.md and the `@path.md` files it imports, and theirs, up to five
 * hops (relative to the importing file, like Claude, never outside the folder; an escaped `\@` is
 * no import), or AGENTS.md
 * alone without a CLAUDE.md. `/persona` replies with what this session loaded. Nothing is re-read
 * until the next session, exactly like the real ones.
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export interface LoadedInstruction {
  readonly path: string;
  /** Null when the file was named but missing or unreadable. */
  readonly contents: string | null;
}

export interface SessionInstructions {
  readonly loadedAt: string;
  readonly files: ReadonlyArray<LoadedInstruction>;
}

const MAX_BYTES = 64 * 1024;
/** An `@path.md` import anywhere in the text: a relative path of plain segments, not after a backslash or a word character. */
const IMPORT = /(?<![\\\w])@([A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*\.md)\b/g;
const MAX_HOPS = 5;

function readFile(cwd: string, name: string): string | null {
  try {
    const file = NodePath.join(cwd, name);
    const stat = NodeFS.statSync(file);
    if (!stat.isFile()) return null;
    const text = NodeFS.readFileSync(file, "utf8");
    return text.length > MAX_BYTES ? `${text.slice(0, MAX_BYTES)}\n… (truncated)` : text;
  } catch {
    return null;
  }
}

/** Reads the folder's instruction files the way a session start does. */
export function loadSessionInstructions(cwd: string, now: () => string = () => new Date().toISOString()): SessionInstructions {
  const claudeMd = readFile(cwd, "CLAUDE.md");
  if (claudeMd === null) {
    const agents = readFile(cwd, "AGENTS.md");
    return { loadedAt: now(), files: agents === null ? [] : [{ path: "AGENTS.md", contents: agents }] };
  }
  const files: Array<LoadedInstruction> = [{ path: "CLAUDE.md", contents: claudeMd }];
  const follow = (from: string, text: string, hops: number) => {
    if (hops > MAX_HOPS) return;
    const folder = from.includes("/") ? from.slice(0, from.lastIndexOf("/") + 1) : "";
    for (const match of text.matchAll(IMPORT)) {
      const name = `${folder}${match[1]!}`;
      if (name.split("/").some((segment) => segment.startsWith(".")) || files.some((file) => file.path === name)) continue;
      const contents = readFile(cwd, name);
      files.push({ path: name, contents });
      if (contents !== null) follow(name, contents, hops + 1);
    }
  };
  follow("CLAUDE.md", claudeMd, 1);
  return { loadedAt: now(), files };
}

/** `/persona`'s reply: every file this session loaded at its start, verbatim. */
export function instructionsReply(instructions: SessionInstructions | null, sessionToken: string): string {
  if (instructions === null || instructions.files.length === 0) {
    return `**Fake agent** (no model was called): this session (${sessionToken}) loaded no instruction files when it started.`;
  }
  const sections = instructions.files.map((file) => `### ${file.path}\n\n${file.contents === null ? "_(missing)_" : file.contents.trim()}`);
  return [
    `**Fake agent** (no model was called): this session (${sessionToken}) loaded ${instructions.files.length === 1 ? "1 file" : `${instructions.files.length} files`} when it started, at ${instructions.loadedAt}. A real agent doesn't read them again until a new session.`,
    ...sections,
  ].join("\n\n");
}
