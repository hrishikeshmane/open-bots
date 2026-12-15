/**
 * `~/lib/cards`: jump to a card in the open chat and ring it (theme.css `[data-attention]`). Used
 * by the details pane's routine intents and by the chat's card links (a push that opened
 * `/bots/<slug>?card=<request id>`, docs/hld/phone-loop.md §8.1), and by a quote card's jump to
 * the message it quotes (`scrollToMessage`), and by a message link (`scrollToLinkedMessage`).
 */
import { prefersReducedMotion } from "@open-bots/bot-ui/lib/reducedMotion";

import { feedRow, whenRow } from "./feedRows";

/** The amber "here it is" ring (theme.css `[data-attention]`); a second jump to the card replays it. */
function flash(card: HTMLElement): void {
  // The chat's window keeps a ringed row's content while it rings (Feed.tsx, `data-kept`).
  const row = card.closest<HTMLElement>("[data-row-key]");
  if (row !== null) row.dataset.kept = "";
  delete card.dataset.attention;
  void card.offsetWidth; // restart the animation if it is still running
  card.dataset.attention = "";
  const done = (event: AnimationEvent) => {
    if (event.target !== card || event.animationName !== "attention-ring") return;
    card.removeEventListener("animationend", done);
    delete card.dataset.attention;
    if (row !== null) delete row.dataset.kept;
  };
  card.addEventListener("animationend", done);
}

/**
 * Runs `then` once the chat has stopped scrolling to the card, so the ring shows where the eye
 * lands: on `scrollend`; at once when nothing moved (120 ms without a scroll); after 600 ms
 * without `scrollend` support; never later than 2 s.
 */
function afterScroll(scroller: HTMLElement, then: () => void): void {
  const ends = "onscrollend" in window;
  let fired = false;
  let moved = false;
  const onScroll = () => {
    moved = true;
  };
  const once = () => {
    if (fired) return;
    fired = true;
    scroller.removeEventListener("scroll", onScroll);
    scroller.removeEventListener("scrollend", once);
    then();
  };
  scroller.addEventListener("scroll", onScroll, { passive: true });
  if (ends) scroller.addEventListener("scrollend", once);
  window.setTimeout(() => {
    if (!moved || !ends) once();
  }, ends ? 120 : 600);
  window.setTimeout(once, 2_000);
}

/**
 * A row far from the view is an empty wrapper at its height (the chat's window, Feed.tsx
 * `data-row-empty`) until the view reaches it: `then` runs once it has its content (at most
 * about half a second later), after putting it back in the middle, since its height may have
 * been a guess.
 */
function whenFilled(row: HTMLElement, then: () => void): void {
  let frames = 0;
  const check = () => {
    if (row.isConnected && row.hasAttribute("data-row-empty") && frames < 30) {
      frames += 1;
      requestAnimationFrame(check);
      return;
    }
    if (frames > 0) row.scrollIntoView({ block: "center", behavior: "auto" });
    then();
  };
  check();
}

/**
 * Scrolls `row` into the middle of the chat and rings `target()` once it stops. `far`: the row was
 * drawn for this (the chat's window held it in a spacer, far from the view: feedRows.ts).
 */
function reveal(row: HTMLElement, target: () => HTMLElement, far = false): void {
  const scroller = row.closest<HTMLElement>("[data-testid=chat-feed]");
  // No travel under reduced motion, or from far away (a row emptied far from the view): jump
  // straight there, and ring it at once.
  if (prefersReducedMotion() || scroller === null || far || row.hasAttribute("data-row-empty")) {
    row.scrollIntoView({ block: "center", behavior: "auto" });
    whenFilled(row, () => flash(target()));
  } else {
    afterScroll(scroller, () => flash(target()));
    row.scrollIntoView({ block: "center", behavior: "smooth" });
  }
}

/** The decisions dock brings the card with this row key (the event's detail) to the front. */
export const DOCK_FRONT_EVENT = "openbots:dock-front";

/**
 * Scrolls the chat to a loaded message (its feed row key) and rings it: false when it isn't loaded.
 * A message far from the view may have no element (the window draws it first: feedRows.ts).
 */
export function scrollToMessage(rowKey: string): boolean {
  return whenRow(rowKey, (row, far) => reveal(row, () => row.querySelector<HTMLElement>("[data-message-target]") ?? row, far));
}

/**
 * Scrolls the chat to a request's card and flashes it, waiting up to 3 s for the chat to render it
 * (after navigating to the Bot, or while history loads). Returns false when it never appeared.
 */
