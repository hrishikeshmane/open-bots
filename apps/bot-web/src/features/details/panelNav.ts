/**
 * Where the Bot panel is (shell design §4): one of its three tabs, and at most one sub-page open
 * over it (a row's editor, one level deeper), plus Duplicate or Delete when one of those dialogs
 * is open. The panel, its header row (app/shell/DetailsPane `DetailsPanelHeader`) and every way
 * in (a `/bots/$slug/edit?section=` link, the palette, a Needs you row) read and write this one
 * place. A request for a Bot whose panel isn't open yet waits here: `PanelOpener` (./BotPanel)
 * opens the panel once that Bot's chat is on screen, and the panel then shows the place.
 */
import { useSyncExternalStore } from "react";

export type PanelTab = "details" | "computer" | "advanced";

/** The sub-pages, each one row's editor. */
export const PANEL_PAGES = [
  "profile",
  "instructions",
  "memory",
  "skills",
  "helpers",
  "pages",
  "permissions",
  "rules",
  "folder",
  "computer",
  "notifications",
  "voice",
  "sidebar",
  "apps",
  "chats",
  "files",
  "routines",
] as const;
export type PanelPageId = (typeof PANEL_PAGES)[number];

export type PanelDialog = "duplicate" | "delete";

export interface PanelPlace {
  readonly slug: string;
  readonly tab: PanelTab;
  readonly page: PanelPageId | null;
  readonly dialog: PanelDialog | null;
}

/** Where a panel opens unasked: Details, nothing over it. */
export const homePlace = (slug: string): PanelPlace => ({ slug, tab: "details", page: null, dialog: null });

/** The tab a sub-page belongs to (Back lands there). */
export function tabOfPage(page: PanelPageId): PanelTab {
  return page === "apps" || page === "chats" || page === "files" || page === "routines" ? "details" : "advanced";
}

/**
 * The place an old "{Name} settings" page id names (`?section=`, after lib/connectors
 * `botSettingsPageOf`): Profile, Permissions (`rules`), Apps, Computer, Routines, Helpers, Pages,
 * Skills, Notifications (`usage`), Memory, Files, Chats, Routines (the whole list: its week, zones and costs); Model is a Details row. No
 * section, or one this version doesn't know: the Advanced tab, where the settings now are.
 */
export function placeOfSection(slug: string, section: string | undefined): PanelPlace {
  const page = section === undefined ? null : SECTION_PAGE[section];
  if (page === undefined || page === null) return { slug, tab: section === "model" ? "details" : "advanced", page: null, dialog: null };
  return { slug, tab: tabOfPage(page), page, dialog: null };
}

const SECTION_PAGE: Readonly<Record<string, PanelPageId | null>> = {
  profile: "profile",
  instructions: "instructions",
  rules: "permissions",
  permissions: "permissions",
  "saved-rules": "rules",
  apps: "apps",
  computer: "computer",
  routines: "routines",
  model: null,
  helpers: "helpers",
  pages: "pages",
  skills: "skills",
  usage: "notifications",
  notifications: "notifications",
  voice: "voice",
  sidebar: "sidebar",
  folder: "folder",
  memory: "memory",
  files: "files",
  chats: "chats",
};

let place: PanelPlace | null = null;
/** A Bot whose panel should open (its chat on screen first). */
let opening: string | null = null;
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Moves the panel (open or about to open) to `next`. */
export function setPanelPlace(next: PanelPlace): void {
  if (place !== null && place.slug === next.slug && place.tab === next.tab && place.page === next.page && place.dialog === next.dialog) return;
  place = next;
  notify();
}

/** Opens this Bot's panel at `next` (a deep link, "All chats…", a palette command). */
export function requestPanelPlace(next: PanelPlace): void {
  place = next;
  opening = next.slug;
  notify();
}

/** The open request was taken (the panel is open) or went stale. */
export function clearPanelOpening(): void {
  if (opening === null) return;
  opening = null;
  notify();
}

/** The panel closed: it opens on Details next time. */
export function resetPanelPlace(slug: string): void {
  if (place === null || place.slug !== slug || opening === slug) return;
  place = null;
  notify();
}

let resetTimer: ReturnType<typeof setTimeout> | null = null;
let resetSlug: string | null = null;

/** The panel unmounted: reset its place a moment later, unless it mounts again first. */
export function schedulePanelReset(slug: string): void {
  cancelPanelReset(slug);
  resetSlug = slug;
  resetTimer = setTimeout(() => {
    resetTimer = null;
    resetSlug = null;
    resetPanelPlace(slug);
  }, 0);
}

/** The panel mounted again: keep its place. */
export function cancelPanelReset(slug: string): void {
  if (resetTimer === null || resetSlug !== slug) return;
  clearTimeout(resetTimer);
  resetTimer = null;
  resetSlug = null;
}

/** Where this Bot's panel is. */
export function usePanelPlace(slug: string): PanelPlace {
  const current = useSyncExternalStore(subscribe, () => place, () => place);
  return current !== null && current.slug === slug ? current : homePlace(slug);
}

/** The Bot whose panel was asked to open, or null. */
export function usePanelOpening(): string | null {
  return useSyncExternalStore(subscribe, () => opening, () => opening);
}

/** The place now, outside React (Escape, tests). */
export const peekPanelPlace = (): PanelPlace | null => place;

/** An open editor with unsaved edits holds a leave until its owner answers (features/bots/UnsavedGuard `ask`). */
type LeaveGuard = (then: () => void) => boolean;
let leaveGuard: LeaveGuard | null = null;

/** Registers the editor on screen; returns the unregister. */
export function registerPanelLeaveGuard(guard: LeaveGuard): () => void {
  leaveGuard = guard;
  return () => {
    if (leaveGuard === guard) leaveGuard = null;
  };
}

/** Runs `then` (leave a sub-page, switch a tab, close the panel) once nothing unsaved stands in the way. */
export function leavePanel(then: () => void): void {
  if (leaveGuard === null || leaveGuard(then)) then();
}
