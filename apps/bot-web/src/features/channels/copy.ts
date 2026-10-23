/**
 * The words of Settings › Channels and the continue page (docs/hld/channels.md §5;
 * docs/guide/channels-slack-locked-down.md is the owner-facing source: match it). Pure, tested.
 */
import type { ChannelGatewayState, ChannelPrivacy, ControlResult, SlackProfile, SlackView } from "@open-bots/bot-kit/control";
import { durationText } from "@open-bots/bot-kit/channels";

export const PROFILE_TITLES: Readonly<Record<SlackProfile, string>> = { "locked-down": "Workspace-approved, DM only", full: "Full" };
export const PROFILE_LINES: Readonly<Record<SlackProfile, string>> = {
  "locked-down": "Asks only for scopes admin-gated workspaces usually approve. The Bot talks to you alone, in your DM.",
  full: "For a workspace you control. Adds mentions and channels for later.",
};

/** The guide's "Why each scope" table, for the connect sheet's fold (bot-kit channels, with the manifests). */
export { SCOPE_REASONS } from "@open-bots/bot-kit/channels";
export const FULL_SCOPE_REASONS: ReadonlyArray<readonly [scope: string, why: string]> = [
  ["app_mentions:read", "hear an @mention in a channel you invite the Bot to (later)"],
  ["channels:history", "read that channel's messages (later)"],
  ["commands", "a slash command (later)"],
];
export const SCOPES_LEFT_OUT = "Left out on purpose: users:read (OpenBots never looks up names), assistant:write, and any search or admin scope.";

export const TRANSIT_LINE = "Messages and replies will pass through Slack's servers. Bots never post anywhere but this DM.";
export const WHATSAPP_LINE = "Not available. WhatsApp doesn't allow personal AI assistants.";

export const PRIVACY_TITLES: Readonly<Record<ChannelPrivacy, string>> = { "title-only": "Title only", summary: "Summary", full: "Full" };

/** "15 min", "2 hours", "7 days"; "Ask again after 15 min idle, and every 2 hours" (bot-kit channels `session`). */
export { durationText, sessionLimitsText } from "@open-bots/bot-kit/channels";

export const IDLE_CHOICES: ReadonlyArray<number> = [5, 15, 30, 60, 120, 12 * 60, 24 * 60].map((minutes) => minutes * 60_000);
export const MAX_CHOICES: ReadonlyArray<number> = [60, 120, 8 * 60, 24 * 60, 7 * 24 * 60, 30 * 24 * 60].map((minutes) => minutes * 60_000);

/**
 * "Pair with U04ABCDK2 in Acme?": the full member id (a shortened one could be matched by another
 * account's), and the workspace only by the name the launcher gives (it does for the configured
 * workspace alone).
 */
export function pairQuestion(candidate: { readonly userId: string; readonly teamName: string | null }): string {
  return `Pair with ${candidate.userId} ${candidate.teamName ? `in ${candidate.teamName}` : "in a workspace OpenBots doesn't know"}?`;
}

/**
 * What the pairing step does as it opens (a reopened sheet keeps what is under way): a candidate
 * waiting is confirmed, never replaced; a code still open is kept (the launcher no longer hands its
 * plaintext back, so the step offers a new one rather than show it); otherwise a fresh code.
 */
export function pairOpening(pairing: SlackView["pairing"] | null, nowMs: number): "confirm" | "keep" | "mint" {
  if (pairing === null) return "mint";
  if (pairing.state === "candidate" && pairing.candidate !== null) return "confirm";
  const expires = Date.parse(pairing.expiresAt ?? "");
  if (pairing.state === "open" && Number.isFinite(expires) && expires > nowMs) return "keep";
  return "mint";
}

