/**
 * Web Push to an installed (or open) bot-web, sent by the launcher beside ntfy
 * (docs/hld/phone-loop.md §6). The payload is encrypted to the device by the launcher
 * (RFC 8291), so the push service never reads it, and it still says only what an ntfy push may
 * say: `composePush`'s fixed vocabulary, never message text or arguments.
 *
 *   composeWebPush(items, { privacy, badge, at })   one payload for a batch (the service worker shows it)
 *   webPushTestPayload({ at })                      "Test push: your Bots can reach this device."
 *   needsYouCount(threads)                          the badge: Bots whose home thread needs you
 *   isPushPath(path)                                the only paths a payload may open
 */
import type { AttentionInput } from "@open-bots/t3-adapter/types";

import { RESERVED_SEGMENTS } from "../domain/slug.ts";
import { deriveAttention } from "../roster/attention.ts";
import { rosterStatus } from "../roster/status.ts";
import { botPath, composePush, plainLabel, PUSH_RANK, pushShownAs, type PushItem, type PushShown } from "./compose.ts";
import type { PushPrivacy } from "./config.ts";

/** What the service worker receives (inside the encryption). At most `MAX_PAYLOAD_BYTES` as JSON. */
export interface WebPushPayload {
  readonly v: 1;
  readonly kind: "needs-you" | "reminder" | "failed" | "limit" | "paused" | "routine" | "replied" | "summary" | "test" | "remote" | "closed";
  /** ≤ 120 characters. */
  readonly title: string;
  /** ≤ 400 characters, at most 4 lines. */
  readonly body: string;
  /** One notification per Bot ("bot:<slug>"); "bots" for a batch from several, "test" for a test. */
  readonly tag: string;
  /** Where a tap opens the app: "/", "/settings", "/bots/<slug>[/chats/<thread>]" or with "?card=<request id>" (`isPushPath`). */
  readonly path: string;
  /** Bots that need you when it was sent (the app badge); null leaves the badge as it is (a test). */
  readonly badge: number | null;
  /** When the newest event of the batch happened (ISO). */
  readonly at: string;
  /** Alert again even though a notification with this tag is already shown (needs-you). */
  readonly renotify: boolean;
  /** The one Bot's display name (plain label), for "<name> is waiting on your computer"; null for several. */
  readonly name: string | null;
}

/** Push services take up to 4096 bytes per record; the encryption adds 103, so 3 KB of JSON is safe. */
export const MAX_PAYLOAD_BYTES = 3072;
const MAX_TITLE = 120;
const MAX_BODY = 400;

const KIND: Readonly<Record<PushShown, WebPushPayload["kind"]>> = {
  "needs-you": "needs-you",
  model: "needs-you",
  reminder: "reminder",
  failed: "failed",
  limit: "limit",
  paused: "paused",
  rule: "routine",
  done: "routine",
  replied: "replied",
};

/** A request id or slug as it may appear in a payload's path (what `isPushPath` accepts). */
const PATH_PART = /^[A-Za-z0-9._~-]{1,200}$/;
// A Bot's segment: its slug, or "~" and a page's word for a hand-made folder named like one (`slugSegmentOf`).
const BOT_PATH = new RegExp(String.raw`^\/bots\/([a-z0-9][a-z0-9-]{0,47}|~(?:${[...RESERVED_SEGMENTS].join("|")}))(?:\/chats\/(?![^?]*%2[eE])([A-Za-z0-9_~-][A-Za-z0-9._~%-]{0,299}))?(?:\?card=([A-Za-z0-9._~%-]{1,600}))?$`);

/** The only places a push may open: home, Settings (a test), a Bot's chat (its home chat or a side chat), at one card. Anything else is refused (the SW opens "/"). */
export function isPushPath(path: unknown): path is string {
  return typeof path === "string" && (path === "/" || path === "/settings" || BOT_PATH.test(path));
}

const cut = (text: string, max: number) => {
  const chars = Array.from(text);
  return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : text;
};

