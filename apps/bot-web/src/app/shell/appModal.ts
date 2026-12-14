/**
 * Route modals (T3 #24847, research 29 WP6): Settings, a Bot's or a room's settings, and the Bot
 * and room tasks (New Bot, Import, Export, New room) open as a large modal over the page that
 * opened it. A route says it is one with `staticData: { modal: { behind } }`
 * (below); the shell keeps the page that opened it mounted behind it (AppShell) and Esc, the X, the
 * backdrop or Back lands on it again. After T3's `sidebar/mainAppLocation.ts`, which we can't
 * import: the last page that wasn't a modal is remembered on every resolved navigation, with its
 * history index, so closing steps back to that entry (Back and Forward stay a plain history)
 * instead of pushing a copy of it. Opened cold (a deep link, a reload, a push), there is nothing to
 * go back to: the modal's own `behind` page (Settings: Home; a Bot's settings: its chat) sits
 * behind it and is where closing lands.
 */
import type { AnyRouter } from "@tanstack/react-router";

/** A page by its route: the full path ("/bots/$slug") and its params. */
export interface PageRef {
  readonly path: string;
  readonly params: Readonly<Record<string, string>>;
  /** Its address when the params alone don't spell it (a route whose `params.stringify` changes them). */
  readonly pathname?: string;
}

export interface AppModalRoute {
  /** The page behind the modal when it is opened cold, from the modal's own params. */
  readonly behind: (params: Readonly<Record<string, string>>) => PageRef;
}

declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    /** This route opens as a modal over the page that opened it (app/shell/appModal.ts). */
    readonly modal?: AppModalRoute;
  }
}

/** The modal a matched route is, or null (a page). */
export function appModalOf(match: { readonly staticData?: { readonly modal?: AppModalRoute } } | undefined): AppModalRoute | null {
  return match?.staticData?.modal ?? null;
}

/** A route path with its params filled in: ("/bots/$slug", { slug: "ana" }) → "/bots/ana". */
export function pathnameOf(page: PageRef): string {
  if (page.pathname !== undefined) return page.pathname;
  return page.path.replace(/\$([A-Za-z0-9_]+)/g, (_whole, name: string) => encodeURIComponent(page.params[name] ?? ""));
}

export interface ModalReturn {
  readonly href: string;
  /** Its entry's history index (TanStack's `__TSR_index`), null when unknown. */
  readonly index: number | null;
}

export type CloseStep = { readonly kind: "back"; readonly delta: number } | { readonly kind: "navigate"; readonly href: string };

/**
 * How closing gets back: step back through history to the page that opened the modal while it is
 * behind this entry, else replace this entry with it (or, opened cold, the modal's behind page).
 */
export function closeStep(back: ModalReturn | null, currentIndex: number | null, coldHref = "/"): CloseStep {
  if (back !== null && back.index !== null && currentIndex !== null && back.index < currentIndex) return { kind: "back", delta: back.index - currentIndex };
  return { kind: "navigate", href: back?.href ?? coldHref };
}

let modalReturn: ModalReturn | null = null;

/** The current entry's history index (TanStack's `__TSR_index`), null when unknown. */
export function historyIndex(router: AnyRouter): number | null {
  const index = (router.history.location.state as { __TSR_index?: unknown } | undefined)?.__TSR_index;
  return typeof index === "number" ? index : null;
}

const leafOf = (router: AnyRouter) => router.state.matches.at(-1) as { readonly staticData?: { readonly modal?: AppModalRoute }; readonly params?: Record<string, string> } | undefined;

/** Remembers where a modal leads back to (started once by the shell). */
export function startModalReturnTracking(router: AnyRouter): () => void {
  const record = () => {
    if (appModalOf(leafOf(router)) !== null) return;
    modalReturn = { href: router.state.location.href, index: historyIndex(router) };
  };
  record();
  return router.subscribe("onResolved", record);
}

/** Leaves the open modal for the page that opened it. */
export function closeAppModal(router: AnyRouter): void {
  const leaf = leafOf(router);
  const modal = appModalOf(leaf);
  const cold = modal === null ? "/" : pathnameOf(modal.behind(leaf?.params ?? {}));
  const step = closeStep(modalReturn, historyIndex(router), cold);
  if (step.kind === "back") router.history.go(step.delta);
  else void router.navigate({ href: step.href, replace: true });
}

/**
 * What may hold a close of the open modal (Esc, the X, the backdrop) before it starts to close: a
 * page with unsaved edits asks first (features/bots/UnsavedGuard). Returns false to hold it.
 */
let closeGuard: (() => boolean) | null = null;

/** Sets the open modal's close guard (null: none); returns the unset. */
export function setModalCloseGuard(guard: () => boolean): () => void {
  closeGuard = guard;
  return () => {
    if (closeGuard === guard) closeGuard = null;
  };
}

/** Whether the open modal may close now (its guard, if any, says so). */
export function modalMayClose(): boolean {
  return closeGuard?.() ?? true;
}

/** Tests only. */
export function resetModalReturn(): void {
  modalReturn = null;
}
