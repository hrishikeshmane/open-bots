/**
 * The portable `.openbots.json` share file (research 15 §2.4 flat form). Files exported before
 * the OpenBots name end in `.openbot.json` and import the same way: the contents decide.
 *
 *   { "openbot": 1, "spec": { …BotSpec… }, "integrity": "sha256-…", "exportedAt": "…" }
 *
 * `integrity` is the sha256 of the JCS-canonical spec, so one digest pins everything; the
 * persona and starter routines are inline in the spec. What an export can carry is decided by
 * construction: it is built from the BotSpec alone, never from the Bot folder or BotState, so
 * memory (USER.md, MEMORY.md, memory/), BotState (placement, grants, audiences, refs), connector
 * keys, secrets and transcripts are not representable. A secret scan blocks anyway, and a
 * personal-data scan warns.
 *
 * Import runs one pipeline for files, pastes and drops: size cap → JSON → envelope (strict:
 * unknown keys are errors) → `decodeForeignBotSpec` (strict) → integrity check → lint →
 * install plan with a planDigest the consent binds to → routines paused, nothing granted.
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
  type BotSpec,
  type RoutineSpec,
  type SecretFinding,
  type SpecIssue,
} from "../domain/index.ts";
import { hiddenInJson, stripHiddenChars, stripHiddenJson, type HiddenInField } from "./hidden.ts";
import { lintSpec, type LintFinding } from "./lint.ts";
import { freeSlug, placementOf, PlanError, planFolder, type BotDraft, type NewBotPlan, type PlanContext } from "./plan.ts";
import { planRoutines } from "./routines.ts";

export const OPENBOT_FORMAT = 1 as const;
/** The flat form's size limit (research 15 §2.4). */
export const MAX_OPENBOT_BYTES = 2 * 1024 * 1024;
/** What new exports end in. */
export const SHARE_EXTENSION = ".openbots.json";
/** What exports ended in before the OpenBots name; import still takes them. */
export const LEGACY_SHARE_EXTENSION = ".openbot.json";
/** Every share-file ending import takes, newest first. */
export const SHARE_EXTENSIONS = [SHARE_EXTENSION, LEGACY_SHARE_EXTENSION] as const;
/** The import file picker's `accept`: both share endings, and any JSON (a bot.json, a renamed file). */
export const IMPORT_ACCEPT = [...SHARE_EXTENSIONS, ".json", "application/json"].join(",");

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

export interface OpenBotFile {
  readonly openbot: typeof OPENBOT_FORMAT;
  /** The encoded BotSpec. */
  readonly spec: unknown;
  /** sha256 of the JCS-canonical spec. */
  readonly integrity: string;
  readonly exportedAt: string;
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
    }
  | { readonly ok: false; readonly secrets: ReadonlyArray<SecretFinding> };

/** `<id>-<version>.openbots.json` */
export const exportFileName = (spec: { readonly id: string; readonly version: string }) => `${spec.id}-${spec.version}${SHARE_EXTENSION}`;

/**
 * Builds the export of a Bot from its spec. `routines` replaces the starter routines (the Bot's
 * live routines as the owner edited them; omit to keep the spec's). Routines travel as
 * templates: the importer always creates them paused.
 */
export function buildExport(input: {
  readonly spec: BotSpec;
  readonly routines?: ReadonlyArray<RoutineSpec>;
  readonly now: string;
  readonly createdWith: string;
}): ExportResult {
  const encoded = encodeBotSpec({
    ...input.spec,
    starterRoutines: input.routines ?? input.spec.starterRoutines,
    provenance: { ...input.spec.provenance, createdWith: input.createdWith },
  });
  const spec: unknown = JSON.parse(JSON.stringify(encoded));
  // The export must be something this install's strict importer accepts.
  const check = decodeForeignBotSpec(spec);
  if (Result.isFailure(check)) throw new PlanError(check.failure.issues);
  const secrets = findSecrets(spec);
  if (secrets.length > 0) return { ok: false, secrets };
  const file: OpenBotFile = { openbot: OPENBOT_FORMAT, spec, integrity: specIntegrity(spec), exportedAt: input.now };
  return {
    ok: true,
    file,
    text: `${JSON.stringify(file, null, 2)}\n`,
    fileName: exportFileName(check.success),
    warnings: findPersonalData(spec),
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
  /** Hidden characters the install removes, per field of the installed spec. */
  readonly hidden: ReadonlyArray<HiddenInField>;
  /** Things this version does not install, said plainly. */
  readonly notices: ReadonlyArray<string>;
}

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
    if (Predicate.isObject(files) && Object.keys(files).length > 0) {
      notices.push(`${Object.keys(files).length} bundled file(s) (skills, knowledge) are not installed in this version.`);
    }
    if (json["signatures"] !== undefined) notices.push("Signatures are not verified in this version; treat the file as unsigned.");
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
  if (spec.skills.length > 0 || spec.knowledge.length > 0 || Object.keys(spec.files).length > 0) {
    notices.push("Skills and knowledge files are listed below but not installed in this version; the Bot is created without them.");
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
    lint: lintSpec(spec),
    hidden: hiddenInJson(installedJson(spec, "")),
    notices,
  });
}

/** The spec's JSON before cleaning: renamed if asked, bundle files this version can't install left out. */
function installedJson(spec: BotSpec, name: string): unknown {
  // A name typed into "Install as" counts only for what's visible in it.
  const trimmed = stripHiddenChars(name).trim();
  return JSON.parse(JSON.stringify(encodeBotSpec({ ...spec, ...(trimmed === "" ? {} : { name: trimmed }), skills: [], knowledge: [], files: {} })));
}

/** The spec as installed (JSON): `installedJson` without hidden characters. */
const installedSpec = (spec: BotSpec, name: string): unknown => stripHiddenJson(installedJson(spec, name));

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
}): NewBotPlan {
  const encoded = installedSpec(input.parsed.spec, input.overrides.name);
  const shownName = (encoded as { readonly name?: unknown }).name;
  if (typeof shownName !== "string" || shownName.trim() === "") {
    throw new PlanError([{ path: ["name"], message: "Give it a name." }], "Give it a name: the one in the file is only invisible characters.");
  }
  const installed = decodeForeignBotSpec(encoded);
  if (Result.isFailure(installed)) throw new PlanError(installed.failure.issues);
  const spec = installed.success;
  const slug = freeSlug(spec.name, input.context.taken);
  const folder = planFolder(spec, slug, input.context, {
    placement: placementOf(input.overrides),
    model: input.overrides.model,
    installSource: { kind: "file" },
    trust: { origin: "imported" },
  });
  const integrity = specIntegrity(encoded);
  const planDigest = integrityOf(
    canonicalJson({
      plan: "open-bots/install-plan@1",
      source: { kind: "file", integrity: input.parsed.integrity },
      installed: integrity,
      slug,
      routines: folder.routines.map((routine) => ({ key: routine.key, schedule: routine.schedule, enabled: false })),
      connectors: spec.requiredConnectors.map((connector) => ({ app: connector.app, classes: connector.classes, granted: [] })),
      files: Object.keys(folder.files).toSorted(),
    }),
  );
  return { ...folder, consent: { integrity, planDigest } };
}
