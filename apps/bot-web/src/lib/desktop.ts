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
 *   desktopSettings(bridge)         Settings › General's Desktop app rows (Open at login, Quick ask),
 *                                   or null in a browser or a desktop build from before them
 *   acceleratorFromKeys(press, platform) / acceleratorCaps(accelerator, platform)
 *                                   a pressed shortcut as the app's accelerator, and back as key caps
 *   followPalette(bridge)           the window's background follows the page's canvas colour, and the
 *                                   app's own pages follow Settings › Motion
 *
 * The rules are the roster announcer's (bot-kit `nextRosterAnnouncement`), so a screen reader, the
 * sidebar and a notification agree on what changed.
 */
import { nextRosterAnnouncement, type RosterAnnouncementMemory, type RosterRow, type RosterStatus } from "@open-bots/bot-kit/roster";
import { randomUUID } from "@open-bots/bot-ui/lib/utils";
import type { ThreadId } from "@open-bots/t3-adapter";

import { t3 } from "../connection/client";
import { lastBotRecord } from "./bots/directory";
import { modelPickLanded } from "./bots/pickHolds";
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
  /** Settings' Desktop app rows (apps/desktop preload). Absent before desktop builds had them. */
  getOpenAtLogin?(): Promise<{ readonly supported: boolean; readonly on: boolean }>;
  setOpenAtLogin?(on: boolean): Promise<OpenAtLoginResult>;
  getQuickAsk?(): Promise<{ readonly accelerator: string; readonly registered: boolean; readonly defaultAccelerator: string }>;
  setQuickAsk?(accelerator: string): Promise<QuickAskResult>;
  /** "#rrggbb": the window's own background (behind the page while it loads or resizes). */
  setWindowBackground?(colour: string): void;
  /** Settings › Motion › Reduced: the app's own pages (startup, setup, Quick ask) follow it. */
  setReducedMotion?(reduced: boolean): void;
}

export type OpenAtLoginResult = { readonly ok: true; readonly on: boolean } | { readonly ok: false; readonly on: boolean; readonly error: string };
/** `accelerator` on a refusal is the shortcut still in place. */
export type QuickAskResult = { readonly ok: true; readonly accelerator: string } | { readonly ok: false; readonly reason: "invalid" | "taken"; readonly accelerator: string };

export interface DesktopSettingsBridge {
  readonly platform: string;
  getOpenAtLogin(): Promise<{ readonly supported: boolean; readonly on: boolean }>;
  setOpenAtLogin(on: boolean): Promise<OpenAtLoginResult>;
  getQuickAsk(): Promise<{ readonly accelerator: string; readonly registered: boolean; readonly defaultAccelerator: string }>;
  setQuickAsk(accelerator: string): Promise<QuickAskResult>;
}

/** The main window's settings bridge, or null (a browser, a popped-out chat, or an older desktop build). */
export function desktopSettings(bridge: DesktopBridge | null = desktop): DesktopSettingsBridge | null {
  if (bridge === null || bridge.role !== "main") return null;
  const { getOpenAtLogin, setOpenAtLogin, getQuickAsk, setQuickAsk } = bridge;
  if (!getOpenAtLogin || !setOpenAtLogin || !getQuickAsk || !setQuickAsk) return null;
  return {
    platform: bridge.platform,
    getOpenAtLogin: () => getOpenAtLogin.call(bridge),
    setOpenAtLogin: (on) => setOpenAtLogin.call(bridge, on),
    getQuickAsk: () => getQuickAsk.call(bridge),
    setQuickAsk: (accelerator) => setQuickAsk.call(bridge, accelerator),
  };
}

// ---------------------------------------------------------------- the Quick ask shortcut

/** A key press, as a KeyboardEvent has it. */
export interface KeyPress {
  readonly code: string;
  readonly key: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}

/** The punctuation the app accepts, by `KeyboardEvent.code` (the key's place, whatever the layout prints on it). */
const PUNCTUATION: Readonly<Record<string, string>> = { Slash: "/", Period: ".", Comma: ",", Semicolon: ";", Quote: "'", BracketLeft: "[", BracketRight: "]", Minus: "-", Equal: "=", Backquote: "`" };
const MODIFIER_CODES = new Set(["MetaLeft", "MetaRight", "ControlLeft", "ControlRight", "AltLeft", "AltRight", "ShiftLeft", "ShiftRight", "OSLeft", "OSRight"]);

export type KeysResult = { readonly kind: "accelerator"; readonly accelerator: string } | { readonly kind: "partial" } | { readonly kind: "refused"; readonly reason: string };

/**
 * The accelerator a key press makes ("Alt+Shift+Space", "CmdOrCtrl+Shift+K"), in the grammar the
 * desktop app accepts (the app checks it again: this only decides what to send). ⌘ on a Mac and
 * Ctrl elsewhere are CmdOrCtrl. A press of modifiers alone is partial; a key with no modifier, or
 * only Shift, would take a letter away from typing, so it is refused.
 */