/** Bots whose home thread needs you (a pending approval, question or secret), by the roster's own rules. */
export function needsYouCount(threads: Iterable<AttentionInput>): number {
  let count = 0;
  for (const thread of threads) if (rosterStatus(deriveAttention(thread)) === "needs-you") count += 1;
  return count;
}

/**
 * One payload for a batch (the same batch ntfy gets as one push). The title and body are
 * `composePush`'s, word for word; "title-only" privacy titles it "OpenBots" with the headline as
 * the body. `badge` is the needs-you count at send time, `at` the newest event's time (ISO).
 */
export function composeWebPush(items: ReadonlyArray<PushItem>, options: { readonly privacy: PushPrivacy; readonly badge: number; readonly at: string }): WebPushPayload {
  if (items.length === 0) throw new Error("composeWebPush needs at least one item");
  // The title's count is the badge's: one needs-you count across every Bot.
  const message = composePush(items, { privacy: options.privacy, clickOrigin: null, needsYou: options.badge });
  const sorted = items.toSorted((a, b) => PUSH_RANK[pushShownAs(a)] - PUSH_RANK[pushShownAs(b)] || a.event.at - b.event.at);
  const slugs = [...new Set(sorted.map((item) => item.slug))];
  const first = sorted[0]!;
  const urgent = pushShownAs(first);
  const single = slugs.length === 1;
  let path = "/";
  if (single && PATH_PART.test(first.slug)) {
    // The chat its headline is about (the most urgent item's), at that item's card.
    const candidate = botPath(first.slug, first.chat ?? null);
    path = BOT_PATH.test(candidate) ? candidate : botPath(first.slug, null);
    if (first.event.kind === "needs-you" || first.event.kind === "reminder") {
      const card = encodeURIComponent(first.event.requestId);
      if (BOT_PATH.test(`${path}?card=${card}`)) path = `${path}?card=${card}`;
    }
  }
  const title = message.title ?? "OpenBots";
  return {
    v: 1,
    kind: single ? KIND[urgent] : "summary",
    title: cut(title, MAX_TITLE),
    body: cut(message.message.split("\n").slice(0, 4).join("\n"), MAX_BODY),
    tag: single ? `bot:${first.slug}` : "bots",
    path,
    badge: Math.max(0, Math.floor(options.badge)),
    at: options.at,
    renotify: urgent === "needs-you" || urgent === "model" || urgent === "reminder",
    name: single ? plainLabel(first.name) : null,
  };
}

/** The test push for one device (the launcher's control API sends the same, notify/control.mjs). */
export function webPushTestPayload(options: { readonly at: string }): WebPushPayload {
  return {
    v: 1,
    kind: "test",
    title: "OpenBots",
    body: "Test push: your Bots can reach this device.",
    tag: "test",
    path: "/settings",
    badge: null,
    at: options.at,
    renotify: true,
    name: null,
  };
}

/**
 * Remote access turned itself off (Funnel, a changed mapping, another login, or not verified for
 * 25 minutes): the launcher sends this (notify/control.mjs `remoteOffPayload`, a test checks they
 * agree). `words`: one of the launcher's fixed sentences, never the reason itself.
 */
export function remoteOffPayload(options: { readonly words: string; readonly at: string }): WebPushPayload {
  return {
    v: 1,
    kind: "remote",
    title: "Remote access is off",
    body: `${options.words} Your phone can't reach OpenBots until you turn it on again on your computer.`,
    tag: "remote",
    path: "/settings",
    badge: null,
    at: options.at,
    renotify: true,
    name: null,
  };
}

/** The payload as the bytes that get encrypted; throws past `MAX_PAYLOAD_BYTES` (a bug: the parts are capped). */
export function encodeWebPush(payload: WebPushPayload): Uint8Array {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  if (bytes.length > MAX_PAYLOAD_BYTES) throw new Error(`web push payload is ${bytes.length} bytes (max ${MAX_PAYLOAD_BYTES})`);
  return bytes;
}
