/**
 * A card that stopped waiting (research 28 §5 item 2, after T3 Tots' `request.resolved` with
 * `answeredHere` and its `stale-request`): answered on some surface, or left open by a run that
 * ended. Every surface a needs-you ping went to then hears it once, quietly, and never a second
 * needs-you ping: a push is replaced (Web Push under the Bot's tag, no alert; ntfy at low
 * priority), a channel gets one short line. The surface that answered stays quiet (`answeredHere`).
 * Who closed it is said only when the launcher knows (`Closer`: the away decliner, a saved rule,
 * `openbots answer`, a surface); otherwise just "answered", never a guess. Pure.
 *
 *   requestClosure(chat, requestId)        request-answered | stale-request | null (still waiting)
 *   answeredHere(event, surface)           did this surface answer it (stay quiet)?
 *   closedPhrase(event)                    "answered in the app", "that request is no longer waiting"
 *   composeClosedPush / composeClosedWebPush   the replacement push
 */
import type { ThreadChatView } from "@open-bots/t3-adapter/types";

import { botPath, plainLabel, type NtfyMessage } from "./compose.ts";
import type { PushPrivacy } from "./config.ts";
import type { WebPushPayload } from "./webpush.ts";

/** Where a card can be answered. Push (ntfy, Web Push) only tells; it answers nothing. */
export type AnsweringSurface = "app" | "slack" | "telegram";
/**
 * Who answered a card, when the launcher knows: a surface, the away decliner (`away`), a saved
 * rule (`rule`), `openbots answer` (`terminal`). Null: nobody says.
 */
export type Closer = AnsweringSurface | "away" | "rule" | "terminal";

export type RequestClosedKind = "request-answered" | "stale-request";

/** The event the notify pipeline carries to every sink (the channels host computes `answeredHere` for its surface). */
export interface RequestClosed {
  readonly kind: RequestClosedKind;
  readonly requestId: string;
  readonly threadId: string;
  /** request-answered: who answered it, when known; null for a stale one, or nobody knows. */
  readonly answeredFrom: Closer | null;
  /** stale-request: how it closed (the chat view's `interruption`, "run-ended", "cancel" for a Stop's answer, "expired"); null when answered. */
  readonly how: string | null;
}

/** Push-log keys: a needs-you push or reminder named the card (`pinged:`), its follow-up was handled (`closed:`). */
export const pingedKey = (requestId: string): string => `pinged:${requestId}`;
export const closedKey = (requestId: string): string => `closed:${requestId}`;

const CLOSER_WORDS: Readonly<Record<Closer, string>> = {
  app: "answered in the app",
  slack: "answered from Slack",
  telegram: "answered from Telegram",
  away: "declined while you were away",
  rule: "answered by a rule you saved",
  terminal: "answered from the terminal",
};

/**
 * How `requestId` stopped waiting, from the thread's chat view: answered (resolved with a decision
 * or a question's answers), stale (its run ended with it open, a Stop's `cancel`, a restart or a
 * session that closed it, expired), or null while it still waits or the chat doesn't list it.
 * `answeredFrom`: who answered, when the caller knows (closers.mjs reads it); null when nobody says.
 */
export function requestClosure(
  chat: Pick<ThreadChatView, "requests" | "pending"> | null,
  requestId: string,
  options: { readonly answeredFrom?: Closer | null } = {},
): Omit<RequestClosed, "threadId"> | null {
  if ([...(chat?.pending?.approvals ?? []), ...(chat?.pending?.questions ?? [])].some((open) => open.requestId === requestId)) return null;
  const request = chat?.requests?.find((candidate) => candidate.id === requestId) ?? null;
  const stale = (how: string) => ({ kind: "stale-request" as const, requestId, answeredFrom: null, how });
  // Not in the chat's window (or no chat): no telling, so nothing is said yet.
  if (request === null) return null;
  if (request.status === "pending" && request.leftOpen !== true) return null;
  if (request.leftOpen === true) return stale(request.interruption ?? "run-ended");
  if (request.interruption) return stale(request.interruption);
  if (request.decision === "cancel") return stale("cancel");
  if (request.status === "cancelled" || request.status === "expired") return stale(request.status);
  return { kind: "request-answered", requestId, answeredFrom: options.answeredFrom ?? null, how: null };
}

/** Whether `surface` is the one that answered it: that surface already knows and stays quiet. */
export const answeredHere = (event: Pick<RequestClosed, "kind" | "answeredFrom">, surface: AnsweringSurface | "push"): boolean => event.kind === "request-answered" && event.answeredFrom === surface;

/** "answered from Slack", "declined while you were away", "answered", "that request is no longer waiting". Never a chat's internals. */
export function closedPhrase(event: Pick<RequestClosed, "kind" | "answeredFrom">): string {
  if (event.kind === "stale-request") return "that request is no longer waiting";
  return (event.answeredFrom !== null && CLOSER_WORDS[event.answeredFrom]) || "answered";
}

const upperFirst = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** One closed card, for the replacement push: the Bot, the chat its ping opened, the event. */
export interface ClosedPushItem {
  readonly slug: string;
  readonly name: string;
  readonly chat?: string | null;
  readonly event: Pick<RequestClosed, "kind" | "answeredFrom">;
}

/**
 * The ntfy follow-up of a needs-you push: low priority (no sound on the phone), the Bot's name and
 * the phrase. Title-only sends no title field, as composePush does: "Chief of Staff: answered in the app".
 */
export function composeClosedPush(item: ClosedPushItem, options: { readonly privacy: PushPrivacy; readonly clickOrigin: string | null }): NtfyMessage {
  const name = plainLabel(item.name);
  const phrase = closedPhrase(item.event);
  const origin = options.clickOrigin?.replace(/\/+$/, "") ?? null;
  const click = origin === null ? null : `${origin}${botPath(item.slug, item.chat ?? null)}`;
  const tags = [item.event.kind === "stale-request" ? "hourglass" : "white_check_mark"];
  if (options.privacy === "title-only") return { title: null, message: `${name}: ${phrase}`, priority: 2, tags, click };
  return { title: name, message: upperFirst(phrase), priority: 2, tags, click };
}

/**
 * The Web Push replacement: the same tag as the Bot's needs-you push (`bot:<slug>`), so it takes
 * that notification's place without alerting again, and the badge recounted. Opens the chat, never a card.
 */
export function composeClosedWebPush(item: ClosedPushItem, options: { readonly privacy: PushPrivacy; readonly badge: number; readonly at: string }): WebPushPayload {
  const message = composeClosedPush(item, { privacy: options.privacy, clickOrigin: null });
  const path = botPath(item.slug, item.chat ?? null);
  return {
    v: 1,
    kind: "closed",
    title: message.title ?? "OpenBots",
    body: message.message,
    tag: `bot:${item.slug}`,
    path,
    badge: Math.max(0, Math.floor(options.badge)),
    at: options.at,
    renotify: false,
    name: plainLabel(item.name),
  };
}
