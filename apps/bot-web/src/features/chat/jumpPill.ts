/**
 * What the feed's "New messages" / "Jump to latest" pill may never sit on (design review r1, 390
 * wide): a control of the feed, or what a card marks to stay in sight (`data-keep-visible`: an app
 * card's accounts row, whose chips read like buttons). While one is under it, the pill steps aside.
 */
const KEEP_CLEAR = "button, a[href], [role=button], input, textarea, select, [data-keep-visible]";

/** Whether the pill sits on something it must leave clear, sampled over its whole box: three rows of three points. */
export function jumpPillCovers(pill: Element, feed: Element, at: (x: number, y: number) => ReadonlyArray<Element>): boolean {
  const rect = pill.getBoundingClientRect();
  const xs = [rect.left + 2, rect.left + rect.width / 2, rect.right - 2];
  const ys = [rect.top + 2, rect.top + rect.height / 2, rect.bottom - 2];
  return ys.some((y) => xs.some((x) => at(x, y).some((element) => !pill.contains(element) && feed.contains(element) && element.closest(KEEP_CLEAR) !== null)));
}
