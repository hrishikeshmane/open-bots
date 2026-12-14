/**
 * BotSpec v1: the portable, shareable half of a Bot (research 15 §2.3), stored as `bot.json`.
 * It holds no secrets, no private memory and nothing machine-specific, and never references
 * T3 ids. Persona text is inline, so one JSON object is what gets digested, signed and diffed;
 * the Bot folder's SOUL.md / AGENTS.md / IDENTITY.md are generated from it.
 *
 * v1 was amended in place before anything shipped (research 15 §2.5): no bot.json in the
 * earlier draft shape (`slug`, `persona.instructions`, `provider`, `skills: string[]`,
 * `enabledByDefault`, `access`) was ever written, so there is no draft → v1 migration. Bump
 * `specVersion` to 2, with a migration in this folder, the first time a public bundle exists.
 */
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { BundlePath, bundlePathProblem, MAX_BUNDLE_BYTES, MAX_BUNDLE_FILE_BYTES, MAX_BUNDLE_FILES } from "./files.ts";
import { DESCRIPTION_MAX, NAME_MAX, PERSONA_MAX } from "./limits.ts";
import {
  BotAvatar,
  defaultArray,
  Id,
  Integrity,
  IsoDateTime,
  jsonValueProblem,
  Line,
  MentionName,
  RelativePath,
  REVERSE_DNS,
  SemVer,
  SpecId,
  Text,
  ToolClass,
  uniqueBy,
  urlProblem,
  WebUrl,
} from "./primitives.ts";
import { RoutineSpec } from "./routines.ts";

export const BOT_SPEC_VERSION = 1 as const;

export const BotPersona = Schema.Struct({
  /** → SOUL.md: voice, values, boundaries. */
  soul: Text(PERSONA_MAX),
  /** → AGENTS.md: operating rules, standing orders, red lines. */
  rules: Text(PERSONA_MAX),
  /** → BOOTSTRAP.md: first-run ritual, removed after use. */
  bootstrap: Schema.optional(Text(8_000)),
  /** Seeds USER.md once: questions, never answers. */
  userTemplate: Schema.optional(Text(4_000)),
  /** Named voice preset (e.g. "colleague"), resolved by bot-web. */
  voicePreset: Schema.optional(Id),
});
export type BotPersona = typeof BotPersona.Type;

/** → IDENTITY.md lines. Name comes from `name`, Emoji from `avatar.glyph`. */
export const BotIdentity = Schema.Struct({
  creature: Schema.optional(Line(40)),
  vibe: Schema.optional(Line(120)),
});
export type BotIdentity = typeof BotIdentity.Type;

/**
 * An open driver name with T3's `ProviderDriverKind` slug rule (claudeAgent, codex, muse, grok,
 * cursor, opencode, pi, acp…). Checked against the install's live catalog at import time;
 * an unknown driver is a notice, not an error.
 */
export const ProviderDriver = Schema.String.check(
  Schema.isPattern(/^[a-zA-Z][a-zA-Z0-9_-]*$/, { expected: 'a provider driver name like "claudeAgent" or "codex"' }),
  Schema.isMaxLength(64),
);

/** A hint only: the install decides which provider instance actually runs the Bot. */
export const BotProviderHint = Schema.Struct({
  driver: ProviderDriver,
  model: Schema.optional(Line(120)),
  /** Coarse and portable; mapped to each provider's own options when applied. */
  effort: Schema.optional(Schema.Literals(["low", "medium", "high"])),
});
export type BotProviderHint = typeof BotProviderHint.Type;

/** An Executor app slug. */
export const AppSlug = Schema.String.check(
  Schema.isPattern(/^[a-z0-9][a-z0-9_-]{0,63}$/, { expected: 'an app slug like "gmail" (lowercase letters, digits, "_", "-")' }),
);
/** A connectors-mcp tool name: `<app>_<tool>`, snake_case, at most 64 characters. */
export const ConnectorToolName = Schema.String.check(
  Schema.isPattern(/^[a-z0-9][a-z0-9_]{0,63}$/, { expected: 'a snake_case tool name like "gmail_create_draft"' }),
);

/** The `<app>_` prefix connectors-mcp puts on every tool of an app (its `snake(app)`). */
export const connectorToolPrefix = (app: string): string => `${app.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "")}_`;

