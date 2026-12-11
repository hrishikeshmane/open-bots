/**
 * Keys typed after the address moved on belong to the next chat, never this one (unit shortcuts'
 * finding): the address changes 60 to 105 ms before the main pane swaps in the new chat, and a key
 * typed then landed in the previous Bot's composer and draft. While the address is another place
 * than the one this chat opened at, the composer takes no key and no text (it goes nowhere); the new
 * chat's composer takes the focus once it shows (app/shell/composerFocus).
 */
import { useEffect, useRef, type KeyboardEvent, type ReactNode, type SyntheticEvent } from "react";

/** How long an address may name another place while this chat stays on screen before it is this chat's own (a rewritten address). */
export const ADOPT_ADDRESS_MS = 600;

/**
 * Whether the address now names another chat than `ownPath`, the one this chat opened at: a Bot's or
 * a room's (a deeper page of its own stays its own; a route modal such as /settings over the chat is
 * not another chat).
 */
export function addressLeft(ownPath: string, now: string): boolean {
  if (!/^\/(bots|rooms)\//u.test(now)) return false;
  return now !== ownPath && !now.startsWith(`${ownPath.replace(/\/$/u, "")}/`);
}

export function ChatKeyGuard(props: { readonly threadId: string; readonly className?: string; readonly children: ReactNode; readonly ref?: React.Ref<HTMLDivElement> }) {
  // The address this chat opened at, taken again when the view shows another chat.
  const own = useRef<{ readonly threadId: string; readonly path: string } | null>(null);
  if (own.current === null || own.current.threadId !== props.threadId) own.current = { threadId: props.threadId, path: window.location.pathname };
  // An address that moved on while this same chat stays (a rewritten or deeper address, no swap
  // coming) becomes its own after a moment, so the composer never stays shut.
  useEffect(() => {
    const check = () => {
      const now = window.location.pathname;
      if (own.current === null || !addressLeft(own.current.path, now)) return;
      const threadId = own.current.threadId;
      window.setTimeout(() => {
        if (own.current?.threadId === threadId && window.location.pathname === now) own.current = { threadId, path: now };
      }, ADOPT_ADDRESS_MS);
    };
    const timer = window.setInterval(check, ADOPT_ADDRESS_MS / 2);
    return () => window.clearInterval(timer);
  }, []);
  const guard = (event: KeyboardEvent | SyntheticEvent) => {
    if (!addressLeft(own.current!.path, window.location.pathname)) return;
    if ("key" in event && (event.metaKey || event.ctrlKey || event.altKey || event.key.length !== 1)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <div className={props.className} onBeforeInputCapture={guard} onKeyDownCapture={guard} onPasteCapture={guard} ref={props.ref}>
      {props.children}
    </div>
  );
}