export function scrollToRequest(requestId: string): Promise<boolean> {
  // A waiting card sits in the decisions dock (features/chat/DecisionDock): in front first.
  window.dispatchEvent(new CustomEvent(DOCK_FRONT_EVENT, { detail: `request:${requestId}` }));
  return new Promise((resolve) => {
    const started = performance.now();
    let far = false;
    const tick = () => {
      // A card far up in a long chat may sit in a spacer: the chat's window draws it (feedRows.ts).
      const found = feedRow(`request:${requestId}`);
      const row = found.element;
      far ||= found.drawing;
      if (row) {
        reveal(row, () => row.querySelector<HTMLElement>("[data-testid$='-card']") ?? row, far);
        resolve(true);
        return;
      }
      if (performance.now() - started > 3_000) resolve(false);
      else window.setTimeout(tick, 100);
    };
    tick();
  });
}

/** Its chat's scroller and whether `row`'s top is in its view (below the floating header). */
function topInView(row: HTMLElement): boolean {
  const scroller = row.closest<HTMLElement>("[data-testid=chat-feed]");
  if (scroller === null) return true;
  const box = row.getBoundingClientRect();
  const view = scroller.getBoundingClientRect();
  return box.top >= view.top && box.top < view.bottom - 48;
}

/** Puts `row` in the middle of its chat, or, taller than most of the view, its top under the header. */
function place(row: HTMLElement): void {
  const scroller = row.closest<HTMLElement>("[data-testid=chat-feed]");
  if (scroller === null || row.getBoundingClientRect().height < scroller.clientHeight * 0.7) row.scrollIntoView({ block: "center", behavior: "auto" });
  else scroller.scrollTop += row.getBoundingClientRect().top - scroller.getBoundingClientRect().top - LINKED_TOP_GAP_PX;
  // Told at once: the feed (whether it keeps to the bottom) and the router (the place it puts back
  // on a new address, like the hash dropped) learn where the chat is from its scroll events, which
  // come a frame later. Until then both took the chat back to the bottom.
  scroller?.dispatchEvent(new Event("scroll"));
}

/** Room above a tall linked message: the floating header (52 px) and a little air. */
const LINKED_TOP_GAP_PX = 64;

/**
 * A message link opened this chat (lib/messageLink): once its row renders (up to 3 s), the chat is
 * at it at once (no travel: the page opens there), it rings like a quote's jump (theme.css
 * `[data-attention]`, --duration-attention; a fade only under reduced motion), and the row keeps
 * `data-linked` until another link. While the chat settles (replies above it rendering, the feed
 * keeping to the bottom) it is held there for the first second, unless the reader scrolled.
 * Returns false when it never rendered.
 */
export function scrollToLinkedMessage(rowKey: string): Promise<boolean> {
  const selector = `[data-row-key="${CSS.escape(rowKey)}"]`;
  return new Promise((resolve) => {
    const started = performance.now();
    const tick = () => {
      // A message far up in a long chat may sit in a spacer: the chat's window draws it (feedRows.ts).
      const row = feedRow(rowKey).element;
      if (row) {
        for (const other of document.querySelectorAll<HTMLElement>("[data-linked]")) if (other !== row) delete other.dataset.linked;
        row.dataset.linked = "";
        place(row);
        whenFilled(row, () => {
          place(row);
          flash(row.querySelector<HTMLElement>("[data-message-target]") ?? row);
        });
        const scroller = row.closest<HTMLElement>("[data-testid=chat-feed]");
        let touched = false;
        const touch = () => (touched = true);
        for (const type of ["wheel", "touchstart", "keydown", "pointerdown"]) scroller?.addEventListener(type, touch, { once: true, passive: true });
        const putBack = () => {
          const again = document.querySelector<HTMLElement>(selector);
          if (!touched && again && !topInView(again)) place(again);
        };
        // Held there every frame of the first second, so the settling chat never shows it moving
        // away and back (a slow computer drew it out of view for a moment between two put-backs);
        // the two timed ones stay for a tab that draws no frames.
        const holdUntil = performance.now() + 1_000;
        const hold = () => {
          putBack();
          if (!touched && performance.now() < holdUntil) requestAnimationFrame(hold);
        };
        requestAnimationFrame(hold);
        for (const at of [300, 900]) window.setTimeout(putBack, at);
        resolve(true);
        return;
      }
      if (performance.now() - started > 3_000) resolve(false);
      else window.setTimeout(tick, 100);
    };
    tick();
  });
}