export function acceleratorFromKeys(press: KeyPress, platform: string): KeysResult {
  if (MODIFIER_CODES.has(press.code)) return { kind: "partial" };
  const key = /^Key[A-Z]$/.test(press.code)
    ? press.code.slice(3)
    : /^Digit[0-9]$/.test(press.code)
      ? press.code.slice(5)
      : /^F([1-9]|1[0-2])$/.test(press.code)
        ? press.code
        : press.code === "Space"
          ? "Space"
          : (PUNCTUATION[press.code] ?? null);
  if (key === null) return { kind: "refused", reason: "That key can't be a shortcut. Use a letter, a number, Space or F1 to F12." };
  const mac = platform === "darwin";
  const parts: Array<string> = [];
  if (mac ? press.metaKey : press.ctrlKey) parts.push("CmdOrCtrl");
  if (mac && press.ctrlKey) parts.push("Control");
  if (!mac && press.metaKey) parts.push("Super");
  if (press.altKey) parts.push("Alt");
  if (press.shiftKey) parts.push("Shift");
  if (parts.length === 0 || (parts.length === 1 && parts[0] === "Shift")) return { kind: "refused", reason: mac ? "Hold ⌘, ⌃ or ⌥ with the key." : "Hold Ctrl, Alt or Super with the key." };
  return { kind: "accelerator", accelerator: [...parts, key].join("+") };
}

const MAC_CAPS: Readonly<Record<string, string>> = { CmdOrCtrl: "⌘", CommandOrControl: "⌘", Command: "⌘", Cmd: "⌘", Control: "⌃", Ctrl: "⌃", Alt: "⌥", Option: "⌥", Shift: "⇧", Super: "⌘", Meta: "⌘" };
const OTHER_CAPS: Readonly<Record<string, string>> = { CmdOrCtrl: "Ctrl", CommandOrControl: "Ctrl", Control: "Ctrl", Ctrl: "Ctrl", Alt: "Alt", Option: "Alt", Shift: "Shift", Super: "Super", Meta: "Super", Command: "Super", Cmd: "Super" };

/** An accelerator as key caps: "Alt+Shift+Space" is ⌥ ⇧ Space on a Mac, Alt Shift Space elsewhere. */
export function acceleratorCaps(accelerator: string, platform: string): ReadonlyArray<string> {
  const caps = platform === "darwin" ? MAC_CAPS : OTHER_CAPS;
  return accelerator.split("+").filter(Boolean).map((part) => caps[part] ?? part);
}

// ---------------------------------------------------------------- the window's background

/** "#rrggbb" from a computed CSS colour ("rgb(18, 18, 18)", "rgba(…, 1)", "#121212"); null for anything else or see-through. */
export function hexColour(value: string): string | null {
  const text = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(text)) return text;
  const match = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(text);
  if (match === null) return null;
  const alpha = match[4] === undefined ? 1 : match[4].endsWith("%") ? Number(match[4].slice(0, -1)) / 100 : Number(match[4]);
  if (alpha < 1) return null;
  const channels = match.slice(1, 4).map(Number);
  if (channels.some((channel) => channel > 255)) return null;
  return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Keeps the desktop window's own background on the page's canvas (light, dark, and any palette the
 * theme sets), so a resize or a reload never flashes the OS's colour. Watches `<html>`'s class and
 * data attributes, where the theme lives. Returns a stop function; nothing in a browser.
 */
export function followPalette(bridge: DesktopBridge | null = desktop, doc: Document | null = typeof document === "undefined" ? null : document): () => void {
  const set = bridge?.setWindowBackground;
  if (bridge === null || set === undefined || doc === null || doc.body === null) return () => undefined;
  let sent: string | null = null;
  const sync = () => {
    const colour = hexColour(doc.defaultView?.getComputedStyle(doc.body).backgroundColor ?? "");
    if (colour === null || colour === sent) return;
    sent = colour;
    set.call(bridge, colour);
  };
  sync();
  // Settings › Motion › Reduced is `<html data-motion="reduced">` (bot-web prefs); "System" leaves the app's pages on the system's own setting.
  let motion: boolean | null = null;
  const syncMotion = () => {
    const reduced = doc.documentElement.dataset?.motion === "reduced";
    if (reduced === motion) return;
    motion = reduced;
    bridge.setReducedMotion?.(reduced);
  };
  syncMotion();
  const observer = new MutationObserver(() => {
    sync();
    syncMotion();
  });
  observer.observe(doc.documentElement, { attributes: true, attributeFilter: ["class", "data-palette", "data-motion", "style"] });
  return () => observer.disconnect();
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
  // On the model its pill names: a pick on its way lands first.
  await modelPickLanded(known.environmentId, slug);
  const result = await runCommand(t3.thread.send, { environmentId: known.environmentId, threadId: threadId as ThreadId, text, messageId: randomUUID() });
  return result.ok ? { ok: true } : { ok: false, error: result.error };
}
