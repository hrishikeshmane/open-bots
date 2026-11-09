/**
 * The portable `.openbots.json` share file (research 15 §2.4 flat form). Files exported before
 * the OpenBots name end in `.openbot.json` and import the same way: the contents decide.
 *
 *   { "openbot": 1, "spec": { …BotSpec… }, "integrity": "sha256-…", "exportedAt": "…",
 *     "files": { "knowledge/notes.md": { "encoding": "utf8", "content": "…" } } }
 *
 * `integrity` is the sha256 of the JCS-canonical spec, so one digest pins everything; the
 * persona and starter routines are inline in the spec, and every carried file's digest and size
 * are in `spec.files`. Knowledge files (publisher reference notes under knowledge/) install into
 * the Bot folder; bundled skills and assets are listed, never installed. What an export can carry is decided by
 * construction: it is built from the BotSpec alone, never from the Bot folder or BotState, so
 * memory (USER.md, MEMORY.md, memory/), BotState (placement, grants, audiences, refs), connector
 * keys, secrets and transcripts are not representable. A secret scan blocks anyway, and a
 * personal-data scan warns.
 *
 * Import runs one pipeline for files, pastes and drops: size cap → JSON → envelope (strict:
 * unknown keys are errors) → `decodeForeignBotSpec` (strict) → integrity check → lint →
 * carried files against their digests → lint (persona, routines, knowledge) → install plan with a
 * planDigest the consent binds to → routines paused, nothing granted.
 * Hidden characters (tags, bidi controls, zero-width…) are removed on install, always: the
 * preview lists them (`ParsedImport.hidden`), and "install anyway" never installs text the
 * owner couldn't see.
 */
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";

import {
  canonicalJson,
  decodeForeignBotSpec,
  encodeBotSpec,
  findPersonalData,
  findSecrets,
  integrityOf,
  specIntegrity,
  utf8,
  type BotSpec,
  type RoutineSpec,
  type SecretFinding,
  type SpecIssue,
} from "../domain/index.ts";
import { hiddenInJson, stripHiddenChars, stripHiddenJson, type HiddenInField } from "./hidden.ts";
import { lintSpec, type LintFinding } from "./lint.ts";
import { freeSlug, placementOf, PlanError, planFolder, type BotDraft, type NewBotPlan, type PlanContext } from "./plan.ts";
import { planRoutines } from "./routines.ts";
import { checkSignatures, type SignatureCheck } from "./signature.ts";

export const OPENBOT_FORMAT = 1 as const;
/** The flat form's size limit (research 15 §2.4). */
export const MAX_OPENBOT_BYTES = 2 * 1024 * 1024;
/** What new exports end in. */
export const SHARE_EXTENSION = ".openbots.json";
/** What exports ended in before the OpenBots name; import still takes them. */
export const LEGACY_SHARE_EXTENSION = ".openbot.json";
/** Every share-file ending import takes, newest first. */
export const SHARE_EXTENSIONS = [SHARE_EXTENSION, LEGACY_SHARE_EXTENSION] as const;
/**
 * The import file picker's `accept`: both share endings, any JSON (a bot.json, a renamed file,
 * an OpenMausBot `.openmaus.json` or `.mausteam.json`) and Markdown (a BotMRR team, mausbot.ts).
 */
export const IMPORT_ACCEPT = [...SHARE_EXTENSIONS, ".json", "application/json", ".md", "text/markdown"].join(",");

/**
 * What a file's name says it is: `share` an `.openbots.json`, `legacy-share` an `.openbot.json`,
 * `spec` a bare `bot.json`, `other` anything else. A hint for the import screen only: the
 * contents decide what a file is (`parseImport`), so a renamed file still imports.
 */
export function shareFileKind(name: string): "share" | "legacy-share" | "spec" | "other" {
  const lower = name.trim().toLowerCase();
  if (lower.endsWith(SHARE_EXTENSION)) return "share";
  if (lower.endsWith(LEGACY_SHARE_EXTENSION)) return "legacy-share";
  if (lower === "bot.json" || lower.endsWith("/bot.json")) return "spec";
  return "other";
}

/** A file carried in the envelope. Text only in this version (knowledge notes). */
export interface CarriedFile {
  readonly encoding: "utf8";
  readonly content: string;
}

