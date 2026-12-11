/**
 * A deep link's row (./sections `settingsTarget`): once it renders (its section may still be
 * loading), scroll it into the Settings page, focus it and light it up (settings.css). Instant:
 * Settings often opens from the keyboard (the palette), and the ring is what says "here". While
 * the page above it is still filling in (a cold link), it is kept in view until the reader scrolls.
 */
import { useEffect } from "react";

const WAIT_MS = 2_000;
const SETTLE_MS = 2_500;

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

/** Find the row (waiting up to WAIT_MS for it to render), bring it into view and light it; returns a stop. */
export function revealRow(row: string): () => void {
  const started = performance.now();
  let frame = 0;
  let stop = () => {};
  const look = () => {
    const element = document.getElementById(row);
    const scroller = element?.closest<HTMLElement>("[data-settings-scroll]") ?? null;
    if (element === null || scroller === null) {
      if (performance.now() - started < WAIT_MS) frame = requestAnimationFrame(look);
      return;
    }
    scrollTo(element, scroller);
    element.focus({ preventScroll: true });
    light(element);
    // Rows above it that load late push it down: follow it until they settle or the reader scrolls.
    const content = scroller.firstElementChild;
    const follow = new ResizeObserver(() => {
      // The row itself may have been drawn again (its loading state, then its data).
      const current = document.getElementById(row);
      if (current !== null) scrollTo(current, scroller);
    });
    if (content !== null) follow.observe(content);
    const timer = window.setTimeout(() => stop(), SETTLE_MS);
    const reader = { passive: true } as const;
    stop = () => {
      follow.disconnect();
      window.clearTimeout(timer);
      for (const type of ["wheel", "touchstart", "pointerdown", "keydown"] as const) scroller.removeEventListener(type, stop);
    };
    for (const type of ["wheel", "touchstart", "pointerdown", "keydown"] as const) scroller.addEventListener(type, stop, reader);
  };
  frame = requestAnimationFrame(look);
  return () => {
    cancelAnimationFrame(frame);
    stop();
  };
}

export function useRevealRow(row: string | null): void {
  useEffect(() => (row === null ? undefined : revealRow(row)), [row]);
}
