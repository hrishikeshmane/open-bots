// The phone's rules, checked on whatever page is showing (docs/dev/qa.md "Phone audit"). Plain JS:
// `phoneAudit` is serialized with toString and run in the page, so it imports nothing.
//
//   import { IPHONE_INSETS, phoneAudit } from "./phoneAudit.mjs";
//   await page.send("Emulation.setSafeAreaInsetsOverride", { insets: IPHONE_INSETS.portrait });
//   const found = await page.evaluate(`(${phoneAudit.toString()})(${JSON.stringify(IPHONE_INSETS.portrait)})`);
//
// What it reports, each as { rule, what, box } (what: a short label for the element):
//   overflow    the page scrolls sideways, or an element pokes out of the screen's sides
//   target      a control a finger cannot hit: the four points 20 px left, right, above and below
//               its centre all land elsewhere (a 40 px reach, so a 44 px target passes)
//   input-zoom  a field under 16 px: iOS zooms the page into it and stays zoomed
//   hidden-tap  a control that is invisible (opacity 0 up its tree) but still takes taps: a
//               hover-only control, which a touch screen never shows
//   safe-area   a control under the status bar or the home indicator (the insets given); one in a
//               list that can still scroll it up clear of the home indicator is the list's next row
//   squeezed    a truncated text cut to almost nothing (its box under 40 px, its text longer):
//               a layout that ran out of room, such as two columns where one fits
//
// It only reads the page; it never scrolls or clicks.

/** iPhone 15/16 safe-area insets in CSS px (portrait: the Dynamic Island and the home indicator). */
export const IPHONE_INSETS = {
  portrait: { top: 59, bottom: 34, left: 0, right: 0 },
  landscape: { top: 0, bottom: 21, left: 59, right: 59 },
};

