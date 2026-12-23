/**
 * What a person types for a chat that is still on its way. The address changes when they press the
 * row (or ⌘1…9, ⌃Tab, the palette), the chat they left stays painted until the next one is drawn
 * (AppShell), and that one's message box can still say "Loading…": a tenth of a second on a fast
 * computer, seconds on a slow one. Those keys are the next chat's: they never edit, send or answer
 * anything in the chat on its way out, and its message box has them as soon as it opens. Enter
 * sends nothing meanwhile (nobody has seen those words in a box yet); it is a line break if more follows.
 */
import type { AnyRouter } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";

import { registry } from "../../features";
import { composerField, isTypingTarget, typeInto, typesCharacter } from "./composerFocus";

/** Words typed for a chat whose message box isn't open yet, by chat. */
const held = new Map<string, string>();
/** The chat the main pane shows (`chatKeyOf`), or null on any other page. */
let shownChat: string | null = null;
let stopWaiting = () => {};
/** Keys that would act in the page being left, besides the characters. */
const LEAVING_KEYS: ReadonlySet<string> = new Set(["Enter", " ", "Backspace", "Delete", "ArrowUp", "ArrowDown"]);

/** A chat's page as one string, or null for a page with no message box (Home, a list, a modal). */
export function chatKeyOf(page: { readonly path: string; readonly params: Readonly<Record<string, string>> }): string | null {
  if (page.path === "/" || !registry.mainHosts.some((host) => host.path === page.path)) return null;
  return JSON.stringify([page.path, ...Object.entries(page.params).sort(([a], [b]) => (a < b ? -1 : 1))]);
}

/** The chat the address names. The router's own state follows it only once the page has loaded. */
function chatOfAddress(router: AnyRouter): string | null {
  const { foundRoute, routeParams } = router.getMatchedRoutes(router.history.location.pathname);
  if (foundRoute === undefined) return null;
  const parse = (foundRoute.options as { params?: { parse?: (raw: Record<string, string>) => Record<string, string> } }).params?.parse;
  const raw = { ...routeParams } as Record<string, string>;
  return chatKeyOf({ path: foundRoute.fullPath, params: parse === undefined ? raw : { ...raw, ...parse(raw) } });
}

function hold(chat: string, text: string): void {
  if (text === "") held.delete(chat);
  else held.set(chat, text);
  if (chat === shownChat) deliverWhenOpen(chat);
}

/** Puts a chat's held words after what its message box holds, as soon as the box takes text. */
function deliverWhenOpen(chat: string): void {
  stopWaiting();
  const pane = document.querySelector('[data-testid="main-pane"]');
  const observer = new MutationObserver(() => attempt());
  stopWaiting = () => observer.disconnect();
  const attempt = () => {
    const field = composerField();
    if (field === null || field.disabled) return;
    stopWaiting();
    const words = (held.get(chat) ?? "").replace(/\n+$/u, "");
    held.delete(chat);
    if (words === "") return;
    // They are typing (a touch screen with a keyboard included, where opening a chat alone takes no focus): the next key is the box's.
    if (typesAhead(document.activeElement)) field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
    typeInto(field, words);
  };
  observer.observe(pane ?? document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["disabled"] });
  attempt();
}

/** A key as an edit of a chat's held words; false for a key that edits nothing. */
function holdKey(chat: string, event: KeyboardEvent): boolean {
  const words = held.get(chat) ?? "";
  if (event.key === "Enter" || event.key === "Backspace" || event.key === " ") {
    if (words === "") return false;
    hold(chat, event.key === "Backspace" ? words.replace(event.altKey || event.ctrlKey || event.metaKey ? /\S*\s*$/u : /.$/su, "") : `${words}${event.key === "Enter" ? "\n" : " "}`);
    return true;
  }
  if (!typesCharacter(event)) return false;
  hold(chat, `${words}${event.key}`);
  return true;
}

/** Whether a key pressed there can be the start of a message: not in a field (the palette, the panel), a dialog or a menu, which keep theirs. */
export const typesAhead = (target: EventTarget | null): boolean => !isTypingTarget(target) && !(target instanceof Element && target.closest("[role=dialog], [role=menu]") !== null);

