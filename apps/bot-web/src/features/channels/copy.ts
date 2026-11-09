/**
 * The words of Settings › Notifications › Channels and the continue page (docs/hld/channels.md §5;
 * docs/guide/channels-slack-locked-down.md is the owner-facing source: match it). Slack's and
 * Telegram's. Pure, tested.
 */
import type { ChannelGatewayState, ChannelPairingCode, ChannelPrivacy, ChannelSurface, ChannelView, ChannelViewBase, ControlResult, SlackProfile, SlackView, TelegramView } from "@open-bots/bot-kit/control";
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
export const TELEGRAM_TRANSIT_LINE = "Messages and replies will pass through Telegram's servers. Bots never post anywhere but this chat.";

/** A surface's name in a sentence. */
export const SURFACE_NAMES: Readonly<Record<ChannelSurface, string>> = { slack: "Slack", telegram: "Telegram" };
/** Where the owner talks to the Bot there: "your DM", "your chat". */
const PLACE: Readonly<Record<ChannelSurface, string>> = { slack: "DM", telegram: "chat" };

/** BotFather's steps for the Telegram sheet (bot-kit channels, with the guide). */
export { BOTFATHER_STEPS } from "@open-bots/bot-kit/channels";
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
export function pairOpening(pairing: ChannelViewBase["pairing"] | null, nowMs: number): "confirm" | "keep" | "mint" {
  if (pairing === null) return "mint";
  if (pairing.state === "candidate" && pairing.candidate !== null) return "confirm";
  // Contested: the step says so and offers Start over (never a silent new code).
  if (pairing.state === "contested") return "confirm";
  const expires = Date.parse(pairing.expiresAt ?? "");
  if (pairing.state === "open" && Number.isFinite(expires) && expires > nowMs) return "keep";
  return "mint";
}

/** A contested pairing (a right code came from a second account while a candidate waited: Confirm is refused). */
export const CONTESTED_LINE = "Someone else sent this code; start over.";

/**
 * The pairing step shows the contested pairing, unless the code in hand is newer than it (Start
 * over made one, and the launcher's view hasn't caught up yet).
 */
export function pairContested(pairing: ChannelViewBase["pairing"] | null, code: ChannelPairingCode | null): boolean {
  if (pairing?.state !== "contested") return false;
  if (code === null) return true;
  const contestedUntil = Date.parse(pairing.expiresAt ?? "");
  const codeUntil = Date.parse(code.expiresAt);
  return !(Number.isFinite(codeUntil) && (!Number.isFinite(contestedUntil) || codeUntil > contestedUntil));
}

/**
 * "Pair with @the_owner (Telegram user 424242)?": the full numeric id always (a username can be
 * changed or look like another's), the @username only as the launcher read it.
 */
export function telegramPairQuestion(candidate: { readonly userId: string; readonly userName?: string }): string {
  return candidate.userName ? `Pair with ${candidate.userName} (Telegram user ${candidate.userId})?` : `Pair with Telegram user ${candidate.userId}?`;
}

/** The "In Slack" (or "In Telegram") fold's one line: notifications and what they show, and the AI-generated line when it is locked on. */
export function slackInSlackSummary(view: Pick<ChannelView, "notify" | "profile" | "disclaimer">): string {
  const notify = view.notify.all ? `All notifications · ${PRIVACY_TITLES[view.notify.privacy]}` : `Only what needs you · ${PRIVACY_TITLES[view.notify.privacy]}`;
  return view.profile === "locked-down" ? `${notify} · AI-generated line always on` : `${notify}${view.disclaimer ? " · AI-generated line on" : ""}`;
}

/** The "Pairing" fold's one line: who it is paired with ("you in Acme": the member id is in the "Paired with" row), and the bot token's fingerprint. */
export function slackPairingSummary(view: Pick<SlackView, "principal" | "tokens">): string {
  const who = view.principal ? `you${view.principal.teamName ? ` in ${view.principal.teamName}` : ""}` : "Not paired";
  return view.tokens ? `${who} · ${view.tokens.bot}` : who;
}