export function phoneAudit(insets) {
  const CONTROL = "a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=switch],[role=checkbox],[role=tab],[role=menuitem],[role=radio],[role=option],[contenteditable=true]";
  const W = innerWidth;
  const H = innerHeight;
  const found = [];
  const label = (el) => {
    const text = (el.getAttribute("aria-label") || el.getAttribute("data-testid") || el.getAttribute("placeholder") || el.textContent || el.tagName).replace(/\s+/g, " ").trim();
    return `${el.tagName.toLowerCase()}${el.getAttribute("data-testid") ? `[${el.getAttribute("data-testid")}]` : ""} "${text.slice(0, 40)}"`;
  };
  const boxOf = (rect) => ({ x: Math.round(rect.left), y: Math.round(rect.top), w: Math.round(rect.width), h: Math.round(rect.height) });
  const seen = (el) => {
    if (!el.checkVisibility({ opacityProperty: false, visibilityProperty: true })) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 1 && rect.height > 1 && rect.bottom > 0 && rect.right > 0 && rect.top < H && rect.left < W;
  };
  // An element under an inert or aria-hidden overlay layer (a closed sheet kept in the DOM) is not on screen.
  const live = (el) => !el.closest("[inert],[aria-hidden=true]");
  const faded = (el) => {
    for (let node = el; node && node !== document.body; node = node.parentElement) if (Number(getComputedStyle(node).opacity) < 0.05) return true;
    return false;
  };
  // Message text, code and Markdown links are content: a link in a sentence is not a button.
  const inProse = (el) => el.tagName === "A" && el.closest("p, li, td, blockquote, [data-find-text], .prose, [data-markdown]") !== null;
  // How far the nearest list that scrolls up and down can still move `el` up (px).
  const scrollRoomBelow = (el) => {
    for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
      if (/(auto|scroll)/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight + 1) return node.scrollHeight - node.clientHeight - node.scrollTop;
    }
    const page = document.scrollingElement;
    return page ? page.scrollHeight - page.clientHeight - page.scrollTop : 0;
  };
  const scrollsSideways = (el) => {
    for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (/(auto|scroll|hidden|clip)/.test(style.overflowX) && node.scrollWidth > node.clientWidth + 1) return true;
      if (/(auto|scroll)/.test(style.overflowX)) return true;
    }
    return false;
  };

  if (document.documentElement.scrollWidth > W + 1) found.push({ rule: "overflow", what: `the page is ${document.documentElement.scrollWidth} px wide`, box: null });
  for (const el of document.querySelectorAll("body *")) {
    if (el.closest("svg") && el.tagName.toLowerCase() !== "svg") continue;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1 || rect.bottom <= 0 || rect.top >= H) continue;
    if (rect.right <= W + 1 && rect.left >= -1) continue;
    if (rect.left >= W || rect.right <= 0) continue; // wholly off screen: a closed sheet, a carousel's next page
    if (!seen(el) || !live(el) || faded(el) || scrollsSideways(el)) continue;
    const style = getComputedStyle(el);
    if (style.position === "fixed" && (rect.left < -1 || rect.right > W + 1) && style.transform !== "none") continue; // sliding in or out
    // Report the outermost element only.
    if (found.some((item) => item.rule === "overflow" && item.el && item.el.contains(el))) continue;
    found.push({ rule: "overflow", what: label(el), box: boxOf(rect), el });
  }

  for (const el of document.querySelectorAll(CONTROL)) {
    if (!seen(el) || !live(el) || el.matches(":disabled,[aria-disabled=true]")) continue;
    const rect = el.getBoundingClientRect();
    if (faded(el)) {
      if (getComputedStyle(el).pointerEvents !== "none") found.push({ rule: "hidden-tap", what: label(el), box: boxOf(rect) });
      continue;
    }
    if (el.matches("input,textarea,select,[contenteditable=true]") && !el.matches("input[type=checkbox],input[type=radio],input[type=range],input[type=color],input[type=file]")) {
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (size < 16) found.push({ rule: "input-zoom", what: `${label(el)} at ${size}px`, box: boxOf(rect) });
    }
    if (!inProse(el)) {
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      // A row that is itself the tap target (cursor: pointer, a click handler), with a button inside
      // for the keyboard (Connect apps' cards): a finger anywhere on the row does the same.
      let host = null;
      for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
        if (node.matches(CONTROL)) break;
        if (getComputedStyle(node).cursor === "pointer" && getComputedStyle(node.parentElement ?? document.body).cursor !== "pointer") {
          host = node;
          break;
        }
      }
      const hits = (x, y) => {
        if (x < 0 || y < 0 || x >= W || y >= H) return true; // the screen's edge: a finger there still lands on it
        const at = document.elementFromPoint(x, y);
        if (at === null) return false;
        if (el.contains(at) || at.contains(el) || at.closest(CONTROL) === el) return true;
        return host !== null && host.contains(at) && at.closest(CONTROL) === null;
      };
      const wide = hits(cx - 20, cy) && hits(cx + 20, cy);
      const tall = hits(cx, cy - 20) && hits(cx, cy + 20);
      const atCentre = hits(cx, cy);
      if (atCentre && !(wide && tall)) found.push({ rule: "target", what: `${label(el)} ${Math.round(rect.width)}x${Math.round(rect.height)}`, box: boxOf(rect) });
    }
    // Only the sides that have an inset: past a side with none is a scroller's overflow, not a bar.
    if (insets && ((insets.top > 0 && rect.top < insets.top - 1) || (insets.bottom > 0 && rect.bottom > H - insets.bottom + 1) || (insets.left > 0 && rect.left < insets.left - 1) || (insets.right > 0 && rect.right > W - insets.right + 1))) {
      // Under a bar only counts where the control is on top there (not scrolled under a header).
      const y = rect.top < insets.top ? Math.max(1, rect.top + 2) : Math.min(H - 2, rect.bottom - 2);
      const x = rect.left < insets.left ? rect.left + 2 : rect.right > W - insets.right ? rect.right - 2 : rect.left + rect.width / 2;
      const at = document.elementFromPoint(Math.max(0, Math.min(W - 1, x)), Math.max(0, Math.min(H - 1, y)));
      // Past the home indicator in a list that can still scroll it up clear is a list's next row,
      // as on iOS; one that stays there at the list's end (no room under it) is under the bar.
      const below = rect.bottom - (H - insets.bottom);
      const scrollsClear = rect.top >= insets.top && below > 0 && scrollRoomBelow(el) >= below;
      if (!scrollsClear && at !== null && (el.contains(at) || at.closest(CONTROL) === el)) found.push({ rule: "safe-area", what: label(el), box: boxOf(rect) });
    }
  }
  for (const el of document.querySelectorAll("body *")) {
    if (el.children.length > 0 || !seen(el) || !live(el) || faded(el)) continue;
    const style = getComputedStyle(el);
    if (style.textOverflow !== "ellipsis" || el.scrollWidth <= el.clientWidth + 1) continue;
    const text = (el.textContent ?? "").trim();
    if (text.length > 3 && el.clientWidth < 40) found.push({ rule: "squeezed", what: `"${text.slice(0, 40)}" in ${el.clientWidth}px`, box: boxOf(el.getBoundingClientRect()) });
  }
  return found.map(({ el: _el, ...item }) => item);
}
