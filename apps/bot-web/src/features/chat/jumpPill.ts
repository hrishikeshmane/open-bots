/**
 * What the feed's "New messages" / "Jump to latest" pill may never sit on (design review r1, 390
 * wide): a control of the feed, or what a card marks to stay in sight (`data-keep-visible`: an app
 * card's accounts row, whose chips read like buttons). While one is under it, the pill steps aside.
 * So it does when it has no room of its own: a card docked in the composer (`data-composer-box`) on a
 * very short screen reaches up to where the header stops the pill. The card is the newest thing and
 * is in view already, and the pill would cover what little of the chat still shows.
 */
const KEEP_CLEAR = "button, a[href], [role=button], input, textarea, select, [data-keep-visible]";
const COMPOSER = "[data-composer-box]";

/** Whether the pill sits on something it must leave clear, sampled over its whole box: three rows of three points. Where it comes to rest: it is measured as it starts to rise in. */
export function jumpPillCovers(pill: Element, feed: Element, at: (x: number, y: number) => ReadonlyArray<Element>): boolean {
  const rect = pill.getBoundingClientRect();
  const xs = [rect.left + 2, rect.left + rect.width / 2, rect.right - 2];
  const rise = Number.parseFloat(getComputedStyle(pill).translate?.split(" ")[1] ?? "") || 0;
  const ys = [rect.top + 2, rect.top + rect.height / 2, rect.bottom - 2].map((y) => y - rise);
  const inTheWay = (element: Element) => !pill.contains(element) && (feed.contains(element) ? element.closest(KEEP_CLEAR) : element.closest(COMPOSER)) !== null;
  return ys.some((y) => xs.some((x) => at(x, y).some(inTheWay)));
}