/** Telegram's "Pairing" fold's line: who (the @username when there is one) and the bot's token fingerprint and @name. */
export function telegramPairingSummary(view: Pick<TelegramView, "principal" | "tokens">): string {
  const who = view.principal ? (view.principal.userName ?? `Telegram user ${view.principal.userId}`) : "Not paired";
  return view.tokens ? `${who} · ${view.tokens.username || view.tokens.bot}` : who;
}

/** The tokens are another workspace's than the pairing's (security review 1, residual). */
export function workspaceMismatchText(mismatch: { readonly pairedIn: string; readonly tokensFor: string }): string {
  return `Paired in ${mismatch.pairedIn}; these tokens are for another workspace (${mismatch.tokensFor}): re-pair to talk to your Bot.`;
}

/** On the pairing step: a code came from another workspace (never counted, never who). */
export function foreignCodeText(tokensFor: string | null): string {
  return `A code came from another workspace. Send it from ${tokensFor ? `your account in ${tokensFor}` : "the workspace these tokens are for"}.`;
}

/** The line above the Bot's channel chat: whose words these are, and how its cards work. */
export function channelChatNote(surface: ChannelSurface): string {
  return `Messages here come from your ${SURFACE_NAMES[surface]} ${PLACE[surface]}. Each card is Allow once or Deny.`;
}

/** Under "Bots you can switch to": how the router works, in one line. */
export function reachableLine(surface: ChannelSurface): string {
  return surface === "telegram"
    ? 'In Telegram, send "switch to <name>" or /bot <name> to talk to one of these. /bot lists them.'
    : 'In Slack, send "switch to <name>" to talk to one of these.';
}

/** The files switch's title (one switch for the chat: the bound Bot's name, or "your Bots" while others are reachable) and its one line. */
export const filesTitle = (botName: string | null) => `Send files ${botName ?? "your Bots"} make${botName === null ? "" : "s"}`;
/** Under filesTitle, in the same number: "Files it saves…" for one Bot, "Files they save…" for "your Bots" (QA M2 P3-5). */
export const filesLine = (botName: string | null) => `Files ${botName === null ? "they save" : "it saves"} for that reply and links to, up to 25 MB each. They're sent as they are: nothing in them is hidden.`;

/** Telegram compresses a photo sent as a photo (the detail's "In Telegram" fold, the pairing step). */
export const PHOTOS_LINE = "Photos arrive compressed: send one as a file to keep the original.";

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/**
 * Who holds the connection when this computer stood down. Slack's is always another OpenBots (its
 * nonce says so); Telegram only knows something else polls the token, unless it is this machine's
 * other OpenBots (`same-root`): design note M2.
 */
export function stoodDownTitle(view: Pick<ChannelView, "surface" | "gateway">): string {
  return view.surface === "telegram" && view.gateway.other !== "same-root" ? "Another program (or another OpenBots) is using this bot's token" : "Another OpenBots is connected";
}

/** A surface row's one line in Settings › Notifications › Channels (the Bot that answers now: the one switched to, else the bound one). */
function statusLine(view: ChannelView | null, paired: (principal: NonNullable<ChannelView["principal"]>) => string): string {
  if (view === null || !view.connected) return "Not connected";
  if (view.gateway.state === "stood-down") return stoodDownTitle(view);
  if (view.principal === null || view.pairing.state === "open" || view.pairing.state === "candidate" || view.pairing.state === "contested") return "Waiting for pairing";
  // The bound Bot was deleted: never "healthy" (QA P2-2), whatever the connection says.
  if (view.bot?.gone) return `${view.enabled ? "On" : "Paused"} · ${view.bot.name} was deleted · pick another Bot${view.session.held > 0 ? ` · ${plural(view.session.held, "message")} waiting` : ""}`;
  if (!view.enabled) return "Paused";
  const bot = view.active?.name ?? view.bot?.name ?? "No Bot chosen";
  if (view.session.held > 0 && !view.session.armed) return `On · ${bot} · ${plural(view.session.held, "message")} waiting for Continue`;
  if (view.session.held > 0) return `On · ${bot} · ${plural(view.session.held, "message")} waiting for you`;
  if (view.gateway.state === "error" || view.gateway.state === "unavailable") return `On · ${bot} · not connected to ${SURFACE_NAMES[view.surface]}`;
  return `On · ${bot} · ${paired(view.principal)}`;
}

