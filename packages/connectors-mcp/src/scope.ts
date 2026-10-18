/** Per-Bot scope parsing. Default-deny: an empty allowlist exposes no app tools at all. */
import { CLASS_RANK, DEFAULT_APP_CLASSES, isToolClass, TOOL_CLASSES, type AllowedApp, type ConnectorMode, type ToolClass } from "./types.ts";

const BOT_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
/** Executor's AppSlug pattern (DNS label). */
const APP_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ACCOUNT_ID = /^[A-Za-z0-9_-]{1,128}$/;

export const parseBotId = (value: string | undefined): string => {
  if (value === undefined || value.length === 0) throw new Error("A Bot id is required (--bot or CONNECTORS_BOT_ID)");
  if (!BOT_ID.test(value)) throw new Error("Bot id must be 1-64 chars of [a-z0-9_-], starting with a letter or digit");
  return value;
};

const sortClasses = (classes: Iterable<ToolClass>): ToolClass[] =>
  [...new Set(classes)].sort((a, b) => CLASS_RANK[a] - CLASS_RANK[b]);

const parseClasses = (text: string, entry: string): ToolClass[] => {
  const parts = text.split("+").map((part) => part.trim());
  if (parts.some((part) => !isToolClass(part))) {
    throw new Error(`Invalid classes in "${entry}" (expected ${TOOL_CLASSES.join(", ")})`);
  }
  return parts as ToolClass[];
};

/**
 * Parse a Bot's app allowlist.
 *
 *   gmail                         read-only (the default ceiling)
 *   gmail:read+write+outbound     explicit ceiling ('+'-joined)
 *   gmail:read,write,outbound     the same: bare class names continue the previous entry
 *   gmail@acct_123:read           pinned to one linked account
 *   stripe:read+financial         `financial` must always be named explicitly
 *
 * Wildcards are not accepted, and an app slug may not be a class name (that would be ambiguous).
 */
export const parseAllowlist = (value: string | undefined): AllowedApp[] => {
  if (value === undefined || value.trim().length === 0) return [];
  const entries: { slug: string; account?: string; classes: ToolClass[]; explicit: boolean }[] = [];
  for (const raw of value.split(",")) {
    const token = raw.trim();
    if (token.length === 0) continue;
    if (token.includes("*")) throw new Error("Wildcards are not allowed in the app allowlist");
    if (isToolClass(token)) {
      const current = entries.at(-1);
      if (current === undefined || !current.explicit) {
        throw new Error(`Class "${token}" must follow an app entry with an explicit class list (e.g. gmail:read,${token})`);
      }
      current.classes.push(token);
      continue;
    }
    const [target, classText, extraColon] = token.split(":");
    if (extraColon !== undefined || target === undefined) throw new Error(`Invalid app allowlist entry "${token}"`);
    const [slug, account, extraAt] = target.split("@");
    if (extraAt !== undefined || slug === undefined || !APP_SLUG.test(slug)) {
      throw new Error(`Invalid app allowlist entry "${token}" (expected <slug>[@<accountId>][:<classes>])`);
    }
    if (isToolClass(slug)) throw new Error(`App slug "${slug}" is ambiguous with a class name`);
    if (account !== undefined && !ACCOUNT_ID.test(account)) throw new Error(`Invalid account id in "${token}"`);
    const explicit = classText !== undefined;
    const classes = explicit ? parseClasses(classText, token) : [...DEFAULT_APP_CLASSES];
    entries.push({ slug, ...(account === undefined ? {} : { account }), classes, explicit });
  }
  const seen = new Map<string, AllowedApp>();
  for (const entry of entries) {
    if (seen.has(entry.slug)) throw new Error(`App "${entry.slug}" is listed twice`);
    seen.set(entry.slug, {
      slug: entry.slug,
      ...(entry.account === undefined ? {} : { account: entry.account }),
      classes: sortClasses(entry.classes),
    });
  }
  return [...seen.values()];
};

export const parseMode = (value: string | undefined): ConnectorMode => {
  if (value === undefined || value === "" || value === "interactive") return "interactive";
  if (value === "unattended") return "unattended";
  throw new Error('Mode must be "interactive" or "unattended"');
};

/** Canonical form, round-trippable through parseAllowlist: `gmail@acct:read+write,notes:read`. */
export const formatAllowlist = (apps: readonly AllowedApp[]): string =>
  apps
    .map((app) => `${app.slug}${app.account === undefined ? "" : `@${app.account}`}:${app.classes.join("+")}`)
    .join(",");
