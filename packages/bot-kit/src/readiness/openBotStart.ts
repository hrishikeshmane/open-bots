/**
 * Why "Start with OpenBot" can't make OpenBot yet, and the line that says so. Only a reason the
 * owner can act on gets a line: while something is still loading the button just waits.
 */
import type { BotsProviderStatus } from "@open-bots/t3-adapter/types";

/** What the Bots' Claude needs before it runs: its setup, Claude Code installed, the owner's sign-in, an answer still on its way, or nothing. */
export type BotsClaudeNeed = "set-up" | "install" | "sign-in" | "checking" | "ready";

export function botsClaudeNeed(bots: Pick<BotsProviderStatus, "configured" | "enabled" | "authenticated" | "authStatus" | "installed">): BotsClaudeNeed {
  if (!bots.configured || !bots.enabled) return "set-up";
  if (bots.installed === false) return "install";
  if (bots.authenticated) return "ready";
  // T3 says "unknown" only when its probe failed or timed out: signing in again is the fix either way.
  if (bots.authStatus === "unauthenticated" || bots.authStatus === "unknown") return "sign-in";
  return "checking";
}

/** loading: nothing to say yet · unavailable: the Bots' Claude is signed in but offers no model a Bot can start on. */
export type OpenBotStartBlock = "phone" | "loading" | "has-bots" | "set-up" | "install" | "sign-in" | "unavailable";

export interface OpenBotStartInput {
  /** A phone's credential: Bots are made on the computer. */
  readonly phone: boolean;
  /** The Bot directory has answered, with its server and Bot folder root. */
  readonly directoryReady: boolean;
  readonly botCount: number;
  /** A model a new Bot can start on (`pickNewBotModel`). */
  readonly hasModel: boolean;
  /** The server has said which providers it has. */
  readonly providersLoaded: boolean;
  readonly bots: Parameters<typeof botsClaudeNeed>[0];
}

/** Why OpenBot can't be made now, or null when it can. */
export function openBotStartBlock(input: OpenBotStartInput): OpenBotStartBlock | null {
  if (input.phone) return "phone";
  if (!input.directoryReady) return "loading";
  if (input.botCount > 0) return "has-bots";
  if (input.hasModel) return null;
  if (!input.providersLoaded) return "loading";
  const need = botsClaudeNeed(input.bots);
  return need === "checking" ? "loading" : need === "ready" ? "unavailable" : need;
}

/** The line beside a disabled "Start with OpenBot", or null for none. */
export const OPENBOT_START_LINES: Readonly<Record<OpenBotStartBlock, string | null>> = {
  phone: null,
  loading: null,
  "has-bots": null,
  "set-up": "Set up your Bots first.",
  install: "Your Bots need Claude Code. Install it first.",
  "sign-in": "Sign your Bots in to Claude first.",
  unavailable: "Your Bots' Claude can't run a Bot yet.",
};