/** The Slack row's one line in Settings › Notifications › Channels. */
export function slackStatusLine(view: SlackView | null): string {
  return statusLine(view, (principal) => `paired with you${principal.teamName ? ` in ${principal.teamName}` : ""}`);
}

/** The Telegram row's one line: "On · Ana · paired with @the_owner". */
export function telegramStatusLine(view: TelegramView | null): string {
  return statusLine(view, (principal) => `paired with ${principal.userName ?? "you"}`);
}

const OTHER_PLACE: Readonly<Record<string, string>> = {
  "same-root": "another copy of OpenBots on this computer",
  "another-root": "another OpenBots on this computer",
  "other-host": "OpenBots on another computer",
};

/** The On row's line when the bound Bot was deleted (instead of "Connected to Slack"). */
export function botGoneText(name: string): string {
  return `Not answering: ${name} was deleted. Pick another Bot below; what you sent meanwhile waits for it.`;
}

/** The connection to Slack (or Telegram) in plain words. */
export function gatewayText(gateway: ChannelViewBase["gateway"], surface: ChannelSurface = "slack"): string {
  const name = SURFACE_NAMES[surface];
  const words: Readonly<Record<ChannelGatewayState, string>> = {
    off: `Off: OpenBots isn't connected to ${name}.`,
    starting: `Connecting to ${name}…`,
    connecting: `Connecting to ${name}…`,
    running: `Connected to ${name}.`,
    reconnecting: `Lost the connection to ${name}. Reconnecting…`,
    "stood-down": `Stepped aside: ${OTHER_PLACE[gateway.other ?? ""] ?? "another OpenBots"} uses ${surface === "telegram" ? "this bot token" : "these tokens"}.`,
    error: "Stopped",
    unavailable: "Can't connect from this computer",
  };
  const base = words[gateway.state];
  return (gateway.state === "error" || gateway.state === "unavailable") && gateway.detail ? `${base}: ${gateway.detail}` : gateway.state === "error" || gateway.state === "unavailable" ? `${base}.` : base;
}

/** The session row's line: talking now, or waiting for Continue and why. `gone`: the bound Bot was deleted. */
export function sessionText(session: ChannelViewBase["session"], enabled = true, { surface = "slack", gone = false }: { readonly surface?: ChannelSurface; readonly gone?: boolean } = {}): string {
  const name = SURFACE_NAMES[surface];
  const waiting = session.held > 0 ? ` ${plural(session.held, "message")} waiting.` : "";
  // Paused: the connection is closed, so nothing acts whatever the session says.
  if (!enabled) return `Paused. Turn ${name} on to talk to your Bot there.${waiting}`;
  // No Bot to act: never "Active" (QA P2-2).
  if (gone) return `Waiting for a Bot: what you send in ${name} waits until you pick one.${waiting}`;
  if (session.armed && session.held > 0) return `Active.${waiting} Review them to send or discard.`;
  if (session.armed) return `Active. Your Bot acts on what you send in ${name}.`;
  if (session.reason === "idle") return `Asking again: it was idle ${durationText(session.limits.idleMs)}.${waiting}`;
  if (session.reason === "max") return `Asking again: it reached ${durationText(session.limits.maxMs)}.${waiting}`;
  return `Starts when you press Continue, or tap the link your Bot sends in ${name}.${waiting}`;
}

