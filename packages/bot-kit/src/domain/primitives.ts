/**
 * Scalar schemas shared by BotSpec, BotState and Room. Every string that can arrive in a
 * foreign bundle has a length cap, so a hostile bundle can't make the preview or the generated
 * files arbitrarily large. Each check names what it expects in words, because F2's install
 * preview shows these messages to people.
 */
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SchemaAST from "effect/SchemaAST";

const pattern = (regExp: RegExp, expected: string) => Schema.isPattern(regExp, { expected });

/** Local folder slug (bots/<slug>, rooms/<slug>); `uniqueSlug()` may suffix it on collision. */
const Slug = Schema.String.check(
  pattern(/^[a-z0-9][a-z0-9-]{0,47}$/, "a slug: up to 48 lowercase letters, digits and '-'"),
);
export const BotSlug = Slug.pipe(Schema.brand("BotSlug"));
export type BotSlug = typeof BotSlug.Type;
export const RoomSlug = Slug.pipe(Schema.brand("RoomSlug"));
export type RoomSlug = typeof RoomSlug.Type;

/**
 * Portable kebab-case id: the strictest common rule across AgentSkills, Agent Plugins and
 * OpenAI plugin submission. Used for spec ids, routine ids and skill names.
 */
export const Id = Schema.String.check(
  pattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "a kebab-case id like \"inbox-triage\" (lowercase letters, digits, single '-')"),
  Schema.isMaxLength(48),
);
/** The author's stable Bot id. Survives versions and local renames (BotState.slug is local). */
export const SpecId = Id.pipe(Schema.brand("SpecId"));
export type SpecId = typeof SpecId.Type;

/** Semantic version (2.0.0 grammar: no leading zeros, optional pre-release and build). */
export const SemVer = Schema.String.check(
  pattern(
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/,
    'a semantic version like "1.2.0"',
  ),
  Schema.isMaxLength(64),
);

/**
 * Subresource-Integrity sha256 digest, same spelling as OpenAI's plugin.lock.json `integrity`.
 * Canonical base64 only: 32 bytes leave the last of the 43 characters 2 unused bits, which must
 * be zero, so one digest has exactly one spelling (no two strings name the same bytes).
 */