export interface OpenBotFile {
  readonly openbot: typeof OPENBOT_FORMAT;
  /** The encoded BotSpec. */
  readonly spec: unknown;
  /** sha256 of the JCS-canonical spec. */
  readonly integrity: string;
  readonly exportedAt: string;
  /** Contents of the knowledge files `spec.files` lists, by bundle path. */
  readonly files?: Readonly<Record<string, CarriedFile>>;
}

/** A knowledge file as it arrived and as it installs (hidden characters removed). */
export interface KnowledgeFile {
  readonly path: string;
  /** The text as the file has it (the preview shows hidden characters as chips). */
  readonly text: string;
  /** What gets written: `text` without hidden characters. */
  readonly installed: string;
  /** Digest and size of `installed`, recorded in the installed spec and BotState. */
  readonly integrity: string;
  readonly size: number;
}

const ENVELOPE_KEYS = new Set(["openbot", "spec", "integrity", "exportedAt", "files", "signatures"]);

export type ExportResult =
  | {
      readonly ok: true;
      readonly file: OpenBotFile;
      /** Pretty JSON, what gets downloaded or copied. */
      readonly text: string;
      readonly fileName: string;
      /** Personal data the owner may not want to share (emails, phones, home paths). */
      readonly warnings: ReadonlyArray<SecretFinding>;
      /** Knowledge files left out: missing, or changed since they were installed. */
      readonly omitted: ReadonlyArray<string>;
    }
  | { readonly ok: false; readonly secrets: ReadonlyArray<SecretFinding> };

/** `<id>-<version>.openbots.json` */
export const exportFileName = (spec: { readonly id: string; readonly version: string }) => `${spec.id}-${spec.version}${SHARE_EXTENSION}`;

/**
 * Builds the export of a Bot from its spec. `routines` replaces the starter routines (the Bot's
 * live routines as the owner edited them; omit to keep the spec's). Routines travel as
 * templates: the importer always creates them paused. `knowledge` is the Bot folder's knowledge
 * files as read now (path → contents, null when unreadable): a file travels only when it still
 * matches the digest its spec recorded, so whatever changed it can't ride along; the others are
 * left out of the spec and named in `omitted`. Skills and assets never travel in this version.
 */
export function buildExport(input: {
  readonly spec: BotSpec;
  readonly routines?: ReadonlyArray<RoutineSpec>;
  readonly knowledge?: Readonly<Record<string, string | null>>;
  readonly now: string;
  readonly createdWith: string;
}): ExportResult {
  const carried: Record<string, CarriedFile> = {};
  const omitted: Array<string> = [];
  for (const path of input.spec.knowledge) {
    const content = input.knowledge?.[path];
    const entry = input.spec.files[path];
    if (typeof content === "string" && entry !== undefined && integrityOf(content) === entry.integrity) carried[path] = { encoding: "utf8", content };
    else omitted.push(path);
  }
  const kept = Object.keys(carried);
  const encoded = encodeBotSpec({
    ...input.spec,
    starterRoutines: input.routines ?? input.spec.starterRoutines,
    skills: [],
    knowledge: kept,
    files: Object.fromEntries(kept.map((path) => [path, input.spec.files[path]!])),
    provenance: { ...input.spec.provenance, createdWith: input.createdWith },
  });
  const spec: unknown = JSON.parse(JSON.stringify(encoded));
  // The export must be something this install's strict importer accepts.
  const check = decodeForeignBotSpec(spec);
  if (Result.isFailure(check)) throw new PlanError({ issues: check.failure.issues });
  const texts = Object.fromEntries(kept.map((path) => [path, carried[path]!.content]));
  const secrets = [...findSecrets(spec), ...findSecrets(texts, "$.files")];
  if (secrets.length > 0) return { ok: false, secrets };
  const file: OpenBotFile = {
    openbot: OPENBOT_FORMAT,
    spec,
    integrity: specIntegrity(spec),
    exportedAt: input.now,
    ...(kept.length > 0 ? { files: carried } : {}),
  };
  return {
    ok: true,
    file,
    text: `${JSON.stringify(file, null, 2)}\n`,
    fileName: exportFileName(check.success),
    warnings: [...findPersonalData(spec), ...findPersonalData(texts, "$.files")],
    omitted,
  };
}

