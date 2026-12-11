/** The canvas-to-page mapping of a Bot's live browser view (computerLive.ts). Pure. */

/**
 * Where a point on the canvas lands on the page: the canvas draws the page letterboxed
 * (`object-contain`) in its box, so the page's scale is the smaller of the two and the bars are
 * split evenly. Null outside the page (on a bar).
 */
export function pageCoords(
  rect: { readonly left: number; readonly top: number; readonly width: number; readonly height: number },
  page: { readonly width: number; readonly height: number },
  point: { readonly clientX: number; readonly clientY: number },
): { readonly x: number; readonly y: number } | null {
  if (rect.width <= 0 || rect.height <= 0 || page.width <= 0 || page.height <= 0) return null;
  const scale = Math.min(rect.width / page.width, rect.height / page.height);
  const left = rect.left + (rect.width - page.width * scale) / 2;
  const top = rect.top + (rect.height - page.height * scale) / 2;
  const x = (point.clientX - left) / scale;
  const y = (point.clientY - top) / scale;
  if (x < 0 || y < 0 || x > page.width || y > page.height) return null;
  return { x: Math.round(x), y: Math.round(y) };
}
