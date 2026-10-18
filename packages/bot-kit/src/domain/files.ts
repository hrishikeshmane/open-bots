/**
 * Layout of a Bot folder (one T3 project per Bot, a non-Git directory) and the rule for which
 * paths may travel in a bundle's `files{}` (research 15 §2.4).
 */
import * as Schema from "effect/Schema";

export const BOT_SPEC_FILE = "bot.json";
/** Optional detached signature over canonical bot.json (F2). */
export const BOT_SIGNATURE_FILE = "bot.json.sig";
/**
 * Where BotState was planned to live inside the Bot folder. It lives in launcher storage instead
 * (control API `/v1/bots/:slug/state`); a file at this path is never read, only reported.
 * `.openbots/**` stays write-denied to Bots.
 */
export const LEGACY_BOT_STATE_FILE = ".openbots/state.json";
/** @deprecated BotState is no longer stored in the Bot folder; see LEGACY_BOT_STATE_FILE. */
export const BOT_STATE_FILE = LEGACY_BOT_STATE_FILE;
export const ROOM_SPEC_FILE = "room.json";

/**
 * Persona files generated from bot.json, each stamped "generated from bot.json" with its digest
 * kept in `BotState.generated`. AGENTS.md holds the rules (plus the soul inline for Codex).
 */
export const PERSONA_FILES = {
  soul: "SOUL.md",
  rules: "AGENTS.md",
  identity: "IDENTITY.md",
  /** First-run ritual, removed after use. */
  bootstrap: "BOOTSTRAP.md",
} as const;

/** Generated Claude Code entry point: only `@AGENTS.md @SOUL.md @IDENTITY.md @USER.md @MEMORY.md`. */
export const CLAUDE_MD_FILE = "CLAUDE.md";
export const MCP_CONFIG_FILE = ".mcp.json";
export const CLAUDE_SETTINGS_FILE = ".claude/settings.json";
export const CODEX_CONFIG_FILE = ".codex/config.toml";

/** Private memory: loaded by the home thread and its routines only, never exported. */
export const USER_FILE = "USER.md";
export const MEMORY_FILE = "MEMORY.md";
export const MEMORY_DIR = "memory";
export const DREAMS_FILE = "DREAMS.md";

/** The only top-level folders a bundle's files{} may use. */
export const BUNDLE_ROOTS = ["skills", "assets", "knowledge"] as const;
export const MAX_BUNDLE_FILES = 512;
export const MAX_BUNDLE_FILE_BYTES = 1_048_576;
/** All files together (512 × 1 MiB would be far too much to preview, scan or sign). */
export const MAX_BUNDLE_BYTES = 25 * 1_048_576;

/** Folder name for a Bot under the install's bots root (e.g. ~/open-bots/bots/<slug>). */
export function botFolder(botsRoot: string, slug: string): string {
  return `${botsRoot.replace(/\/+$/, "")}/${slug}`;
}

/**
 * Harness files: CLI config and auto-loaded instruction files. They are always generated
 * locally and never imported or exported, because project-level CLI config can widen the
 * sandbox and carry hooks. Matched case-insensitively at any depth (macOS volumes are
 * case-insensitive, and the CLIs also load nested CLAUDE.md / AGENTS.md / GEMINI.md). Any
 * other dotfile is rejected as "hidden", so only dot-less names need listing beyond these.
 */
export const HARNESS_NAMES = [
  "CLAUDE.md",
  "CLAUDE.local.md",
  "AGENTS.md",
  "AGENTS.override.md",
  "AGENT.md",
  "GEMINI.md",
  ".mcp.json",
  ".claude",
  ".codex",
  ".agents",
  ".gemini",
  ".git",
] as const;

export type BundlePathRole =
  | "portable" //        skills/**, assets/**, knowledge/**
  | "spec" //            bot.json and its signature: the bundle's JSON, not a listed file
  | "generated" //       persona files rendered from bot.json
  | "harness" //         see HARNESS_NAMES
  | "hidden" //          any other dotfile or dot-folder (.cursor/, .vscode/, .env, .npmrc, …)
  | "state" //           .openbots/**
  | "private-memory" //  USER.md, MEMORY.md, memory/**, DREAMS.md
  | "outside-roots"; //  anything else at the top level