/** The shown chat while its message box is still loading (never one shut for a reason: archived, offline). */
export function openingChat(): string | null {
  if (shownChat === null) return null;
  const field = composerField();
  const loading = field === null ? document.querySelector('[data-testid="main-pane"] :is([data-testid="chat-loading"], [data-testid="room-loading"])') !== null : field.disabled && field.dataset.loading !== undefined;
  return loading ? shownChat : null;
}

/** Whether words are already held for it: a letter then goes on with them, and starts no shortcut ("loading" ends in a g). */
export const isTypingAhead = (chat: string | null): chat is string => chat !== null && held.has(chat);

/** A key pressed on the page while the shown chat's box is still loading (after `before`, the keys of a sequence that came to nothing). */
export function typeAheadOf(chat: string, before: string, event: KeyboardEvent): boolean {
  if (before !== "") hold(chat, `${held.get(chat) ?? ""}${before}`);
  return holdKey(chat, event);
}

/** Holds what is typed between a chat's address and its page, and hands it over (AppShell calls it once). `arrived`: the shown page is the router's. */
export function useTypedAhead(router: AnyRouter, shown: { readonly path: string; readonly params: Readonly<Record<string, string>> }, arrived: boolean): void {
  const chat = useMemo(() => chatKeyOf(shown), [shown]);
  const settled = useRef(arrived);
  useLayoutEffect(() => {
    settled.current = arrived;
  }, [arrived]);
  useLayoutEffect(() => {
    shownChat = chat;
    if (chat !== null && held.has(chat)) deliverWhenOpen(chat);
    return () => {
      stopWaiting();
      shownChat = null;
    };
  }, [chat]);

  useEffect(() => {
    let addressed = chatOfAddress(router);
    const unsubscribe = router.history.subscribe(({ action }: { readonly action: { readonly type: string } }) => {
      const before = addressed;
      addressed = chatOfAddress(router);
      // An address that only leads to the chat's own (a side chat's link that is the home chat): its words go along.
      if (action.type !== "REPLACE" || before === null || addressed === null || before === addressed || !held.has(before)) return;
      const words = `${held.get(addressed) ?? ""}${held.get(before)}`;
      held.delete(before);
      hold(addressed, words);
    });
    /** The chat on its way, while another page is still painted. */
    const coming = (): string | null => {
      if (addressed === shownChat) return null;
      // Nothing is on its way once the router has this address and its page is shown: a box never stays shut.
      const { status, resolvedLocation } = router.state;
      return settled.current && status === "idle" && resolvedLocation?.pathname === router.history.location.pathname ? null : addressed;
    };
    const inPane = (target: EventTarget | null) => target === document.body || (target instanceof Element && target.closest('[data-testid="main-pane"]') !== null);
    const take = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    // On window, in the capture phase: before the leaving chat's message box, its cards' letter keys
    // (they listen on document) and the app's shortcuts.
    const onKeyDown = (event: KeyboardEvent) => {
      const next = coming();
      if (next === null || event.isComposing || event.keyCode === 229) return;
      const { target } = event;
      const leaving = inPane(target);
      if (!leaving && !typesAhead(target)) return;
      // A space typed on in the box being left is the next message's too; elsewhere a first Space scrolls or presses.
      if (event.key === " " && !held.has(next) && leaving && isTypingTarget(target)) {
        hold(next, " ");
        return take(event);
      }
      // Enter sends, Space presses, ⌫ and ↑ change the draft: none of it in the leaving page.
      if (holdKey(next, event) || (leaving && target !== document.body && LEAVING_KEYS.has(event.key))) take(event);
    };
    // What no plain key brings: ⌥ letters, an emoji picker, a paste.
    const onBeforeInput = (event: InputEvent) => {
      const next = coming();
      if (next === null || !event.cancelable || !inPane(event.target)) return;
      take(event);
      if (event.data) hold(next, `${held.get(next) ?? ""}${event.data}`);
    };
    const onPaste = (event: ClipboardEvent) => {
      const next = coming() ?? openingChat();
      if (next === null || !(inPane(event.target) || typesAhead(event.target))) return;
      take(event);
      const text = event.clipboardData?.getData("text/plain") ?? "";
      if (text !== "") hold(next, `${held.get(next) ?? ""}${text}`);
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("beforeinput", onBeforeInput, true);
    window.addEventListener("paste", onPaste, true);
    return () => {
      unsubscribe();
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("beforeinput", onBeforeInput, true);
      window.removeEventListener("paste", onPaste, true);
    };
  }, [router]);
}