export type ImportFailureReason = "too-large" | "not-json" | "not-openbot" | "newer-version" | "invalid" | "tampered";

export interface ImportFailure {
  readonly reason: ImportFailureReason;
  readonly message: string;
  readonly issues: ReadonlyArray<SpecIssue>;
}

export interface ParsedImport {
  readonly spec: BotSpec;
  /** The spec exactly as it arrived (JSON). */
  readonly rawSpec: unknown;
  /** sha256 of the arrived spec, canonical. */
  readonly integrity: string;
  /** "bundle": an .openbots.json (or an older .openbot.json); "spec": a bare bot.json. */
  readonly format: "bundle" | "spec";
  /** The file carried a digest and it matched (false: unpinned). */
  readonly pinned: boolean;
  readonly lint: ReadonlyArray<LintFinding>;
  /** Hidden characters the install removes, per field of the installed spec (and knowledge file). */
  readonly hidden: ReadonlyArray<HiddenInField>;
  /** Knowledge files that install with the Bot, checked against their digests. */
  readonly knowledge: ReadonlyArray<KnowledgeFile>;
  /** Who signed it (signature.ts): "unsigned" for a file without one and for a bare bot.json. */
  readonly signature: SignatureCheck;
  /** Things this version does not install, said plainly. */
  readonly notices: ReadonlyArray<string>;
}

/** "1 skill", "3 skills", "" for none. */
const count = (n: number, noun: string) => (n === 0 ? "" : `${n} ${noun}${n === 1 ? "" : "s"}`);

const NOT_A_BOT = "This isn't an OpenBots Bot (expected an .openbots.json, an older .openbot.json or a bot.json).";

const fail = (reason: ImportFailureReason, message: string, issues: ReadonlyArray<SpecIssue> = []) =>
  Result.fail<ImportFailure>({ reason, message, issues });

/** Parses and checks an import (file contents, a paste or a drop). Never throws. */
export function parseImport(text: string): Result.Result<ParsedImport, ImportFailure> {
  if (text.length > MAX_OPENBOT_BYTES) return fail("too-large", `The file is larger than ${MAX_OPENBOT_BYTES / 1024 / 1024} MiB.`);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return fail("not-json", "This isn't JSON. Export a Bot from OpenBots to get an .openbots.json file.");
  }
  if (!Predicate.isObject(json) || Array.isArray(json)) return fail("not-openbot", NOT_A_BOT);
  let rawSpec: unknown;
  let format: ParsedImport["format"];
  let declared: unknown;
  let carried: Record<string, unknown> | null = null;
  let signatures: unknown;
  const notices: Array<string> = [];
  if ("openbot" in json) {
    const unknownKeys = Object.keys(json).filter((key) => !ENVELOPE_KEYS.has(key));
    if (unknownKeys.length > 0) {
      return fail("invalid", `Unexpected field${unknownKeys.length === 1 ? "" : "s"} in the file: ${unknownKeys.slice(0, 5).map((key) => JSON.stringify(key.slice(0, 40))).join(", ")}.`, unknownKeys.map((key) => ({ path: [key], message: "is not part of an .openbots.json" })));
    }
    if (typeof json["openbot"] === "number" && json["openbot"] > OPENBOT_FORMAT) {
      return fail("newer-version", `Made with a newer OpenBots (format ${json["openbot"]}); update OpenBots to import it.`);
    }
    if (json["openbot"] !== OPENBOT_FORMAT) return fail("invalid", "The file's \"openbot\" format must be 1.");
    format = "bundle";
    rawSpec = json["spec"];
    declared = json["integrity"];
    const files = json["files"];
    if (files !== undefined && !(Predicate.isObject(files) && !Array.isArray(files))) return fail("invalid", "\"files\" must be an object.");
    carried = (files ?? {}) as Record<string, unknown>;
    signatures = json["signatures"];
  } else if ("specVersion" in json) {
    format = "spec";
    rawSpec = json;
  } else {
    return fail("not-openbot", NOT_A_BOT);
  }
  const decoded = decodeForeignBotSpec(rawSpec);
  if (Result.isFailure(decoded)) {
    return fail(decoded.failure.reason === "newer-version" ? "newer-version" : "invalid", decoded.failure.message, decoded.failure.issues);
  }
  let integrity: string;
  try {
    integrity = specIntegrity(rawSpec);
  } catch {
    return fail("invalid", "The spec holds values JSON can't carry.");
  }
  if (declared !== undefined && declared !== integrity) {
    return fail("tampered", "The file was changed after it was exported: its integrity digest doesn't match its contents.", [{ path: ["integrity"], message: "does not match the spec" }]);
  }
  const spec = decoded.success;
  const knowledge = carriedKnowledge(spec, carried);
  if (Result.isFailure(knowledge)) return Result.fail(knowledge.failure);
  const others = Object.keys(spec.files).filter((path) => !path.startsWith("knowledge/") && !path.startsWith("skills/")).length;
  const leftOut = [count(spec.skills.length, "skill"), count(others, "other file")].filter((part) => part !== "");
  if (leftOut.length > 0) {
    const one = spec.skills.length + others === 1;
    notices.push(`${leftOut.join(" and ")} ${one ? "isn't" : "aren't"} installed: OpenBots doesn't install bundled skills or pictures. The Bot is created without ${one ? "it" : "them"}.`);
  }
  if (carried === null && spec.knowledge.length > 0) {
    notices.push(`${spec.knowledge.length === 1 ? "1 knowledge file is" : `${spec.knowledge.length} knowledge files are`} listed but not in this file (a bare bot.json carries none); the Bot is created without them.`);
  }
  const webhooks = planRoutines(spec.starterRoutines).skipped;
  if (webhooks.length > 0) {
    notices.push(`${webhooks.length === 1 ? "1 webhook routine is" : `${webhooks.length} webhook routines are`} left out: OpenBots can't create webhook routines yet.`);
  }
  return Result.succeed({
    spec,
    rawSpec,
    integrity,
    format,
    pinned: declared !== undefined,
    lint: lintSpec(spec, { knowledge: Object.fromEntries(knowledge.success.map((file) => [file.path, file.text])) }),
    hidden: [
      ...hiddenInJson(installedJson(spec, "", [])),
      ...knowledge.success.flatMap((file) => hiddenInJson(file.text).map((field) => ({ ...field, path: file.path }))),
    ],
    knowledge: knowledge.success,
    signature: checkSignatures(signatures, rawSpec),
    notices,
  });
}

