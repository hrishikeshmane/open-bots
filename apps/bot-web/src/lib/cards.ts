/**
 * `~/lib/cards`: jump to a card in the open chat and ring it (theme.css `[data-attention]`). Used
 * by the details pane's routine intents and by the chat's card links (a push that opened
 * `/bots/<slug>?card=<request id>`, docs/hld/phone-loop.md §8.1), and by a quote card's jump to
 * the message it quotes (`scrollToMessage`).
 */

/** The amber "here it is" ring (theme.css `[data-attention]`); a second jump to the card replays it. */
function flash(card: HTMLElement): void {
  delete card.dataset.attention;
  void card.offsetWidth; // restart the animation if it is still running
  card.dataset.attention = "";
  const done = (event: AnimationEvent) => {
    if (event.target !== card || event.animationName !== "attention-ring") return;
    card.removeEventListener("animationend", done);
    delete card.dataset.attention;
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

/** Scrolls `row` into the middle of the chat and rings `target` once it stops. */
function reveal(row: HTMLElement, target: HTMLElement): void {
  const scroller = row.closest<HTMLElement>("[data-testid=chat-feed]");
  // No travel under reduced motion: jump straight there, and ring it at once.
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || scroller === null) {
    row.scrollIntoView({ block: "center", behavior: "auto" });
    flash(target);
  } else {
    afterScroll(scroller, () => flash(target));
    row.scrollIntoView({ block: "center", behavior: "smooth" });
  }
}

/** The decisions dock brings the card with this row key (the event's detail) to the front. */
export const DOCK_FRONT_EVENT = "openbots:dock-front";

/** Scrolls the chat to a loaded message (its feed row key) and rings it: false when it isn't loaded. */
export function scrollToMessage(rowKey: string): boolean {
  const row = document.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(rowKey)}"]`);
  if (row === null) return false;
  reveal(row, row.querySelector<HTMLElement>("[data-message-target]") ?? row);
  return true;
}

/**
 * Scrolls the chat to a request's card and flashes it, waiting up to 3 s for the chat to render it
 * (after navigating to the Bot, or while history loads). Returns false when it never appeared.
 */
export function scrollToRequest(requestId: string): Promise<boolean> {
  // A waiting card sits in the decisions dock (features/chat/DecisionDock): in front first.
  window.dispatchEvent(new CustomEvent(DOCK_FRONT_EVENT, { detail: `request:${requestId}` }));
  const selector = `[data-row-key="request:${CSS.escape(requestId)}"]`;
  return new Promise((resolve) => {
    const started = performance.now();
    const tick = () => {
      const row = document.querySelector<HTMLElement>(selector);
      if (row) {
        reveal(row, row.querySelector<HTMLElement>("[data-testid$='-card']") ?? row);
        resolve(true);
        return;
      }
      if (performance.now() - started > 3_000) resolve(false);
      else window.setTimeout(tick, 100);
    };
    tick();
  });
}