/** A refusal of the token check or a settings write, in plain words. */
export function channelErrorText(result: Extract<ControlResult<unknown>, { ok: false }>, surface: ChannelSurface = "slack"): string {
  if (surface === "telegram") {
    switch (result.code) {
      case "bad_bot_token":
        return "Telegram didn't accept that bot token. Copy it again from @BotFather: it looks like 123456789:AA…";
      case "network":
        return "Couldn't reach Telegram to check the token. Check this computer's connection and try again.";
      case "transit_required":
        return "Tick the box about Telegram's servers first.";
      case "no_bot":
        return "Pick the Bot this chat talks to first.";
      case "no_tokens":
        return "Paste the bot token from @BotFather first.";
      case "not_paired":
        return "Pair your Telegram account first.";
      case "pairing_contested":
        return CONTESTED_LINE;
      default:
        break;
    }
  }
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
    case "pairing_contested":
      return CONTESTED_LINE;
    case "never_locked_down":
      return "A workspace-approved app always asks again after a while.";
    case "local_only":
      return "Change this on your computer.";
    default:
      return result.error;
  }
}

/** The line after Disconnect: what's gone from this computer, and the revoke where the platform has one. */
export function disconnectedText(revoked: "ok" | "failed" | "skipped", surface: ChannelSurface = "slack"): string {
  if (surface === "telegram") return "Disconnected. The bot token and the pairing are gone from this computer. Telegram can't revoke a token from here: finish at @BotFather.";
  const done = revoked === "ok" ? " The bot token is revoked." : revoked === "failed" ? " Slack didn't confirm the bot token's revoke." : "";
  return `Disconnected. The tokens and the pairing are gone from this computer.${done}`;
}

export const CONTINUE_TITLE = "Continue in Slack";
export const CONTINUE_LINE = "Your Bot stopped acting on your Slack messages for a while. Continue, and it answers what you send there again.";
export const CONTINUE_BAD_LINK = "This link has expired or was used. Send your Bot a new message in Slack to get a fresh one.";

/** Which surface a continue link is from: Telegram's start "telegram.", Slack's don't. */
export function surfaceOfLink(link: string): ChannelSurface {
  return link.startsWith("telegram.") ? "telegram" : "slack";
}
/** The continue page's and the held dialog's title, the same words on every surface. */
export const continueTitle = (surface: ChannelSurface) => `Continue in ${SURFACE_NAMES[surface]}`;
export const continueLine = (surface: ChannelSurface) => (surface === "slack" ? CONTINUE_LINE : `Your Bot stopped acting on your ${SURFACE_NAMES[surface]} messages for a while. Continue, and it answers what you send there again.`);
export const continueBadLink = (surface: ChannelSurface) => (surface === "slack" ? CONTINUE_BAD_LINK : `This link has expired or was used. Send your Bot a new message in ${SURFACE_NAMES[surface]} to get a fresh one.`);
export const CONTINUE_NOT_PAIRED = "Open this link on a phone or computer that's already connected to OpenBots.";
/** Under CONTINUE_NOT_PAIRED: how this device gets paired (Settings › Computer on the computer). */
export const CONTINUE_HOW_TO_PAIR = "To connect this phone: on your computer, open Settings › Computer › Add a phone, then enter its code in Connect this phone. Then tap the link in Slack again.";
export const continueHowToPair = (surface: ChannelSurface) => (surface === "slack" ? CONTINUE_HOW_TO_PAIR : CONTINUE_HOW_TO_PAIR.replace("in Slack", `in ${SURFACE_NAMES[surface]}`));

/**
 * Above the held messages: they arrived while the session was off (or no Bot was there), and
 * nothing ran yet. One count for this line and the send button (heldSendLabel): "This message" is
 * never above "Send them".
 */
export function heldIntro(count: number, why: "session" | "bot" | "left" | "bot-left" = "session", surface: ChannelSurface = "slack", names: { readonly leftBot?: string | null; readonly nextBot?: string | null } = {}): string {
  const one = count === 1;
  const it = one ? "it" : "them";
  // Sent to a Bot switched to and since deleted: whose they were, and who gets them now (QA M2 P3-3).
  if (why === "left") {
    const left = names.leftBot ?? "a Bot that was deleted";
    return `${one ? "This message was" : `These ${count} messages were`} for ${left}, who isn't here any more. Nothing ran yet: send ${it} to ${names.nextBot ?? "your Bot"}, or discard ${it}.`;
  }
  // Some came while no Bot was there, some were for a Bot since deleted: both reasons, and who gets them now (review r2).
  if (why === "bot-left") {
    return `${one ? "This message" : `These ${count} messages`} came in while no Bot was talking to this ${PLACE[surface]}, or ${one ? "was" : "were"} for a Bot that was deleted. Nothing ran yet: send ${it} to ${names.nextBot ?? "your Bot"}, or discard ${it}.`;
  }
  const when = why === "bot" ? `while no Bot was talking to this ${PLACE[surface]}` : "while it was paused";
  return `${one ? "This message" : `These ${count} messages`} came in ${when}. Nothing ran yet: send ${it} to your Bot, or discard ${it}.`;
}

