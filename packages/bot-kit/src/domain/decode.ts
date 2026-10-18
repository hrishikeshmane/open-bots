/**
 * Strict decoding for BotSpecs that came from outside this install (file, URL, gist, git,
 * importers). Unlike `decodeBotSpec`, unknown keys are an error, not silently stripped, so the
 * install preview, the signed bytes and a re-export can never disagree about what the spec
 * says. `extensions` is the one place unknown keys are allowed (its values are opaque).
 * Every issue is reported, each with its path.
 */
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";

import { BOT_SPEC_VERSION, BotSpec } from "./botSpec.ts";

/** One problem in a foreign spec. `path` is keys and array indices from the root. */
export const SpecIssue = Schema.Struct({
  path: Schema.Array(Schema.Union([Schema.String, Schema.Number])),
  message: Schema.String,
});
export type SpecIssue = typeof SpecIssue.Type;

export class ForeignBotSpecError extends Schema.TaggedError<ForeignBotSpecError>()("ForeignBotSpecError", {
  /** invalid: fails validation. newer-version: written by a newer open-bots ("update to open it"). */
  reason: Schema.Literals(["invalid", "newer-version"]),
  issues: Schema.Array(SpecIssue),
}) {
  override get message(): string {
    const lines = this.issues.slice(0, 5).map((issue) => `${formatSpecPath(issue.path)}: ${issue.message}`);
    const more = this.issues.length > 5 ? ` (+${this.issues.length - 5} more)` : "";
    return `not a valid BotSpec: ${lines.join("; ")}${more}`;
  }
}

/** Controls, separators, bidi and other format characters a hostile key could use to fake a message. */
const UNPRINTABLE = /[\p{Cc}\p{Zl}\p{Zp}\p{Cf}]/gu;
const MAX_KEY_SHOWN = 80;

/** An attacker-chosen key as a safe, bounded, quoted string. */
function quoteKey(key: string): string {
  const codePoints = [...key];
  const shown = codePoints.length > MAX_KEY_SHOWN ? `${codePoints.slice(0, MAX_KEY_SHOWN).join("")}…` : key;
  const escaped = shown
    .replace(/[\\"]/g, (char) => `\\${char}`)
    .replace(UNPRINTABLE, (char) => `\\u${(char.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}`);
  return `["${escaped}"]`;
}

/**
 * `["starterRoutines", 0, "schedule"]` → `starterRoutines[0].schedule`; `[]` → `(root)`. Keys
 * come from the untrusted input, so anything unusual is quoted with controls, line separators
 * and bidi characters escaped, and long keys cut short: safe to show in the install preview.
 */
export function formatSpecPath(path: ReadonlyArray<string | number>): string {
  if (path.length === 0) return "(root)";
  return path
    .map((key, index) => {
      if (typeof key === "number") return `[${key}]`;
      if (/^[A-Za-z_$][A-Za-z0-9_$]{0,79}$/.test(key)) return index === 0 ? key : `.${key}`;
      return quoteKey(key);
    })
    .join("");
}

const toSpecIssues = SchemaIssue.makeFormatterStandardSchemaV1();
const decodeStrict = Schema.decodeUnknownResult(BotSpec, { errors: "all", onExcessProperty: "error" });

function newerSpecVersion(input: unknown): number | undefined {
  if (!Predicate.isObject(input)) return undefined;
  const version = input["specVersion"];
  return Predicate.isNumber(version) && Number.isInteger(version) && version > BOT_SPEC_VERSION ? version : undefined;
}

/**
 * Decodes an untrusted BotSpec. Never throws: input that can't even be read (a throwing getter
 * or proxy, which JSON never produces) is reported as invalid at the root.
 */
export function decodeForeignBotSpec(input: unknown): Result.Result<BotSpec, ForeignBotSpecError> {
  try {
    return decodeReadable(input);
  } catch {
    return Result.fail(
      new ForeignBotSpecError({ reason: "invalid", issues: [{ path: [], message: "the input can't be read as plain JSON" }] }),
    );
  }
}

function decodeReadable(input: unknown): Result.Result<BotSpec, ForeignBotSpecError> {
  const newer = newerSpecVersion(input);
  if (newer !== undefined) {
    return Result.fail(
      new ForeignBotSpecError({
        reason: "newer-version",
        issues: [
          {
            path: ["specVersion"],
            message: `made with a newer OpenBots (specVersion ${newer}); this install reads specVersion ${BOT_SPEC_VERSION}`,
          },
        ],
      }),
    );
  }
  return Result.mapError(
    decodeStrict(input),
    (error) =>
      new ForeignBotSpecError({
        reason: "invalid",
        issues: toSpecIssues(error.issue).issues.map((issue) => ({
          path: (issue.path ?? []).map((segment) => {
            const key = Predicate.isObject(segment) && "key" in segment ? segment.key : segment;
            return Predicate.isNumber(key) ? key : String(key);
          }),
          message: issue.message,
        })),
      }),
  );
}

const decodeLenient = Schema.decodeUnknownResult(BotSpec, { errors: "all" });

/**
 * A bot.json this install reads (lenient like `decodeBotSpec`: unknown keys are dropped), with
 * every problem and its path when it fails, so "bot.json is invalid" can name the field.
 */
export function decodeBotSpecIssues(input: unknown): Result.Result<BotSpec, ReadonlyArray<SpecIssue>> {
  try {
    return Result.mapError(decodeLenient(input), (error) =>
      toSpecIssues(error.issue).issues.map((issue) => ({
        path: (issue.path ?? []).map((segment) => {
          const key = Predicate.isObject(segment) && "key" in segment ? segment.key : segment;
          return Predicate.isNumber(key) ? key : String(key);
        }),
        message: issue.message,
      })),
    );
  } catch {
    return Result.fail([{ path: [], message: "the input can't be read as plain JSON" }]);
  }
}
