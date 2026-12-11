/**
 * SEAM(unit import): "bring in what you had in Claude Code and Codex" in OpenBot's first run.
 *
 * The import itself is the import unit's (`features/bring-in`): its `BringInOffer` card shows
 * under the first run's card of starter jobs (FirstRun.tsx), reads nothing before a tap, and hands
 * back the "here's what came over" message once. This file is what the first run keeps of it, per
 * Bot and per browser: that the offer was answered ("Not now"), and the summary, which shows as
 * one more Bot bubble (bot-kit `firstRunBubbles` `imported`) and survives a reload.
 *
 * A convenience only (the bring-in's own ledger is the launcher's): storage that can't be read or
 * written means the offer shows again, never an error.
 */
import type { FirstRunImported } from "@open-bots/bot-kit/bots";

export type FirstRunImportSummary = FirstRunImported;

const KEY = "openbots:first-run-bring-in:v1";

interface Kept {
  readonly dismissed?: boolean;
  readonly summary?: FirstRunImportSummary;
}

function readAll(): Record<string, Kept> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "{}");
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, Kept>) : {};
  } catch {
    return {};
  }
}

function keep(botSlug: string, patch: Kept): void {
  try {
    const all = readAll();
    window.localStorage.setItem(KEY, JSON.stringify({ ...all, [botSlug]: { ...all[botSlug], ...patch } }));
  } catch {
    // The offer shows again next time.
  }
}

const isSummary = (value: unknown): value is FirstRunImportSummary =>
  value !== null &&
  typeof value === "object" &&
  typeof (value as FirstRunImportSummary).title === "string" &&
  Array.isArray((value as FirstRunImportSummary).bullets) &&
  (value as FirstRunImportSummary).bullets.every((line) => typeof line === "string");

/** What this Bot's first run brought in before, or null (asked once per Bot when its home chat opens). */
export async function firstRunImportSummary(input: { readonly botSlug: string }): Promise<FirstRunImportSummary | null> {
  const summary = readAll()[input.botSlug]?.summary;
  return isSummary(summary) ? summary : null;
}

/** The offer was answered in this browser ("Not now", or something came over): it doesn't show again. */
export function firstRunBringInAnswered(botSlug: string): boolean {
  const kept = readAll()[botSlug];
  return kept?.dismissed === true || isSummary(kept?.summary);
}

export function dismissFirstRunBringIn(botSlug: string): void {
  keep(botSlug, { dismissed: true });
}

const CLOSING = "Ask me about any of it.";

/**
 * The import unit's message (Markdown: a sentence, a list, a closing line) as the first run's
 * bubble: the sentence as its title, the list's lines and anything else it says as bullets.
 */
export function summaryFromMarkdown(markdown: string): FirstRunImportSummary {
  const parts = markdown.split(/\n{2,}/).map((part) => part.trim()).filter((part) => part !== "");
  const bullets: Array<string> = [];
  for (const part of parts.slice(1)) {
    if (part === CLOSING) continue;
    const lines = part.split("\n").map((line) => line.trim());
    if (lines.every((line) => line.startsWith("- "))) bullets.push(...lines.map((line) => line.slice(2).trim()));
    else bullets.push(part.replace(/\s*\n\s*/g, " "));
  }
  return { title: parts[0] ?? "", bullets };
}

/** Something came over: kept for this Bot, and returned for the bubble. */
export function keepFirstRunImport(botSlug: string, markdown: string): FirstRunImportSummary {
  const summary = summaryFromMarkdown(markdown);
  keep(botSlug, { summary });
  return summary;
}