const lower = (values: ReadonlyArray<string>) => new Set(values.map((value) => value.toLowerCase()));
const SPEC_NAMES = lower([BOT_SPEC_FILE, BOT_SIGNATURE_FILE]);
const GENERATED_NAMES = lower(Object.values(PERSONA_FILES));
const PRIVATE_NAMES = lower([USER_FILE, MEMORY_FILE, MEMORY_DIR, DREAMS_FILE]);
const HARNESS = lower(HARNESS_NAMES);
const ROOTS = lower(BUNDLE_ROOTS);

/** Classifies a syntactically valid bundle-relative path (see `bundlePathProblem`). */
export function classifyBundlePath(path: string): BundlePathRole {
  const segments = path.toLowerCase().split("/");
  const [first = "", ...rest] = segments;
  const isRootFile = rest.length === 0;
  if (isRootFile && SPEC_NAMES.has(first)) return "spec";
  if (isRootFile && GENERATED_NAMES.has(first)) return "generated";
  if (PRIVATE_NAMES.has(first)) return "private-memory";
  if (first === ".openbots") return "state";
  if (segments.some((segment) => HARNESS.has(segment))) return "harness";
  if (segments.some((segment) => segment.startsWith("."))) return "hidden";
  if (!ROOTS.has(first)) return "outside-roots";
  return "portable";
}

/** True for CLI harness files at any depth (never import, never export). */
export const isHarnessPath = (path: string): boolean => classifyBundlePath(path) === "harness";

const ROLE_PROBLEMS: Readonly<Record<Exclude<BundlePathRole, "portable">, string>> = {
  spec: "is the bundle's own JSON, not a listed file",
  generated: "is generated from bot.json (persona and identity fields), never shipped as a file",
  harness:
    "is a harness file (CLAUDE.md, AGENTS.md, GEMINI.md, .mcp.json, .claude/, .codex/, .agents/, .git/): always generated locally, never part of a bundle",
  hidden: "is a hidden file or folder, never part of a bundle",
  state: "is local install state, never part of a bundle",
  "private-memory": "is private memory, which never leaves this install",
  "outside-roots": `must live under ${BUNDLE_ROOTS.map((root) => `${root}/`).join(", ")}`,
};

/** Why `path` can't be a bundle file (a sentence naming it), or undefined when it can. */
export function bundlePathProblem(path: string): string | undefined {
  if (path.length === 0 || path.length > 200) return "a bundle path must be 1-200 characters";
  // Checked before the path is echoed, so messages never carry control or bidi characters.
  if (!/^[A-Za-z0-9._/-]+$/.test(path)) {
    return "a bundle path may only contain letters, digits, '.', '_', '-' and '/'";
  }
  const quoted = `"${path}"`;
  const segments = path.split("/");
  if (segments.some((segment) => segment.length === 0)) {
    return `${quoted} must be relative, without empty segments`;
  }
  // Windows drops a trailing dot, so "claude.md." would land as CLAUDE.md.
  if (segments.some((segment) => segment.endsWith(".") && segment !== "." && segment !== "..")) {
    return `${quoted} may not end a file or folder name with '.'`;
  }
  const role = classifyBundlePath(path);
  if (role !== "portable") return `${quoted} ${ROLE_PROBLEMS[role]}`;
  // Roots are matched as written elsewhere (skill ownership, executables), so spell them exactly.
  if (!(BUNDLE_ROOTS as ReadonlyArray<string>).includes(segments[0] ?? "")) {
    return `${quoted} must start with ${BUNDLE_ROOTS.map((root) => `${root}/`).join(", ")} in lowercase`;
  }
  return undefined;
}

/** A bundle-relative path to a portable file. Harness, state and private paths don't decode. */
export const BundlePath = Schema.String.check(
  Schema.makeFilter((path: string) => bundlePathProblem(path) ?? true, {
    expected: "a portable bundle path under skills/, assets/ or knowledge/",
  }),
);
