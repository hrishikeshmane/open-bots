/**
 * A deep link's row (./sections `settingsTarget`): once it renders, scroll it into the Settings
 * page, focus it and light it up (settings.css). Instant: Settings often opens from the keyboard
 * (the palette), and the ring is what says "here". A row can wait on the launcher's answer for as
 * long as that takes (the Sandbox fold, everything under Push), and one already drawn is pushed
 * down by what is drawn above it later. So it is looked for, then kept in view, with no time limit,
 * until the reader does something (a scroll, a tap, a key) or leaves: after that nothing moves
 * under them and their focus is not taken.
 */
import { useEffect } from "react";

const READER = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

function scrollTo(element: HTMLElement, scroller: HTMLElement): void {
  const tall = element.offsetHeight > scroller.clientHeight * 0.6;
  element.scrollIntoView({ block: tall ? "start" : "center" });
}

function light(element: HTMLElement): void {
  element.removeAttribute("data-settings-target");
  void element.offsetWidth;
  element.setAttribute("data-settings-target", "");
  const done = (event: AnimationEvent) => {
    // Its children's animations end here too.
    if (event.target !== element || event.animationName !== "settings-target") return;
    element.removeAttribute("data-settings-target");
    element.removeEventListener("animationend", done);
  };
  element.addEventListener("animationend", done);
}

/** The one reveal under way: a newer one, or Settings closing, ends it. */
let stopCurrent = () => {};

/** Find the row (waiting for it to render, and again if another element takes its place), bring it into view, light it, and keep it there; returns a stop. */
export function revealRow(row: string): () => void {
  stopCurrent();
  let landed: HTMLElement | null = null;
  const follow = new ResizeObserver(() => {
    const scroller = landed?.closest<HTMLElement>("[data-settings-scroll]") ?? null;
    if (landed !== null && scroller !== null) scrollTo(landed, scroller);
  });
  const look = () => {
    const element = document.getElementById(row);
    const scroller = element?.closest<HTMLElement>("[data-settings-scroll]") ?? null;
    if (element === null || scroller === null || element === landed) return;
    landed = element;
    follow.disconnect();
    scrollTo(element, scroller);
    element.focus({ preventScroll: true });
    light(element);
    const content = scroller.firstElementChild;
    if (content !== null) follow.observe(content);
  };
  const drawn = new MutationObserver(look);
  const stop = () => {
    cancelAnimationFrame(frame);
    drawn.disconnect();
    follow.disconnect();
    for (const type of READER) document.removeEventListener(type, stop, true);
  };
  const frame = requestAnimationFrame(() => {
    drawn.observe(document.body, { childList: true, subtree: true });
    look();
  });
  for (const type of READER) document.addEventListener(type, stop, { capture: true, passive: true });
  stopCurrent = stop;
  return stop;
}

export function useRevealRow(row: string | null): void {
  useEffect(() => {
    if (row === null) return;
    revealRow(row);
    // Whichever is under way: Settings' search can have started the same row again.
    return () => stopCurrent();
  }, [row]);
}