/**
 * The knowledge files a share file carries, each checked against `spec.files` (digest and size),
 * or the reason the file can't be imported. Every carried file must be listed, every listed
 * knowledge file carried; skill and asset contents are ignored (never installed). `carried` null:
 * a bare bot.json, which carries none (its knowledge is left out, with a notice).
 */
function carriedKnowledge(spec: BotSpec, carried: Readonly<Record<string, unknown>> | null): Result.Result<ReadonlyArray<KnowledgeFile>, ImportFailure> {
  if (carried === null) return Result.succeed([]);
  const issues: Array<SpecIssue> = [];
  const files: Array<KnowledgeFile> = [];
  for (const path of Object.keys(carried)) {
    if (!Object.hasOwn(spec.files, path)) issues.push({ path: ["files", path.slice(0, 200)], message: "is carried but not listed in the spec's files" });
  }
  for (const path of spec.knowledge) {
    const value = carried[path];
    const entry = spec.files[path]!;
    if (value === undefined) {
      issues.push({ path: ["files", path], message: "is listed as knowledge but not carried in the file" });
      continue;
    }
    if (!Predicate.isObject(value) || Array.isArray(value) || Object.keys(value).some((key) => key !== "encoding" && key !== "content") || value["encoding"] !== "utf8" || typeof value["content"] !== "string") {
      issues.push({ path: ["files", path], message: 'must be { "encoding": "utf8", "content": "…" }' });
      continue;
    }
    const text = value["content"];
    if (integrityOf(text) !== entry.integrity || utf8(text).length !== entry.size) {
      return fail("tampered", `${path} was changed after it was exported: its contents don't match the digest the spec records.`, [{ path: ["files", path], message: "does not match spec.files" }]);
    }
    const installed = stripHiddenChars(text);
    files.push({ path, text, installed, integrity: integrityOf(installed), size: utf8(installed).length });
  }
  if (issues.length > 0) return fail("invalid", `The file's knowledge files don't match its spec: ${issues[0]!.path.join(".")} ${issues[0]!.message}.`, issues);
  return Result.succeed(files);
}

