/**
 * `~/lib/desktop`: the bridge to the OpenBots desktop app (apps/desktop), `null` in a browser.
 *
 *   desktop                         the preload's `window.openbotsDesktop`, or null
 *   desktopNotices(memory, rows, watching)
 *                                   the roster's changes as native notices: "Ana is done" (silent),
 *                                   "Ana needs you" (a sound), "Ana failed"; the first sighting is a
 *                                   baseline and the Bot you are looking at is never announced
 *   sendFromDesktop(slug, text)     a quick ask or a notification's reply into the Bot's home chat
 *   providerSignIn(provider, bridge) Terminal running `claude auth login` or `codex login` in the
 *                                   desktop app, the command to copy elsewhere
 *
 * The rules are the roster announcer's (bot-kit `nextRosterAnnouncement`), so a screen reader, the
 * sidebar and a notification agree on what changed.
 */
import { nextRosterAnnouncement, type RosterAnnouncementMemory, type RosterRow, type RosterStatus } from "@open-bots/bot-kit/roster";
import { randomUUID } from "@open-bots/bot-ui/lib/utils";
import type { ThreadId } from "@open-bots/t3-adapter";

import { t3 } from "../connection/client";
import { lastBotRecord } from "./bots/directory";
import { runCommand } from "./commands";

/** What the web app tells the desktop app (its tray, Dock badge and notices read it). */
export interface DesktopReport {
  readonly connection: "no-server" | "no-control" | "loading" | "ready" | "error";
  /** The Bot whose chat is on screen, or null. */
  readonly openSlug: string | null;
  /** The window is in front and visible: the open chat's notices clear and it gets none. */
  readonly watching: boolean;
  readonly bots: ReadonlyArray<{ readonly slug: string; readonly name: string; readonly status: RosterStatus; readonly unread: boolean; readonly primary: boolean }>;
}

export interface DesktopNotice {
  readonly slug: string;
  readonly kind: "done" | "needs-you" | "failed";
  readonly title: string;
  readonly body: string;
}

export type DesktopSendResult = { readonly ok: true } | { readonly ok: false; readonly error: string };

export interface DesktopBridge {
  readonly version: 1;
  readonly platform: string;
  /** "popout": a chat in its own window; only the main window reports and notifies. */
  readonly role: "main" | "popout";
  report(state: DesktopReport): void;
  notify(notice: DesktopNotice): void;
  popOut(path: string): void;
  onNavigate(callback: (path: string) => void): () => void;
  onSend(callback: (request: { readonly slug: string; readonly text: string }) => Promise<DesktopSendResult>): () => void;
  /** Opens Terminal running `claude auth login`, the owner's own login the Bots use. Absent before desktop builds had it. */
  signInToClaude?(): void;
  /** Opens Terminal running `codex login` into the Codex Bots' home. Absent before desktop builds had it. */
  signInToCodex?(): void;
  /** Starts OpenBots if it isn't running, then signs this window in again (the stopped-server banner's Start). */
  retry?(): void;
}

export const desktop: DesktopBridge | null =
  typeof window === "undefined" ? null : ((window as Window & { readonly openbotsDesktop?: DesktopBridge }).openbotsDesktop ?? null);

/** How this page gets the Bots signed in: the desktop app opens Terminal, anywhere else the owner copies the command. */
export type ProviderSignIn = { readonly kind: "terminal"; readonly open: () => void } | { readonly kind: "copy" };
export type SignInProvider = "claude" | "codex";

export function providerSignIn(provider: SignInProvider, bridge: DesktopBridge | null = desktop): ProviderSignIn {
  const open = provider === "claude" ? bridge?.signInToClaude : bridge?.signInToCodex;
  if (bridge === null || open === undefined) return { kind: "copy" };
  return { kind: "terminal", open: () => open.call(bridge) };
}

export const claudeSignIn = (bridge: DesktopBridge | null = desktop): ProviderSignIn => providerSignIn("claude", bridge);

type NoticeRow = Pick<RosterRow, "slug" | "name" | "status" | "pendingRequestId" | "handoffWaiting">;

const KIND: Partial<Record<RosterStatus, DesktopNotice["kind"]>> = { "needs-you": "needs-you", error: "failed" };

const BODY: Record<DesktopNotice["kind"], string> = {
  done: "Its reply is ready.",
  "needs-you": "It's waiting for your answer.",
  failed: "Open the chat to see what happened.",
};

/**
 * The notices since `memory` (null: the first look, nothing announced). `watchingSlug` is the Bot
 * whose chat is in front of you: its chat says what changed, so it gets no notice.
 */
export function desktopNotices(
  memory: RosterAnnouncementMemory | null,
  rows: ReadonlyArray<NoticeRow>,
  watchingSlug: string | null,
): { readonly memory: RosterAnnouncementMemory; readonly notices: ReadonlyArray<DesktopNotice> } {
  const next = nextRosterAnnouncement(memory, rows, watchingSlug).memory;
  const notices = rows.flatMap((row): ReadonlyArray<DesktopNotice> => {
    // One row at a time through the announcer's rule: its words, per Bot.
    const said = nextRosterAnnouncement(memory, [row], watchingSlug).announcement;
    if (said === null) return [];
    const kind = KIND[row.status] ?? "done";
    return [{ slug: row.slug, kind, title: said, body: BODY[kind] }];
  });
  return { memory: next, notices };
}

/** Sends `text` into the Bot's home chat, as its composer would (queued after a running turn). */
export async function sendFromDesktop(slug: string, text: string): Promise<DesktopSendResult> {
  const known = lastBotRecord(slug);
  // The state's home chat first: the shell's pinned row can lag behind it.
  const threadId = known?.record.state?.homeThreadId ?? known?.record.homeThread?.id ?? null;
  if (known === null || threadId === null) return { ok: false, error: "Open this Bot's chat once first." };
  const result = await runCommand(t3.thread.send, { environmentId: known.environmentId, threadId: threadId as ThreadId, text, messageId: randomUUID() });
  return result.ok ? { ok: true } : { ok: false, error: result.error };
}
