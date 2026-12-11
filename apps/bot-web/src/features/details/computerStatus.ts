/**
 * The Computer row's one line (mockup: "Idle since 7:42 AM"), from the launcher's computer status
 * (connection/launcherComputer, docs/hld/computer-use.md) and the home chat's pending cards.
 */
import { siteOf } from "@open-bots/bot-kit/chat";
import { sinceAt } from "@open-bots/bot-kit/routines";
import type { ComputerBrowserInstall } from "@open-bots/bot-kit/control";
import type { ThreadChatView } from "@open-bots/t3-adapter";

import type { LauncherComputerState } from "../../connection/launcherComputer";

/** The help line (docs/hld/computer-use.md "What the owner gets"), word for word. */
export const COMPUTER_HELP = "Runs on this computer, apart from your own browser and your other Bots.";

export interface ComputerStatus {
  readonly text: string;
  /** The Bot's browser is open (the green dot). */
  readonly live: boolean;
  /** The launcher has a computer for Bots: the row shows and opens the Computer page. */
  readonly available: boolean;
  /** On for this Bot (the page's switch). */
  readonly on: boolean;
  /** The open browser is paused on a card that waits on you (the panel's "Needs you" chip). */
  readonly waiting: boolean;
}

const ISO = (value: number | string | null): string | null => (typeof value === "number" ? (Number.isFinite(value) ? new Date(value).toISOString() : null) : value);

export function computerStatus(
  state: LauncherComputerState,
  chat: Pick<ThreadChatView, "pending" | "activity"> | null,
  options: { readonly nowMs: number; readonly timeZone?: string },
): ComputerStatus {
  if (state.status === "no-launcher" || state.status === "unavailable") return { text: "Not available here", live: false, available: false, on: false, waiting: false };
  if (state.status === "loading") return { text: "Checking…", live: false, available: true, on: false, waiting: false };
  const info = state.info;
  if (info === null) return { text: "Can't check right now", live: false, available: true, on: false, waiting: false };
  if (!info.enabled) return { text: "Off", live: false, available: true, on: false, waiting: false };
  if (info.controller === "you") return { text: `You're using ${info.site ?? "the browser"}`, live: true, available: true, on: true, waiting: false };
  if (info.running) {
    const site = info.site ?? siteOf(info.url) ?? "a blank page";
    if ((chat?.pending.approvals.length ?? 0) + (chat?.pending.questions.length ?? 0) > 0 || info.pending.length > 0) return { text: `Paused on ${site} · needs you`, live: true, available: true, on: true, waiting: true };
    if (chat?.activity.working) return { text: `Using ${site}`, live: true, available: true, on: true, waiting: false };
    return { text: `Open · ${site}`, live: true, available: true, on: true, waiting: false };
  }
  const last = ISO(info.lastStepAt ?? info.steps.at(-1)?.ts ?? null);
  return { text: last && Number.isFinite(Date.parse(last)) ? `Idle since ${sinceAt(last, options)}` : "On", live: false, available: true, on: true, waiting: false };
}

/**
 * What the Computer tab shows (shell design §4.1), each state that can't show a browser with its
 * reason in one sentence and one next step:
 *   loading      the first status read
 *   unavailable  no launcher token here, no computer for Bots on this install, or the launcher
 *                can't be reached (`retry`: Try again reads it again)
 *   off          computer use is off for this Bot (`canTurnOn`: this credential may turn it on)
 *   unready      on, but a part a browser needs is missing here (the launcher's sentence; a phone's
 *                own sentence when the missing part is the browser, which only the computer installs)
 *   install      on, the browser isn't installed, and this launcher installs it: Install the browser,
 *                its progress, or why it failed with Try again
 *   idle         on, nothing open: Open a browser
 *   live         its browser is open (or you hold it while it starts)
 */
export type ComputerTabState =
  | { readonly kind: "loading" }
  | { readonly kind: "unavailable"; readonly text: string; readonly retry: boolean }
  | { readonly kind: "off"; readonly text: string; readonly canTurnOn: boolean }
  | { readonly kind: "unready"; readonly text: string }
  | { readonly kind: "install"; readonly install: ComputerBrowserInstall }
  | { readonly kind: "idle" }
  | { readonly kind: "live" };

export function computerTabState(state: LauncherComputerState, options: { readonly botName: string; readonly phone: boolean; readonly pairCommand: string }): ComputerTabState {
  const name = options.botName;
  switch (state.status) {
    case "loading":
      return { kind: "loading" };
    case "no-launcher":
      return { kind: "unavailable", text: `This browser isn't connected to ${name}'s computer. To see its browser, open a new link from \`${options.pairCommand}\`.`, retry: false };
    case "unavailable":
      return { kind: "unavailable", text: "A Bot gets a browser of its own only where OpenBots runs on Linux. Run OpenBots on a Linux computer to give it one.", retry: false };
  }
  const info = state.info;
  if (info === null) return { kind: "unavailable", text: `Can't reach ${name}'s computer right now. Check that OpenBots is running there, then try again.`, retry: true };
  if (!info.enabled) {
    return options.phone
      ? { kind: "off", text: `Computer use is off for ${name}. Turn it on from your computer.`, canTurnOn: false }
      : { kind: "off", text: `Computer use is off for ${name}. Turn it on to give it a browser of its own.`, canTurnOn: true };
  }
  if (info.running || info.controller === "you") return { kind: "live" };
  const install = info.unready?.code === "no_browser" ? (info.unready.install ?? null) : null;
  if (install !== null) {
    return options.phone ? { kind: "unready", text: `The browser isn't installed on ${name}'s computer yet. Install it from that computer.` } : { kind: "install", install };
  }
  if (info.unready !== null) return { kind: "unready", text: info.unready.message };
  return { kind: "idle" };
}