/** The held list's reason: one every listed message shares (a mix is the session's: a Continue sends them all). */
export function heldReason(messages: ReadonlyArray<{ readonly waitingFor: "session" | "bot" | "left"; readonly leftBot?: string | null; readonly nextBot?: string | null }>): { readonly why: "session" | "bot" | "left" | "bot-left"; readonly leftBot?: string | null; readonly nextBot?: string | null } {
  const first = messages[0];
  if (first === undefined) return { why: "session" };
  if (first.waitingFor === "left" && messages.every((message) => message.waitingFor === "left" && message.leftBot === first.leftBot)) return { why: "left", leftBot: first.leftBot ?? null, nextBot: first.nextBot ?? null };
  if (messages.every((message) => message.waitingFor === "bot")) return { why: "bot" };
  // None waits for the session: they wait for a Bot, for one of two reasons.
  if (messages.every((message) => message.waitingFor !== "session")) return { why: "bot-left", nextBot: messages.find((message) => message.nextBot)?.nextBot ?? null };
  return { why: "session" };
}

/** The held list's send button: "Send it" for one message, "Send them" for more. */
export function heldSendLabel(count: number): string {
  return count === 1 ? "Send it" : "Send them";
}

/** A held file's type in a word, from what its bytes are (the launcher sniffs; never Slack's claim). */
export function fileTypeWord(type: string | null): string {
  if (type === null) return "File";
  if (type === "application/pdf") return "PDF";
  if (type.startsWith("image/")) return "Image";
  if (type.startsWith("video/")) return "Video";
  if (type.startsWith("text/")) return "Text";
  if (type === "application/zip") return "Archive";
  return "File";
}

/** A held message's time: "2:14 PM" today, else "Oct 22, 2:14 PM". */
export function heldTime(iso: string, nowMs: number = Date.now()): string | null {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return null;
  const date = new Date(at);
  const today = new Date(nowMs).toDateString() === date.toDateString();
  return today ? date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** What Continue did, in a line (Settings' note and the continue page). `remaining`: held since the list was read, not touched. */
export function continuedText(result: { readonly released: number; readonly discarded: number; readonly remaining?: number }, surface: ChannelSurface = "slack"): string {
  const more = (result.remaining ?? 0) > 0 ? ` ${plural(result.remaining ?? 0, "more message")} came in since; ${result.remaining === 1 ? "it waits" : "they wait"} in Settings › Notifications › Channels.` : "";
  if (result.released > 0) return `You're set. ${plural(result.released, "waiting message")} ${result.released === 1 ? "is" : "are"} going through.${more}`;
  if (result.discarded > 0) return `You're set. ${plural(result.discarded, "waiting message")} ${result.discarded === 1 ? "was" : "were"} discarded.${more}`;
  return `You're set. Your Bot answers what you send in ${SURFACE_NAMES[surface]} again.${more}`;
}

/** What the continue page says after its button. */
export function continueResultText(result: ControlResult<{ readonly armed: boolean; readonly released: number; readonly discarded: number; readonly remaining?: number }>, surface: ChannelSurface = "slack"): { readonly ok: boolean; readonly text: string } {
  if (result.ok) return { ok: true, text: continuedText(result.value, surface) };
  if (result.code === "bad_link" || result.status === 400) return { ok: false, text: continueBadLink(surface) };
  if (result.status === 401) return { ok: false, text: CONTINUE_NOT_PAIRED };
  if (result.code === "held_choice_required") return { ok: false, text: "Some messages came in meanwhile. Open this link again to send or discard them." };
  return { ok: false, text: result.error };
}