/** Every listed tool belongs to the entry's own app, so a Gmail requirement can't name Slack tools. */
export const toolsOfOwnApp = Schema.makeFilter(
  (entry: { readonly app: string; readonly tools?: ReadonlyArray<string> | undefined }) => {
    const prefix = connectorToolPrefix(entry.app);
    return (entry.tools ?? []).flatMap((tool, index) =>
      tool.startsWith(prefix) && tool.length > prefix.length
        ? []
        : [{ path: ["tools", index], issue: `"${tool}" is not a ${entry.app} tool (its tools start with "${prefix}")` }],
    );
  },
  { expected: "tools of the entry's own app" },
);

/**
 * An app the Bot needs through the connector adapter (Executor), never a credential.
 * `classes` is a ceiling: the owner's grant (BotState.grants) is at most this and defaults to
 * read. v1 has no third-party `mcpServers`; reserve those under `extensions`.
 */
export const ConnectorRequirement = Schema.Struct({
  app: AppSlug,
  classes: Schema.Array(ToolClass).check(Schema.isMinLength(1), Schema.isUnique()),
  /** A narrower allowlist within the ceiling, e.g. gmail_create_draft. */
  tools: Schema.optional(
    Schema.Array(ConnectorToolName).check(Schema.isMinLength(1), Schema.isMaxLength(64), Schema.isUnique()),
  ),
  /** Shown verbatim on the consent card. */
  reason: Line(400),
  optional: Schema.optional(Schema.Boolean),
  /** "work" / "personal": never an account id. */
  accountHint: Schema.optional(Line(40)),
  /** Informational, feeds the risk badge. */
  oauthScopes: Schema.optional(Schema.Array(Line(200)).check(Schema.isMaxLength(32))),
}).check(toolsOfOwnApp);
export type ConnectorRequirement = typeof ConnectorRequirement.Type;

const GitCommit = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/, { expected: "a full 40-character git commit id" }));
const BinName = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9._+-]{1,64}$/, { expected: 'a program name like "jq"' }));
const EnvName = Schema.String.check(
  Schema.isPattern(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/, { expected: 'an environment variable name like "API_TOKEN"' }),
);

/**
 * A git source: a public https host (no IP literals, localhost or local network names), with no
 * userinfo, ?query or #fragment, so nothing can smuggle a token or a git option.
 */
export const GitUrl = Schema.String.check(
  Schema.makeFilter((url: string) => urlProblem(url, { schemes: ["https"], publicHost: true }) ?? true, {
    expected: "an https:// git URL on a public host",
  }),
);

const CLAWHUB_PART = /^[A-Za-z0-9](?:[A-Za-z0-9_.-]{0,62}[A-Za-z0-9_-])?$/;
/** A ClawHub skill ref: exactly `owner/name`; no leading '-' or '.', no '..' and no empty parts. */
export const ClawHubRef = Schema.String.check(
  Schema.makeFilter(
    (ref: string) => {
      const parts = ref.split("/");
      return parts.length === 2 && parts.every((part) => CLAWHUB_PART.test(part) && !part.includes(".."));
    },
    { expected: 'a ClawHub ref like "owner/skill"' },
  ),
);

/** Where a skill comes from. Always pinned: never "whatever skill is named X". */
export const SkillSource = Schema.Union([
  /** skills/<name>/** listed in `files`. */
  Schema.Struct({ type: Schema.Literal("bundled") }),
  Schema.Struct({ type: Schema.Literal("git"), url: GitUrl, commit: GitCommit, path: Schema.optional(RelativePath) }),
  Schema.Struct({ type: Schema.Literal("clawhub"), ref: ClawHubRef, version: SemVer }),
]).annotate({ expected: 'a skill source of type "bundled", "git" or "clawhub"' });
export type SkillSource = typeof SkillSource.Type;

export const SkillRef = Schema.Struct({
  /** = SKILL.md `name` = directory name (AgentSkills rule). */
  name: Id,
  source: SkillSource,
  /** Tree digest: sha256 over sorted "path\0integrity\n" lines. */
  integrity: Integrity,
  /** Display only. */
  requires: Schema.optional(Schema.Struct({ bins: defaultArray(BinName, 32), env: defaultArray(EnvName, 32) })),
});
export type SkillRef = typeof SkillRef.Type;

export const FileEntry = Schema.Struct({
  integrity: Integrity,
  size: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: MAX_BUNDLE_FILE_BYTES })),
  /** Scripts get a "runs code" badge. Only skills/<name>/scripts/ files may set it. */
  executable: Schema.optional(Schema.Boolean),
});
export type FileEntry = typeof FileEntry.Type;