/** The line above the Bot's Slack chat: whose words these are, and how its cards work. */
export function channelChatNote(surface: "slack"): string {
  const names = { slack: "Slack" } as const;
  return `Messages here come from your ${names[surface]} DM. Each card is Allow once or Deny.`;
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** The Slack row's one line in Settings › Channels. */
export function slackStatusLine(view: SlackView | null): string {
  if (view === null || !view.connected) return "Not connected";
  if (view.gateway.state === "stood-down") return "Another OpenBots is connected";
  if (view.principal === null || view.pairing.state === "open" || view.pairing.state === "candidate") return "Waiting for pairing";
  if (!view.enabled) return "Paused";
  const bot = view.bot?.name ?? "No Bot chosen";
  if (view.session.held > 0 && !view.session.armed) return `On · ${bot} · ${plural(view.session.held, "message")} waiting for Continue`;
  if (view.gateway.state === "error" || view.gateway.state === "unavailable") return `On · ${bot} · not connected to Slack`;
  return `On · ${bot} · paired with you${view.principal.teamName ? ` in ${view.principal.teamName}` : ""}`;
}

const OTHER_PLACE: Readonly<Record<string, string>> = {
  "same-root": "another copy of OpenBots on this computer",
  "another-root": "another OpenBots on this computer",
  "other-host": "OpenBots on another computer",
};

/** The connection to Slack in plain words. */
export function gatewayText(gateway: SlackView["gateway"]): string {
  const words: Readonly<Record<ChannelGatewayState, string>> = {
    off: "Off: OpenBots isn't connected to Slack.",
    starting: "Connecting to Slack…",
    connecting: "Connecting to Slack…",
    running: "Connected to Slack.",
    reconnecting: "Lost the connection to Slack. Reconnecting…",
    "stood-down": `Stepped aside: ${OTHER_PLACE[gateway.other ?? ""] ?? "another OpenBots"} uses these tokens.`,
    error: "Stopped",
    unavailable: "Can't connect from this computer",
  };
  const base = words[gateway.state];
  return (gateway.state === "error" || gateway.state === "unavailable") && gateway.detail ? `${base}: ${gateway.detail}` : gateway.state === "error" || gateway.state === "unavailable" ? `${base}.` : base;
}

/** The session row's line: talking now, or waiting for Continue and why. */
export function sessionText(session: SlackView["session"], enabled = true): string {
  const waiting = session.held > 0 ? ` ${plural(session.held, "message")} waiting.` : "";
  // Paused: the connection is closed, so nothing acts whatever the session says.
  if (!enabled) return `Paused. Turn Slack on to talk to your Bot there.${waiting}`;
  if (session.armed) return "Active. Your Bot acts on what you send in Slack.";
  if (session.reason === "idle") return `Asking again: it was idle ${durationText(session.limits.idleMs)}.${waiting}`;
  if (session.reason === "max") return `Asking again: it reached ${durationText(session.limits.maxMs)}.${waiting}`;
  return `Starts when you press Continue, or tap the link your Bot sends in Slack.${waiting}`;
}

/** A refusal of the token check or a settings write, in plain words. */
export function channelErrorText(result: Extract<ControlResult<unknown>, { ok: false }>): string {
  switch (result.code) {
    case "bad_app_token":
      return "Slack didn't accept the app-level token. It starts xapp- and needs the connections:write scope (Basic Information › App-Level Tokens).";
    case "bad_bot_token":
      return "Slack didn't accept the bot token. It starts xoxb-: install the app to your workspace, then copy the Bot User OAuth Token (OAuth & Permissions).";
    case "network":
      return "Couldn't reach Slack to check the tokens. Check this computer's connection and try again.";
    case "transit_required":
      return "Tick the box about Slack's servers first.";
    case "no_bot":
      return "Pick the Bot this DM talks to first.";
    case "no_tokens":
      return "Save the two tokens first.";
    case "not_paired":
      return "Pair your Slack account first.";
    case "never_locked_down":
      return "A workspace-approved app always asks again after a while.";
    case "local_only":
      return "Change this on your computer.";
    default:
      return result.error;
  }
}

export const CONTINUE_TITLE = "Continue your Slack chat";
export const CONTINUE_LINE = "Your Bot stopped acting on your Slack messages for a while. Continue, and it answers what you send there again.";
export const CONTINUE_BAD_LINK = "This link has expired or was used. Send your Bot a new message in Slack to get a fresh one.";
export const CONTINUE_NOT_PAIRED = "Open this link on a phone or computer that's already paired with OpenBots.";

/** Above the held messages: they arrived while the session was off, and nothing ran yet. */
export function heldIntro(count: number): string {
  return `${count === 1 ? "This message" : `These ${count} messages`} came in while it was paused. Nothing ran yet: send ${count === 1 ? "it" : "them"} to your Bot, or discard ${count === 1 ? "it" : "them"}.`;
}

/** A held message's time: "2:14 PM" today, else "Oct 22, 2:14 PM". */
export function heldTime(iso: string, nowMs: number = Date.now()): string | null {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return null;
  const date = new Date(at);
  const today = new Date(nowMs).toDateString() === date.toDateString();
  return today ? date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** What Continue did, in a line (Settings' note and the continue page). */
export function continuedText(result: { readonly released: number; readonly discarded: number }): string {
  if (result.released > 0) return `You're set. ${plural(result.released, "waiting message")} ${result.released === 1 ? "is" : "are"} going through.`;
  if (result.discarded > 0) return `You're set. ${plural(result.discarded, "waiting message")} ${result.discarded === 1 ? "was" : "were"} discarded.`;
  return "You're set. Your Bot answers what you send in Slack again.";
}

/** What the continue page says after its button. */
export function continueResultText(result: ControlResult<{ readonly armed: boolean; readonly released: number; readonly discarded: number }>): { readonly ok: boolean; readonly text: string } {
  if (result.ok) return { ok: true, text: continuedText(result.value) };
  if (result.code === "bad_link" || result.status === 400) return { ok: false, text: CONTINUE_BAD_LINK };
  if (result.status === 401) return { ok: false, text: CONTINUE_NOT_PAIRED };
  if (result.code === "held_choice_required") return { ok: false, text: "Some messages came in meanwhile. Open this link again to send or discard them." };
  return { ok: false, text: result.error };
}
