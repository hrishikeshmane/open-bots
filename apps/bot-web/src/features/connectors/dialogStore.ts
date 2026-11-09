/**
 * Connect apps is one place (apps-v2 §0.2): the dialog the sidebar pill opens, or `/apps` as a page
 * with the same body. Its views (the grid, Your apps, an app's detail, Add your own app, a key form,
 * the sign-in key card) are a stack with a back crumb, kept here so anything can open the dialog at
 * a view: OpenBot's first-run cards, a chat's app card, a sign-in that needs a key. While `/apps`
 * shows the body as a page, a request moves the page instead of opening the dialog over it.
 */
import { useSyncExternalStore } from "react";

export type AppsView =
  | { readonly kind: "grid" }
  | { readonly kind: "yours" }
  /** An app's detail: a card's key (`entry:gmail`, `app:<id>`, `preset:notion`). */
  | { readonly kind: "detail"; readonly key: string }
  | { readonly kind: "url"; readonly url: string }
  /** A sign-in that needs a key or credentials: the app's flow holds the fields. */
  | { readonly kind: "key"; readonly appId: string }
  /** The one-time sign-in key (Google, Microsoft); `appId`: the sign-in it goes on to; `step`: open at that step. */
  | { readonly kind: "sign-in-key"; readonly family: "google" | "microsoft"; readonly appId: string | null; readonly step?: 1 | 2 | 3 };

interface State {
  readonly open: boolean;
  readonly stack: ReadonlyArray<AppsView>;
  /** A card the grid scrolls to and rings once (`?app=` after a same-tab sign-in, a first-run card). */
  readonly focus: string | null;
  /** One quiet line over the grid ("Added Linear. It needs no sign-in."), until the next view. */
  readonly notice: string | null;
}

const GRID: AppsView = { kind: "grid" };
let state: State = { open: false, stack: [GRID], focus: null, notice: null };
let pages = 0;
const listeners = new Set<() => void>();
const set = (next: State) => {
  state = next;
  for (const listener of listeners) listener();
};

export function useAppsDialog(): State {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => state,
  );
}

/** The view on top. */
export const currentView = (value: State = state): AppsView => value.stack.at(-1) ?? GRID;

/** Opens Connect apps (the dialog, or the page's body when /apps is showing) at `view` over the grid. */
export function openConnectApps(view: AppsView = GRID, { focus = null, notice = null }: { readonly focus?: string | null; readonly notice?: string | null } = {}): void {
  const stack = view.kind === "grid" ? [GRID] : [GRID, view];
  set({ open: pages === 0 ? true : state.open, stack, focus, notice });
}

/** Shows a view on top of the current one (a card's detail, a key form). */
export function pushView(view: AppsView): void {
  const top = currentView();
  if (JSON.stringify(top) === JSON.stringify(view)) return;
  set({ ...state, open: pages === 0 ? true : state.open, stack: [...state.stack, view], notice: null });
}

/** Replaces the view on top (a key card finished: on to the next step without a back crumb to it). */
export function replaceView(view: AppsView): void {
  set({ ...state, stack: [...state.stack.slice(0, -1), view] });
}

/** The back crumb. */
export function popView(): void {
  if (state.stack.length > 1) set({ ...state, stack: state.stack.slice(0, -1), notice: null });
}

/** Closes the dialog; the next open starts at the grid. */
export function closeConnectApps(): void {
  set({ open: false, stack: [GRID], focus: null, notice: null });
}

export function setAppsDialogOpen(open: boolean): void {
  if (open) set({ ...state, open: true });
  else closeConnectApps();
}

export const clearFocus = () => {
  if (state.focus !== null) set({ ...state, focus: null });
};

/** The /apps page shows the body itself while mounted: requests move it, no dialog opens over it. */
export function mountAppsPage(): () => void {
  pages += 1;
  if (state.open) set({ ...state, open: false });
  return () => {
    pages -= 1;
  };
}