/**
 * Every non-JSON byte in the bundle (skill files, avatar image, knowledge notes), keyed by
 * bundle path. Keys are plain strings checked here, rather than a refined key schema, because a
 * refined record key makes the default decoder silently DROP a non-matching entry such as
 * "CLAUDE.md". This way both the local and the strict decoder reject it, with its path.
 *
 * The set must also unpack the same everywhere: no two paths that are one file on a
 * case-insensitive disk, one folder spelled two ways, or a name that is both a file and a folder.
 */
export const BundleFiles = Schema.Record(Schema.String, FileEntry).check(
  Schema.isMaxProperties(MAX_BUNDLE_FILES),
  Schema.makeFilter(
    (files: Readonly<Record<string, FileEntry>>) => {
      const issues: Array<Schema.FilterIssue> = [];
      const filesFolded = new Map<string, string>();
      const foldersFolded = new Map<string, string>();
      let total = 0;
      for (const [path, entry] of Object.entries(files)) {
        total += entry.size;
        const problem = bundlePathProblem(path);
        if (problem !== undefined) {
          issues.push({ path: [path], issue: problem });
          continue;
        }
        const other = filesFolded.get(path.toLowerCase());
        if (other !== undefined) {
          issues.push({ path: [path], issue: `"${path}" and "${other}" are the same file on case-insensitive disks` });
          continue;
        }
        filesFolded.set(path.toLowerCase(), path);
        const segments = path.split("/");
        for (let end = 1; end < segments.length; end += 1) {
          const folder = segments.slice(0, end).join("/");
          const written = foldersFolded.get(folder.toLowerCase());
          if (written === undefined) foldersFolded.set(folder.toLowerCase(), folder);
          else if (written !== folder) {
            issues.push({ path: [path], issue: `"${path}" spells the folder "${written}" as "${folder}"` });
            break;
          }
        }
      }
      for (const [folded, path] of filesFolded) {
        if (foldersFolded.has(folded)) issues.push({ path: [path], issue: `"${path}" is both a file and a folder` });
      }
      if (total > MAX_BUNDLE_BYTES) {
        issues.push({ path: [], issue: `files add up to ${total} bytes; a bundle holds at most ${MAX_BUNDLE_BYTES} (25 MiB)` });
      }
      return issues;
    },
    { expected: "portable bundle files" },
  ),
);
export type BundleFiles = typeof BundleFiles.Type;

export const IMPORT_FORMATS = [
  "openclaw-workspace",
  "openclaw-claw",
  "hermes-profile",
  "muse-export",
  "openmausbot-team",
  "claude-plugin",
  "claude-subagent",
  "agent-plugin",
  /** "Describe a Bot": a draft one model turn made from text the owner wrote or pasted (bots/describe.ts). */
  "pasted-text",
] as const;

export const Provenance = Schema.Struct({
  /** e.g. "OpenBots@0.4.0" ("open-bots@…" before the name). */
  createdWith: Line(80),
  importedFrom: Schema.optional(
    Schema.Struct({ format: Schema.Literals(IMPORT_FORMATS), sourceIntegrity: Schema.optional(Integrity), at: IsoDateTime }),
  ),
  derivedFrom: Schema.optional(
    Schema.Struct({ id: SpecId, version: SemVer, integrity: Integrity, signer: Schema.optional(Line(200)) }),
  ),
});
export type Provenance = typeof Provenance.Type;

export const BotAuthor = Schema.Struct({
  name: Line(80),
  url: Schema.optional(WebUrl),
  handle: Schema.optional(Line(80)),
});
export type BotAuthor = typeof BotAuthor.Type;

/** Reserved for rooms (research 15 §4.8). */
export const BotRoomHints = Schema.Struct({
  mentionName: Schema.optional(MentionName),
  canLead: Schema.optional(Schema.Boolean),
});
export type BotRoomHints = typeof BotRoomHints.Type;

/**
 * Forward-compatible data under reverse-DNS namespaces ("ai.openclaw", "dev.open-bots"), like
 * Agent Plugins' `extensions.com.openai`. Values are opaque; promoted into the core at the next
 * specVersion. The only place a strict decode accepts keys it doesn't know.
 *
 * Each value must be small, plain JSON: at most 16 levels deep and 64 KiB serialized, so a
 * hostile value can't overflow the stack in JSON.stringify, findSecrets or the preview.
 */