/**
 * The spec's JSON before cleaning: renamed if asked, skills and assets left out, the knowledge
 * files it installs listed with the digests of what is written.
 */
function installedJson(spec: BotSpec, name: string, knowledge: ReadonlyArray<KnowledgeFile>): unknown {
  // A name typed into "Install as" counts only for what's visible in it.
  const trimmed = stripHiddenChars(name).trim();
  return JSON.parse(
    JSON.stringify(
      encodeBotSpec({
        ...spec,
        ...(trimmed === "" ? {} : { name: trimmed }),
        skills: [],
        knowledge: knowledge.map((file) => file.path),
        files: Object.fromEntries(knowledge.map((file) => [file.path, { integrity: file.integrity, size: file.size }])),
      }),
    ),
  );
}

/** The spec as installed (JSON): `installedJson` without hidden characters. */
const installedSpec = (spec: BotSpec, name: string, knowledge: ReadonlyArray<KnowledgeFile>): unknown => stripHiddenJson(installedJson(spec, name, knowledge));

/**
 * The install plan for an import, created as a copy with a fresh local slug (the author's spec
 * id, version and provenance are kept, so an update can later match "the same Bot"). The owner
 * may rename it and pick its model and placement; everything else comes from the file. Routines
 * are created paused; connectors are requested, nothing is granted. `planDigest` covers what
 * will be created, so the consent given on the preview binds to exactly this plan.
 */
export function planImport(input: {
  readonly parsed: ParsedImport;
  /** The role (spec.label) comes from the file; the tag is this install's own. */
  readonly overrides: Pick<BotDraft, "name" | "model" | "section" | "pinned" | "tag">;
  readonly context: PlanContext;
  /** Who signed it, as the preview showed (signature.ts installSigner); omitted or null: unsigned. */
  readonly signer?: { readonly identity: string; readonly fingerprint: string } | null;
}): NewBotPlan {
  const signer = input.signer ?? null;
  const signature = input.parsed.signature;
  if (signer !== null && (signature.status !== "verified" || signature.fingerprint !== signer.fingerprint)) {
    throw new PlanError({ issues: [{ path: ["signature"], message: "does not match the file" }], detail: "The signer shown isn't the one that signed this file." });
  }
  const encoded = installedSpec(input.parsed.spec, input.overrides.name, input.parsed.knowledge);
  const shownName = (encoded as { readonly name?: unknown }).name;
  if (typeof shownName !== "string" || shownName.trim() === "") {
    throw new PlanError({ issues: [{ path: ["name"], message: "Give it a name." }], detail: "Give it a name: the one in the file is only invisible characters." });
  }
  const installed = decodeForeignBotSpec(encoded);
  if (Result.isFailure(installed)) throw new PlanError({ issues: installed.failure.issues });
  const spec = installed.success;
  const slug = freeSlug(spec.name, input.context.taken);
  const planned = planFolder(spec, slug, input.context, {
    placement: placementOf(input.overrides),
    model: input.overrides.model,
    installSource: { kind: "file" },
    trust: { origin: "imported" },
  });
  // Knowledge files go into the folder as reviewed, hidden characters removed; their digests
  // become part of the install receipt (BotState install.baseFiles).
  const knowledgeFiles = Object.fromEntries(input.parsed.knowledge.map((file) => [file.path, file.installed]));
  const folder: NewBotPlan = {
    ...planned,
    files: { ...planned.files, ...knowledgeFiles },
    bundleFiles: Object.fromEntries(input.parsed.knowledge.map((file) => [file.path, file.integrity])),
    ...(signer === null ? {} : { signer }),
  };
  const integrity = specIntegrity(encoded);
  const planDigest = integrityOf(
    canonicalJson({
      plan: "open-bots/install-plan@1",
      source: { kind: "file", integrity: input.parsed.integrity, signer },
      installed: integrity,
      slug,
      routines: folder.routines.map((routine) => ({ key: routine.key, schedule: routine.schedule, enabled: false })),
      connectors: spec.requiredConnectors.map((connector) => ({ app: connector.app, classes: connector.classes, granted: [] })),
      files: Object.keys(folder.files).toSorted(),
      knowledge: input.parsed.knowledge.map((file) => ({ path: file.path, integrity: file.integrity })),
    }),
  );
  return { ...folder, consent: { integrity, planDigest } };
}
