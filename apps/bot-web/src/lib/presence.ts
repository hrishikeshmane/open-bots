/**
 * `~/lib/presence`: this tab tells the launcher which Bot's chat it shows (docs/hld/phone-loop.md
 * §6.7; phase 2), so no push goes out about a Bot you are looking at, and a card you have seen is
 * never reminded about. `PUT /v1/presence` with this browser's launcher token (the launcher forgets
 * a report after 45 s): at once on a change of chat, and on the tab going hidden or losing focus
 * (never held back), a burst of focus events once (the trailing one), every 20 s while the chat
 * is visible (two beats inside the launcher's 45 s, so one lost report never ends "watching"), on input when the last report is 5 s old (so attention reaches the launcher well
 * before a reminder is due), and a last "not visible" as the page goes away. What it says: a random id per
 * page load, the Bot's slug (and the side chat's thread, docs/hld/side-chats.md: a tab on the home
 * chat holds back nothing about another chat), visible, focused, and how long since the last input (the launcher's
 * clock places it; this one only measures idleness). The launcher counts a card seen, for good,
 * only when a focused tab had input after the card arrived.
 *
 *   usePresenceReporter(slug, threadId?)   the pwa overlay runs it with the open chat's slug (null
 *                               elsewhere) and, in a side chat, its thread
 *   presenceBody(...)           pure: the report, for tests
 *   botChatOfPath(path, slug)   pure: the chat a path shows (home or side), else null
 */
import { chatIdOfSegment } from "@open-bots/bot-kit/bots";
import { useEffect } from "react";
import { botPath } from "../app/shell/selection";

import { readLauncherControl } from "../connection/control";
import { launcherFetch } from "../connection/launcherGate";

/** Under half the launcher's 45 s (notify/presence.mjs PRESENCE_TTL_MS): a lost report is covered by the next. */
export const PRESENCE_EVERY_MS = 20_000;

/** Input is reported at once when the last report is this old (attention, for the launcher's "seen"). */
const INPUT_REPORT_AFTER_MS = 5000;

/**
 * The last input on this page, or null: none yet. A page load is not input (security review of
 * phase 2's low item): a tab nobody has touched reports a day of idleness, so it neither holds a
 * push back nor marks a card seen until someone uses it.
 */
let lastInput: number | null = null;
let lastReportAt = 0;
let inputWatched = false;
/** The open chat's reporter, for an input that should reach the launcher now (null: no chat open). */
let onAttention: (() => void) | null = null;
function watchInput() {
  if (inputWatched || typeof window === "undefined") return;
  inputWatched = true;
  const mark = () => {
    lastInput = Date.now();
    if (Date.now() - lastReportAt >= INPUT_REPORT_AFTER_MS) onAttention?.();
  };
  for (const type of ["pointerdown", "keydown", "touchstart", "wheel"]) window.addEventListener(type, mark, { capture: true, passive: true });
}

/** 24 random hex characters (one tab's id; no meaning beyond telling tabs apart). */
function randomId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** One id per page load: a reload is a new reporter (the old one's report lapses by itself). */
let loadId: string | null = null;
function clientId(): string {
  loadId ??= randomId();
  return loadId;
}

export interface PresenceBody {
  readonly clientId: string;
  readonly view: { readonly kind: "bot"; readonly slug: string; readonly threadId?: string } | null;
  readonly visible: boolean;
  readonly focused: boolean;
  readonly idleMs: number;
}

/** How long since the last input; a day (the most a report says) when there was none on this page. */
export function idleSince(last: number | null, now: number): number {
  return last === null ? 86_400_000 : Math.max(0, now - last);
}

export function presenceBody(input: {
  readonly clientId: string;
  readonly slug: string | null;
  /** A side chat's thread; absent or null for the Bot's home chat. */
  readonly threadId?: string | null;
  readonly visible: boolean;
  readonly focused: boolean;
  readonly idleMs: number;
}): PresenceBody {
  const view = input.slug === null ? null : input.threadId ? { kind: "bot" as const, slug: input.slug, threadId: input.threadId } : { kind: "bot" as const, slug: input.slug };
  return { clientId: input.clientId, view, visible: input.visible, focused: input.focused, idleMs: Math.max(0, Math.min(86_400_000, Math.round(input.idleMs))) };
}

function report(slug: string | null, threadId: string | null, options: { readonly gone?: boolean } = {}): void {
  const control = readLauncherControl();
  if (control === null) return;
  lastReportAt = Date.now();
  const body = presenceBody({
    clientId: clientId(),
    slug,
    threadId,
    visible: options.gone ? false : document.visibilityState === "visible",
    focused: options.gone ? false : document.hasFocus(),
    idleMs: idleSince(lastInput, Date.now()),
  });
  void launcherFetch(control)(`${control.url}/v1/presence`, {
    method: "PUT",
    headers: { authorization: `Bearer ${control.token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
    // No `cache` mode: "no-store" skips Chrome's CORS preflight cache, so every report sent an OPTIONS too.
    // The last report as the page goes away must still leave.
    keepalive: options.gone === true,
  })
    // Its answer is never read, so it is let go: an unread body keeps the request's loader and
    // stream alive in the tab (the soak counted 148 left open after 40 minutes, one per report).
    .then((response) => response.body?.cancel())
    .catch(() => undefined);
}

/** `/bots/<slug>` (the home chat) or `/bots/<slug>/chats/<thread>` (a side chat), else null. */
export function botChatOfPath(pathname: string, slug: string): { readonly slug: string; readonly threadId: string | null } | null {
  const path = pathname.replace(/\/+$/, "");
  const home = botPath(slug);
  if (path === home) return { slug, threadId: null };
  const side = /^\/chats\/([^/]+)$/.exec(path.slice(home.length));
  if (!path.startsWith(`${home}/`) || side === null) return null;
  try {
    return { slug, threadId: chatIdOfSegment(decodeURIComponent(side[1]!)) };
  } catch {
    return null;
  }
}

/** Reports the open chat (`slug` and a side chat's `threadId`; null on any other screen) while this tab lives. */
export function usePresenceReporter(slug: string | null, threadId: string | null = null): void {
  useEffect(() => {
    watchInput();
    let trailing: number | null = null;
    const now = () => {
      if (trailing !== null) window.clearTimeout(trailing);
      trailing = null;
      report(slug, threadId);
    };
    // Going hidden or losing focus is sent at once, never held back (it ends watching); a burst of
    // other changes (focus coming back) is sent once, after it settles.
    const changed = (event: Event) => {
      if (document.visibilityState !== "visible" || event.type === "blur") return now();
      if (trailing !== null) window.clearTimeout(trailing);
      trailing = window.setTimeout(now, 300);
    };
    report(slug, threadId);
    onAttention = slug === null ? null : () => report(slug, threadId);
    const timer = window.setInterval(() => {
      if (slug !== null && document.visibilityState === "visible") report(slug, threadId);
    }, PRESENCE_EVERY_MS);
    const gone = () => report(slug, threadId, { gone: true });
    document.addEventListener("visibilitychange", changed);
    window.addEventListener("focus", changed);
    window.addEventListener("blur", changed);
    window.addEventListener("pagehide", gone);
    return () => {
      window.clearInterval(timer);
      if (trailing !== null) window.clearTimeout(trailing);
      onAttention = null;
      document.removeEventListener("visibilitychange", changed);
      window.removeEventListener("focus", changed);
      window.removeEventListener("blur", changed);
      window.removeEventListener("pagehide", gone);
    };
  }, [slug, threadId]);
}
