/**
 * Bring in from Claude Code and Codex (docs/design/import.md): the three shapes that cross a
 * boundary. The launcher's reader makes `RawImportFile`s, `readSources` (in the launcher process)
 * turns them into the `ImportScan` the control API returns, and `planBringIn` (in the web app)
 * turns a scan into the `ImportPlan` the owner previews.
 */

export const IMPORT_TOOLS = ["claude-code", "codex"] as const;
export type ImportTool = (typeof IMPORT_TOOLS)[number];

/** Where a file sat in its home; decides how it is parsed. */
export const IMPORT_PLACES = [
  "claude-agent",
  "claude-instructions",
  "claude-rule",
  "claude-memory",
  "claude-skill",
  "claude-json",
  "claude-mcp-json",
  "codex-instructions",
  "codex-config",
  "codex-role",
  "codex-prompt",
  "codex-skill",
] as const;
export type ImportPlace = (typeof IMPORT_PLACES)[number];

/** One file the launcher read, `path` relative to the home it came from (`.claude/agents/x.md`). */
export interface RawImportFile {
  readonly tool: ImportTool;
  readonly place: ImportPlace;
  readonly path: string;
  readonly text: string;
}

export const UNREAD_REASONS = ["symlink-out", "secret-place", "too-large", "too-many", "not-a-file", "unreadable"] as const;
export type UnreadReason = (typeof UNREAD_REASONS)[number];

/** A file the reader found and did not read. */
export interface UnreadFile {
  readonly tool: ImportTool;
  readonly path: string;
  readonly reason: UnreadReason;
}

export const FOUND_KINDS = ["agent", "instructions", "memory", "skill", "prompt", "mcp"] as const;
export type FoundKind = (typeof FOUND_KINDS)[number];

/** Why a found item is not brought in. */
export const SKIP_REASONS = [
  "no-name",
  "no-text",
  "unparsed",
  "project-memory",
  "path-rule",
  "duplicate",
] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

export interface FoundMeta {
  /** Agents: the colour it asked for (Claude's eight names). */
  readonly color?: string;
  /** Agents: the model it asked for (`sonnet`, `opus`, a model id…), display only. */
  readonly model?: string;
  /** Memories: the frontmatter `type`. */
  readonly memoryType?: string;
  /** Memories: the project folder it came from. */
  readonly project?: string;
  /** Agents: fields that do not carry over (`tools`, `hooks`, `permissionMode`…). */
  readonly dropped?: ReadonlyArray<string>;
  /** Instructions: `@` imports in the text, not followed. */
  readonly imports?: number;
  /** MCP: how it runs. */
  readonly transport?: "stdio" | "http" | "sse" | "ws" | "unknown";
  /** MCP: the program's base name (stdio) or the address's host (http). */
  readonly target?: string;
  /** MCP: env and header values it carries, never copied. */
  readonly secrets?: number;
  /** MCP: where it was configured (`user`, `local`, `project`). */
  readonly scope?: string;
  /** MCP: off in its own config. */
  readonly disabled?: boolean;
}

/** One thing found, already parsed and redacted. */
export interface FoundItem {
  /** Stable across runs: `<tool>:<kind>:<path>[#<name>]`. */
  readonly key: string;
  readonly tool: ImportTool;
  readonly kind: FoundKind;
  /** Relative to its home, for display. */
  readonly path: string;
  /** sha256 of the source (the file, or the server's entry): with `key`, what makes a run repeatable. */
  readonly hash: string;
  readonly name: string;
  readonly description?: string;
  /** The body (agents, instructions, memories), credentials replaced, at most the cap. */
  readonly text?: string;
  /** The body was longer than the cap and was cut. */
  readonly cut?: boolean;
  /** Credential kinds removed from the text (secrets `findSecretKinds`). */
  readonly secretKinds: ReadonlyArray<string>;
  readonly meta: FoundMeta;
  readonly skip?: SkipReason;
}

export interface ImportScan {
  readonly scanVersion: 1;
  /** Whether each tool's home exists here. */
  readonly tools: ReadonlyArray<{ readonly tool: ImportTool; readonly found: boolean }>;
  readonly items: ReadonlyArray<FoundItem>;
  readonly unread: ReadonlyArray<UnreadFile>;
}

/** What one run made, as the launcher's ledger keeps it. */
export type MadeEntry =
  | { readonly kind: "bot"; readonly key: string; readonly hash: string; readonly slug: string }
  | {
      readonly kind: "note";
      readonly key: string;
      readonly hash: string;
      readonly slug: string;
      /** The memory file written (`memory/imported/…`). */
      readonly path: string;
      /** Its contents' digest as written: Undo removes it only while it still matches. */
      readonly integrity: string;
      /** The line added to MEMORY.md. */
      readonly line: string;
      /** The found items the note holds (a note gathers many): each one's key and hash. */
      readonly items: ReadonlyArray<{ readonly key: string; readonly hash: string }>;
    };

export interface ImportRun {
  readonly id: string;
  readonly at: string;
  readonly made: ReadonlyArray<MadeEntry>;
}

export interface ImportLedger {
  readonly version: 1;
  readonly runs: ReadonlyArray<ImportRun>;
}

/** Caps the reader and the parser share. */
export const IMPORT_LIMITS = Object.freeze({
  /** A Markdown file (agent, instructions, memory, skill, prompt). */
  markdownBytes: 256 * 1024,
  /** `~/.claude.json` holds history too. */
  claudeJsonBytes: 16 * 1024 * 1024,
  /** `config.toml`, `.mcp.json`, a role file. */
  configBytes: 1024 * 1024,
  /** All files of one scan together. */
  totalBytes: 48 * 1024 * 1024,
  agents: 50,
  skills: 300,
  prompts: 100,
  rules: 50,
  memoryProjects: 200,
  memoriesPerProject: 100,
  memories: 500,
  mcpServers: 200,
  /** Characters of an agent's body kept (BotSpec persona.rules holds 20,000). */
  agentText: 19_000,
  /** Characters of one instructions file kept. */
  instructionsText: 60_000,
  /** Characters of one memory kept. */
  memoryText: 4_000,
  /** Characters of the memory note in total. */
  memoryNoteText: 120_000,
  /** Runs the ledger keeps. */
  runs: 50,
  /** Entries one run records. */
  madePerRun: 400,
});
