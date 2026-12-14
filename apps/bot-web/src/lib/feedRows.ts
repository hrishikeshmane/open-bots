/**
 * A feed row by its key, for code outside the feed (a message link, a quote's jump, a card link,
 * the find bar). The window (features/chat/useFeedWindow.ts) draws a box of far rows as one spacer, so a loaded
 * row may have no element of its own: the open feeds' windows register here and draw a row on
 * request, the way T3's list scrolls to an index and waits for the row to mount.
 */

interface FeedRowsModel {
  /** The feed's scroller. */
  readonly root: () => HTMLElement | null;
  /** The row is loaded in this feed (with an element or inside a spacer). */
  readonly has: (key: string) => boolean;
  /** Draw the row with its content (it shows after the feed's next commit). */
  readonly reveal: (key: string) => void;
}

const feeds = new Set<FeedRowsModel>();

/** A window registers its feed; returns the unregister. */
export function registerFeedRows(model: FeedRowsModel): () => void {
  feeds.add(model);
  return () => {
    feeds.delete(model);
  };
}

const selectorOf = (key: string) => `[data-row-key="${CSS.escape(key)}"]`;

/**
 * The row's element under `scope` (the page by default), or null. When it has none but a feed
 * there holds it in a spacer, that feed is asked to draw it: `drawing` is true and the element
 * exists after the feed's next commit.
 */
export function feedRow(key: string, scope: ParentNode = document): { readonly element: HTMLElement | null; readonly drawing: boolean } {
  const element = scope.querySelector<HTMLElement>(selectorOf(key));
  if (element !== null) return { element, drawing: false };
  for (const feed of feeds) {
    const root = feed.root();
    if (root === null || !root.isConnected) continue;
    if (scope !== document && !(scope as Node).contains(root) && !root.contains(scope as Node)) continue;
    if (!feed.has(key)) continue;
    feed.reveal(key);
    return { element: null, drawing: true };
  }
  return { element: null, drawing: false };
}

/**
 * Calls `then` with the row's element once it has one: at once when it is in the page, or once
 * the feed holding it in a spacer has drawn it (within `frames` animation frames). `far` is true
 * when it had to be drawn (it was far from the view). False when no feed has the row.
 */
export function whenRow(key: string, then: (element: HTMLElement, far: boolean) => void, options: { readonly scope?: ParentNode; readonly frames?: number } = {}): boolean {
  const scope = options.scope ?? document;
  const found = feedRow(key, scope);
  if (found.element !== null) {
    then(found.element, false);
    return true;
  }
  if (!found.drawing) return false;
  let frames = options.frames ?? 30;
  const look = () => {
    const element = scope.querySelector<HTMLElement>(selectorOf(key));
    if (element !== null) then(element, true);
    else if (frames-- > 0) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
  return true;
}