export const MAX_EXTENSION_DEPTH = 16;
export const MAX_EXTENSION_CHARS = 64 * 1024;
export const BotExtensions = Schema.Record(Schema.String, Schema.Unknown).check(
  Schema.isMaxProperties(32),
  Schema.makeFilter(
    (extensions: Readonly<Record<string, unknown>>) =>
      Object.entries(extensions).flatMap(([key, value]) => {
        if (key.length > 120 || !REVERSE_DNS.test(key)) {
          return [{ path: [key], issue: `extension namespaces are reverse-DNS names like "ai.openclaw"` }];
        }
        const problem = jsonValueProblem(value, { maxDepth: MAX_EXTENSION_DEPTH, maxChars: MAX_EXTENSION_CHARS });
        return problem === undefined ? [] : [{ path: [key], issue: `the "${key}" extension ${problem}` }];
      }),
    { expected: "small JSON values under reverse-DNS namespaces" },
  ),
);

const BotSpecFields = Schema.Struct({
  specVersion: Schema.Literal(BOT_SPEC_VERSION),
  /** The author's stable id (the local folder slug is BotState.slug). */
  id: SpecId,
  /** The author's bundle version; export asks for a bump when content changed. */
  version: SemVer,
  name: Line(NAME_MAX),
  /** Short role label shown under the name, e.g. "Chief of Staff". */
  label: Schema.optional(Line(24)),
  description: Text(DESCRIPTION_MAX),
  avatar: BotAvatar,
  identity: Schema.optional(BotIdentity),
  author: Schema.optional(BotAuthor),
  /** SPDX expression. */
  license: Schema.optional(Line(80)),
  homepage: Schema.optional(WebUrl),
  persona: BotPersona,
  /** Ordered preference; a recipient may have only one CLI. */
  providers: defaultArray(BotProviderHint, 8),
  starterRoutines: defaultArray(
    RoutineSpec,
    32,
    uniqueBy((routine: RoutineSpec) => routine.id, "routine id"),
  ),
  requiredConnectors: defaultArray(
    ConnectorRequirement,
    32,
    uniqueBy((connector: ConnectorRequirement) => connector.app, "connector app"),
  ),
  skills: defaultArray(
    SkillRef,
    64,
    uniqueBy((skill: SkillRef) => skill.name, "skill name"),
  ),
  /** Publisher reference notes (audience "public") under knowledge/, listed in `files`. Never merged into MEMORY.md. */
  knowledge: defaultArray(BundlePath, 128, Schema.isUnique({ expected: "knowledge paths listed once each" })),
  rooms: Schema.optional(BotRoomHints),
  files: BundleFiles.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  provenance: Provenance,
  extensions: Schema.optional(BotExtensions),
});

/** Checks that span fields: references into `files` and where executables may live. */
function crossFieldIssues(spec: typeof BotSpecFields.Type): Array<Schema.FilterIssue> {
  const issues: Array<Schema.FilterIssue> = [];
  const listed = (path: string) => Object.hasOwn(spec.files, path);
  spec.knowledge.forEach((path, index) => {
    if (!path.startsWith("knowledge/")) issues.push({ path: ["knowledge", index], issue: `"${path}" must live under knowledge/` });
    else if (!listed(path)) issues.push({ path: ["knowledge", index], issue: `"${path}" is not listed in files` });
  });
  const bundled = new Set<string>();
  spec.skills.forEach((skill, index) => {
    if (skill.source.type !== "bundled") return;
    bundled.add(skill.name);
    const manifest = `skills/${skill.name}/SKILL.md`;
    if (!listed(manifest)) issues.push({ path: ["skills", index], issue: `bundled skill "${skill.name}" needs ${manifest} in files` });
  });
  for (const [path, entry] of Object.entries(spec.files)) {
    const segments = path.split("/");
    const [root, owner = "", folder] = segments;
    if (root === "skills" && !bundled.has(owner)) {
      issues.push({ path: ["files", path], issue: `"${path}" belongs to no bundled skill` });
    }
    // A file inside skills/<name>/scripts/, not a file that is itself named "scripts".
    if (entry.executable === true && !(root === "skills" && folder === "scripts" && segments.length >= 4)) {
      issues.push({ path: ["files", path, "executable"], issue: "only skills/<name>/scripts/ files may be executable" });
    }
  }
  return issues;
}

export const BotSpec = BotSpecFields.check(Schema.makeFilter(crossFieldIssues, { expected: "a consistent BotSpec" }));
export type BotSpec = typeof BotSpec.Type;

/** Decodes this install's own bot.json (lenient: unknown keys are stripped). Throws. */
export const decodeBotSpec = Schema.decodeUnknownSync(BotSpec);
export const encodeBotSpec = Schema.encodeSync(BotSpec);
