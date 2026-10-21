/**
 * The Computer row's one line (mockup: "Idle since 7:42 AM"), from the launcher's computer status
 * (connection/launcherComputer, docs/hld/computer-use.md) and the home chat's pending cards.
 */
import { siteOf } from "@open-bots/bot-kit/chat";
import { sinceAt } from "@open-bots/bot-kit/routines";
import type { ThreadChatView } from "@open-bots/t3-adapter";

import type { LauncherComputerState } from "../../connection/launcherComputer";

export interface ComputerStatus {
  readonly text: string;
  /** The Bot's browser is open (the green dot). */
  readonly live: boolean;
  /** The launcher has a computer for Bots: the row shows and opens the Computer page. */
  readonly available: boolean;
  /** On for this Bot (the page's switch). */
  readonly on: boolean;
}

const ISO = (value: number | string | null): string | null => (typeof value === "number" ? (Number.isFinite(value) ? new Date(value).toISOString() : null) : value);

export function computerStatus(
  state: LauncherComputerState,
  chat: Pick<ThreadChatView, "pending" | "activity"> | null,
  options: { readonly nowMs: number; readonly timeZone?: string },
): ComputerStatus {
  if (state.status === "no-launcher" || state.status === "unavailable") return { text: "Not available here", live: false, available: false, on: false };
  if (state.status === "loading") return { text: "Checking…", live: false, available: true, on: false };
  const info = state.info;
  if (info === null) return { text: "Can't check right now", live: false, available: true, on: false };
  if (!info.enabled) return { text: "Off", live: false, available: true, on: false };
  if (info.controller === "you") return { text: `You're using ${info.site ?? "the browser"}`, live: true, available: true, on: true };
  if (info.running) {
    const site = info.site ?? siteOf(info.url) ?? "a blank page";
    if ((chat?.pending.approvals.length ?? 0) + (chat?.pending.questions.length ?? 0) > 0 || info.pending.length > 0) return { text: `Paused on ${site} · needs you`, live: true, available: true, on: true };
    if (chat?.activity.working) return { text: `Using ${site}`, live: true, available: true, on: true };
    return { text: `Open · ${site}`, live: true, available: true, on: true };
  }
  const last = ISO(info.lastStepAt ?? info.steps.at(-1)?.ts ?? null);
  return { text: last && Number.isFinite(Date.parse(last)) ? `Idle since ${sinceAt(last, options)}` : "On", live: false, available: true, on: true };
}