export const INTEGRITY = /^sha256-[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/;
export const Integrity = Schema.String.check(
  pattern(INTEGRITY, 'a sha256 digest like "sha256-<44 base64 characters>" (canonical base64)'),
);

const ISO_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(?:Z|[+-](\d{2}):(\d{2}))$/;

/** True for a real calendar date-time in ISO-8601 form (UTC "Z" or a ±HH:MM offset). */
export function isIsoDateTime(value: string): boolean {
  const match = ISO_DATE_TIME.exec(value);
  if (match === null) return false;
  const part = (index: number) => Number(match[index] ?? "0");
  const year = part(1);
  const month = part(2);
  const day = part(3);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return (
    daysInMonth !== undefined &&
    day >= 1 &&
    day <= daysInMonth &&
    part(4) <= 23 && // hour
    part(5) <= 59 && // minute
    part(6) <= 59 && // second
    part(7) <= 23 && // offset hours
    part(8) <= 59 //    offset minutes
  );
}

/** UTC or offset ISO-8601 date-time, e.g. 2026-10-14T07:30:00Z. */
export const IsoDateTime = Schema.String.check(
  Schema.makeFilter(isIsoDateTime, { expected: 'an ISO-8601 date-time like "2026-10-14T07:30:00Z"' }),
);

export const HexColor = Schema.String.check(pattern(/^#[0-9a-fA-F]{6}$/, 'a hex color like "#7c6cf2"'));

/**
 * C0/C1 controls (incl. NEL), line and paragraph separators, bidi embeddings, overrides and
 * isolates, and the Unicode tag block (U+E0000-U+E007F: invisible "ASCII smuggling" letters).
 */
const UNSAFE_TEXT = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}\u{E0000}-\u{E007F}]/u;
/** Characters that render as nothing: spaces, format characters (zero-width), marks, fillers. */
const INVISIBLE = /[\p{White_Space}\p{Cf}\p{M}\u115f\u1160\u3164\uffa0\u2800]/gu;

/** True when the text shows at least one visible character. */
export const hasVisibleText = (value: string): boolean => value.replace(INVISIBLE, "").length > 0;
/** True when the text has no control, line-separator or bidi characters. */
export const isSafeLine = (value: string): boolean => !UNSAFE_TEXT.test(value);

const isNonBlank = Schema.makeFilter(hasVisibleText, {
  expected: "visible text (not only spaces or invisible characters)",
});
const isSingleLine = Schema.makeFilter(isSafeLine, {
  expected: "a single line without control, line-separator or bidi characters",
});

/** Markdown or free text up to `max` characters (may be empty). */
export const Text = (max: number) => Schema.String.check(Schema.isMaxLength(max));
/** Markdown or free text up to `max` characters, with something visible in it. */
export const NonBlankText = (max: number) => Schema.String.check(Schema.isMaxLength(max), isNonBlank);

/**
 * One visible line up to `max` characters. Used for names and for the values written into
 * generated `- Key: value` lines (IDENTITY.md), where a newline, a Unicode line separator or a
 * bidi override would let a bundle add or disguise lines of its own.
 */
export const Line = (max: number) => Schema.String.check(Schema.isMaxLength(max), isNonBlank, isSingleLine);

const HOSTNAME = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;
const ENCODED_CONTROL = /%(?:[01][0-9a-f]|7f)/i;
/** Names that only resolve inside a machine or network. */
const PRIVATE_SUFFIXES = ["localhost", "local", "internal", "lan", "home.arpa"];

export interface UrlRules {
  readonly schemes: ReadonlyArray<"http" | "https">;
  /** Require a public DNS name: no IP literals, single-label or private names (git sources). */
  readonly publicHost?: boolean;
  /** Allow ?query and #fragment (links do; git sources don't). */
  readonly queryAndFragment?: boolean;
}

/**
 * Why `url` is unsafe, or undefined. The authority must be a plain host[:port] that the WHATWG
 * parser reads back unchanged, so no userinfo, backslash, percent-encoding, numeric or
 * Unicode host form can make the link or git command go somewhere other than what is shown.
 */
export function urlProblem(url: string, rules: UrlRules): string | undefined {
  if (url.length > 2_048) return "a URL is at most 2048 characters";
  if (UNSAFE_TEXT.test(url) || /[\s\\]/.test(url) || ENCODED_CONTROL.test(url)) {
    return "a URL may not contain spaces, backslashes, control or bidi characters";
  }
  const match = /^([a-z]+):\/\/([^/?#]*)([^]*)$/.exec(url);
  const scheme = match?.[1];
  if (match === null || scheme === undefined || !(rules.schemes as ReadonlyArray<string>).includes(scheme)) {
    return `expected ${rules.schemes.map((name) => `${name}://`).join(" or ")} URL`;
  }
  const authority = match[2] ?? "";
  const rest = match[3] ?? "";
  if (authority.includes("@")) return "a URL may not carry a user name or password";
  const host = authority.replace(/:\d{1,5}$/, "");
  if (!HOSTNAME.test(host)) return "a URL needs a plain host name";
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "not a valid URL";
  }
  if (parsed.host !== authority.toLowerCase()) {
    return "the URL's host must be written plainly (no default port, encodings or numeric forms)";
  }
  if (rules.queryAndFragment !== true && /[?#]/.test(rest)) return "this URL may not have a ?query or #fragment";
  if (rules.publicHost === true) {
    const name = parsed.hostname;
    const labels = name.split(".");
    const tld = labels.at(-1) ?? "";
    if (labels.length < 2) return "a git URL needs a public DNS host name, not localhost or a single-label name";
    if (!/^[a-z][a-z0-9-]*$/.test(tld)) return "a git URL needs a public DNS host name, not an IP address";
    if (PRIVATE_SUFFIXES.some((suffix) => name === suffix || name.endsWith(`.${suffix}`))) {
      return "a git URL must point at a public host (not localhost or a local network name)";
    }
  }
  return undefined;
}

const url = (rules: UrlRules, expected: string) =>
  Schema.String.check(Schema.makeFilter((value: string) => urlProblem(value, rules) ?? true, { expected }));

/** A link shown in the UI (homepage, author): http(s) only, so never javascript:, data: or file:. */
export const WebUrl = url({ schemes: ["http", "https"], queryAndFragment: true }, "an http(s) link");

/** Why `path` isn't a plain relative path, or undefined. */
export function relativePathProblem(path: string): string | undefined {
  if (path.length === 0 || path.length > 200) return "a relative path is 1-200 characters";
  if (!/^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/.test(path)) {
    return "a relative path uses letters, digits, '.', '_', '-' and single '/' separators";
  }
  const segments = path.split("/");
  if (segments.some((segment) => segment.startsWith("."))) return "a relative path has no '.', '..' or hidden names";
  if (segments.some((segment) => segment.startsWith("-"))) return "a relative path has no names starting with '-'";
  if (segments.some((segment) => segment.endsWith("."))) return "a relative path has no names ending in '.'";
  return undefined;
}

/** A relative path (inside a git repo, a room's shared/ folder…). */
export const RelativePath = Schema.String.check(
  Schema.makeFilter((path: string) => relativePathProblem(path) ?? true, {
    expected: "a relative path without '..', hidden names or names ending in '.'",
  }),
);

/** Mentions the router, bridges or people already use for everyone or for the owner. */
export const RESERVED_MENTIONS = ["all", "here", "everyone", "channel", "owner", "system"] as const;

/** How a Bot is @mentioned in rooms, e.g. "Researcher". */
export const MentionName = Schema.String.check(
  pattern(/^[A-Za-z][A-Za-z0-9_-]{1,23}$/, "a mention name: a letter, then 1-23 letters, digits, '_' or '-'"),
  Schema.makeFilter((name: string) => !(RESERVED_MENTIONS as ReadonlyArray<string>).includes(name.toLowerCase()), {
    expected: `a mention name other than ${RESERVED_MENTIONS.map((name) => `@${name}`).join(", ")}`,
  }),
);

/** Reverse-DNS namespace for `extensions`, e.g. "ai.openclaw", "com.anthropic.claude". */
export const REVERSE_DNS = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;

/**
 * Why `value` isn't small, plain JSON, or undefined. Walks iteratively and stops at the first
 * limit, so hostile nesting can't overflow the stack here or later in JSON.stringify,
 * findSecrets or the preview. Size counts the characters JSON.stringify would produce.
 */
export function jsonValueProblem(value: unknown, limits: { readonly maxDepth: number; readonly maxChars: number }): string | undefined {
  const tooBig = `is larger than ${limits.maxChars} characters of JSON`;
  const seen = new Set<object>();
  const stack: Array<{ readonly value: unknown; readonly depth: number }> = [{ value, depth: 0 }];
  let size = 0;
  while (stack.length > 0) {
    const { value: current, depth } = stack.pop()!;
    if (current === null) size += 4;
    else if (typeof current === "boolean") size += current ? 4 : 5;
    else if (typeof current === "number") {
      if (!Number.isFinite(current)) return "has a number JSON can't represent";
      size += String(current).length;
    } else if (typeof current === "string") {
      if (size + current.length + 2 > limits.maxChars) return tooBig;
      size += JSON.stringify(current).length;
    } else if (typeof current === "object") {
      if (depth >= limits.maxDepth) return `nests deeper than ${limits.maxDepth} levels`;
      if (seen.has(current)) return "refers to itself";
      seen.add(current);
      const entries: ReadonlyArray<readonly [string | undefined, unknown]> = Array.isArray(current)
        ? current.map((item: unknown) => [undefined, item] as const)
        : Object.entries(current);
      size += 2 + Math.max(0, entries.length - 1);
      if (size > limits.maxChars) return tooBig;
      for (const [key, item] of entries) {
        if (key === "__proto__") return 'uses the key "__proto__"';
        if (key !== undefined) size += JSON.stringify(key).length + 1;
        stack.push({ value: item, depth: depth + 1 });
      }
    } else {
      return "is not plain JSON";
    }
    if (size > limits.maxChars) return tooBig;
  }
  return undefined;
}

/** An array of at most `max` items that decodes to [] when the key is missing. */
export const defaultArray = <S extends Schema.Top>(
  item: S,
  max: number,
  ...checks: ReadonlyArray<SchemaAST.Check<ReadonlyArray<S["Type"]>>>
) =>
  Schema.Array(item)
    .check(Schema.isMaxLength(max), ...checks)
    .pipe(Schema.withDecodingDefault(Effect.succeed([])));

/** Reports the index of every item whose key repeats an earlier one. */
export const uniqueBy = <T>(key: (item: T) => string, what: string) =>
  Schema.makeFilter<ReadonlyArray<T>>(
    (items) => {
      const seen = new Set<string>();
      const issues: Array<Schema.FilterIssue> = [];
      items.forEach((item, index) => {
        const value = key(item);
        if (seen.has(value)) issues.push({ path: [index], issue: `duplicate ${what} "${value}"` });
        seen.add(value);
      });
      return issues;
    },
    { expected: `unique ${what}s` },
  );

/**
 * Side-effect classes of connector tools, least to most consequential. Same names and order as
 * `TOOL_CLASSES` in packages/connectors-mcp/src/types.ts (not importable from bot-kit; a test
 * pins the list).
 */
export const TOOL_CLASSES = ["read", "write", "outbound", "destructive", "financial"] as const;
export const ToolClass = Schema.Literals(TOOL_CLASSES);
export type ToolClass = typeof ToolClass.Type;

/**
 * Who may read a piece of memory (research 15 §4.5).
 * - private: the Bot's home thread and its routines only (USER.md, MEMORY.md, memory/**).
 * - owner-shared: the owner's facts that all of their Bots read 1:1; not in rooms by default.
 * - room: one room's members (qualified by the room slug where it is used).
 * - public: portable and shareable (persona, knowledge/).
 */
export const Audience = Schema.Literals(["private", "owner-shared", "room", "public"]);
export type Audience = typeof Audience.Type;

/**
 * A Bot's character. There are two families, both drawn in packages/bot-ui/src/avatar/characters.ts:
 * `pixel`, twenty chunky creatures and objects on a 12×12 grid, and `flat`, the nine flat shapes of
 * the first design. `AVATAR_FAMILY` is the one switch: it picks the family the product offers and
 * draws. A stored spec may name a character of either family; the other family's names stay valid
 * forever and draw as their counterpart (`AVATAR_COUNTERPARTS`), so no spec on disk needs rewriting.
 */
export const AVATAR_FAMILIES = {
  pixel: ["bubble", "antenna", "kit", "cub", "sprout", "onigiri", "wisp", "saucer", "acorn", "mushroom", "tofu", "bunny", "fish", "octo", "crab", "bat", "cactus", "cloud", "mug", "rocket"],
  flat: ["squircle", "circle", "arch", "pill", "flower", "drop", "hexagon", "triangle", "blob"],
} as const;
export type AvatarFamily = keyof typeof AVATAR_FAMILIES;
export type PixelShapeId = (typeof AVATAR_FAMILIES)["pixel"][number];
export type FlatShapeId = (typeof AVATAR_FAMILIES)["flat"][number];
export type AvatarShapeId = PixelShapeId | FlatShapeId;

/** The family OpenBots ships. Change this one word to switch every avatar, the picker included. */
export const AVATAR_FAMILY: AvatarFamily = "pixel";

/** The characters the product offers: the shipped family's, in the picker's order. */
export const AVATAR_SHAPES: ReadonlyArray<AvatarShapeId> = AVATAR_FAMILIES[AVATAR_FAMILY];

/** Each character's counterpart in the other family. */
export const AVATAR_COUNTERPARTS: Readonly<Record<AvatarShapeId, AvatarShapeId>> = {
  squircle: "bubble",
  circle: "cub",
  arch: "wisp",
  pill: "antenna",
  flower: "sprout",
  drop: "acorn",
  hexagon: "tofu",
  triangle: "onigiri",
  blob: "mushroom",
  bubble: "squircle",
  cub: "circle",
  wisp: "arch",
  antenna: "pill",
  sprout: "flower",
  acorn: "drop",
  tofu: "hexagon",
  onigiri: "triangle",
  mushroom: "blob",
  kit: "squircle",
  bunny: "arch",
  saucer: "pill",
  fish: "circle",
  octo: "flower",
  crab: "hexagon",
  bat: "triangle",
  cactus: "drop",
  cloud: "blob",
  mug: "squircle",
  rocket: "pill",
};
export const AvatarShape = Schema.Literals([...AVATAR_FAMILIES.pixel, ...AVATAR_FAMILIES.flat]);
export type AvatarShape = typeof AvatarShape.Type;
export const BotAvatar = Schema.Struct({
  shape: AvatarShape,
  /** The Bot's color, the only accent the UI uses for it (CSS --bot). */
  color: HexColor,
  /**
   * Optional emoji or 1-2 letters drawn on the avatar; doubles as the IDENTITY.md emoji, so it
   * follows the Line rules. 16 UTF-16 units fit ZWJ emoji such as 👩\u200d💻.
   */
  glyph: Schema.optional(Line(16)),
});
export type BotAvatar = typeof BotAvatar.Type;
