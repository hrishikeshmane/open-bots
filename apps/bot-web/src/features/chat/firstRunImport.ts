/**
 * SEAM(unit import): "bring in what you had in Claude Code and Codex" in OpenBot's first run.
 *
 * The import itself is the import unit's (`features/bring-in`): its `BringInOffer` card shows
 * under the first run's card of starter jobs (FirstRun.tsx), reads nothing before a tap, and hands
 * back the "here's what came over" message once. This file is what the first run keeps of it:
 *
 * - The answer ("Not now", or something came over) is the launcher's, one for the install
 *   (`GET`/`PUT /v1/owner/bring-in`), so another browser, or this one after it was cleared, isn't
 *   asked again. This browser keeps its own copy too, per Bot: an answer given before the launcher
 *   kept one (or while it couldn't be reached, or on an older launcher) still counts where the
 *   launcher has none, and the computer then records it there once.
 * - The summary, per Bot in this browser, shows as one more Bot bubble (bot-kit `firstRunBubbles`
 *   `imported`) and survives a reload.
 *
 * A convenience only (the bring-in's own ledger is the launcher's): storage that can't be read or
 * written, and a launcher that doesn't answer, mean the offer shows again, never an error.
 */
import type { FirstRunImported } from "@open-bots/bot-kit/bots";
import type { BringInAnswer, BringInRecord, ControlResult } from "@open-bots/bot-kit/control";

import { launcherControlClient } from "../../connection/control";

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

/** The launcher calls the offer's answer needs (the control client's `owner.bringIn`). */
export interface BringInClient {
  readonly owner: {
    readonly bringIn: {
      readonly get: () => Promise<ControlResult<BringInRecord>>;
      readonly set: (answer: BringInAnswer) => Promise<ControlResult<BringInRecord>>;
    };
  };
}

const activeClient = (): BringInClient | null => launcherControlClient();

/** This browser's own answer for the Bot (kept before the launcher recorded one), or null. */
function localAnswer(botSlug: string): BringInAnswer | null {
  const kept = readAll()[botSlug];
  return isSummary(kept?.summary) ? "brought" : kept?.dismissed === true ? "not_now" : null;
}

/**
 * Whether the offer was answered: the launcher's answer for the install, else this browser's own.
 * `launcher` undefined: it didn't say (an older launcher, or one that can't be reached).
 */
export function bringInAnswered(launcher: BringInAnswer | null | undefined, local: BringInAnswer | null): boolean {
  return (launcher ?? null) !== null || local !== null;
}

function recordAnswer(client: BringInClient | null, answer: BringInAnswer): Promise<unknown> {
  return client === null ? Promise.resolve() : client.owner.bringIn.set(answer).catch(() => undefined);
}

/**
 * What the first run shows of the bring-in for this Bot (asked once when its home chat opens):
 * what came over before (this browser's summary, or null) and whether the offer was answered.
 * `record` (the computer, never a phone): an answer only this browser has goes to the launcher.
 */
export async function firstRunBringIn(input: { readonly botSlug: string; readonly record?: boolean; readonly client?: BringInClient | null }): Promise<{ readonly summary: FirstRunImportSummary | null; readonly answered: boolean }> {
  const kept = readAll()[input.botSlug]?.summary;
  const summary = isSummary(kept) ? kept : null;
  const local = localAnswer(input.botSlug);
  const client = input.client === undefined ? activeClient() : input.client;
  const read = client === null ? null : await client.owner.bringIn.get().catch(() => null);
  const launcher = read?.ok === true ? read.value.answer : undefined;
  if (launcher === null && local !== null && input.record !== false) void recordAnswer(client, local);
  return { summary, answered: bringInAnswered(launcher, local) };
}

/** "Not now": kept here and on the launcher, so no browser asks again. */
export function dismissFirstRunBringIn(botSlug: string, client: BringInClient | null = activeClient()): void {
  keep(botSlug, { dismissed: true });
  void recordAnswer(client, "not_now");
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

/** Something came over: kept for this Bot (the answer on the launcher too), and returned for the bubble. */
export function keepFirstRunImport(botSlug: string, markdown: string, client: BringInClient | null = activeClient()): FirstRunImportSummary {
  const summary = summaryFromMarkdown(markdown);
  keep(botSlug, { summary });
  void recordAnswer(client, "brought");
  return summary;
}
