/**
 * YAML frontmatter as Claude Code reads it: the opening `---` must be the file's first line, the
 * YAML runs to the next `---` line, and the rest is the body. No aliases (a hostile file can't
 * blow up), duplicate keys refused.
 */
import { parse as parseYaml } from "yaml";

export interface Frontmatter {
  /** null: no frontmatter, or YAML that doesn't parse into a mapping (`broken`). */
  readonly data: Readonly<Record<string, unknown>> | null;
  readonly body: string;
  /** It had a frontmatter block that didn't parse. */
  readonly broken: boolean;
}

const OPENING = /^---[ \t]*\r?\n/u;
const CLOSING = /^---[ \t]*$/mu;

export function splitFrontmatter(text: string): Frontmatter {
  const source = text.startsWith("﻿") ? text.slice(1) : text;
  const open = OPENING.exec(source);
  if (open === null) return { data: null, body: source, broken: false };
  const rest = source.slice(open[0].length);
  const close = CLOSING.exec(rest);
  if (close === null) return { data: null, body: source, broken: true };
  const yaml = rest.slice(0, close.index);
  const body = rest.slice(close.index + close[0].length).replace(/^\r?\n/u, "");
  try {
    const data: unknown = parseYaml(yaml, { maxAliasCount: 0, uniqueKeys: true });
    if (data === null || data === undefined) return { data: {}, body, broken: false };
    if (typeof data !== "object" || Array.isArray(data)) return { data: null, body, broken: true };
    return { data: data as Record<string, unknown>, body, broken: false };
  } catch {
    return { data: null, body, broken: true };
  }
}

/** A frontmatter value as one line of text, or undefined. */
export function stringField(data: Readonly<Record<string, unknown>> | null, key: string): string | undefined {
  const value = data?.[key];
  if (typeof value === "string") return value.trim() === "" ? undefined : value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return undefined;
}
