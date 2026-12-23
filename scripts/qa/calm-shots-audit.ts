// What calm-shots.ts measures in each page it shoots: the counter, the design audit (targets, contrast,
// one primary, pills, clipped words, a dialog's reach), the phone-target probe's check on a planted page,
// and the taste rules read from every shot's audit. The page functions run in the page (toString).
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { launchChrome } from "./cdp.mjs";

export type Page = {
  goto: (url: string) => Promise<unknown>;
  waitFor: (selector: string, options?: { timeout?: number }) => Promise<unknown>;
  evaluate: (expression: string) => Promise<unknown>;
  click: (selector: string) => Promise<void>;
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
  on: (listener: (message: { readonly method?: string; readonly params?: Record<string, unknown> }) => void) => () => void;
  screenshot: (file: string) => Promise<string>;
  close: () => Promise<void>;
};

/**
 * Phone targets a finger hits in less than 44 px that are so on purpose, each with its reason. Kept
 * short: a new entry needs the reason a smaller target is right there, not that it is hard to fix.
 */
const PHONE_TARGET_EXCEPTIONS: ReadonlyArray<{ readonly shot: RegExp; readonly testid: RegExp; readonly reason: string }> = [
  // The composer's field is one 28 px line that grows as it wraps; a tap anywhere on the composer's
  // ≥50 px surface around it focuses it (bot-web Composer.tsx `focusField`), which no probe can see.
  { shot: /./, testid: /^composer-input$/, reason: "the composer's surface around its field focuses the field" },
];

/**
 * Text under WCAG AA contrast that is so on purpose, each with its reason. Empty: a colour that falls
 * under is moved at its token. A new entry needs the reason the words need not be read there.
 */
const CONTRAST_EXCEPTIONS: ReadonlyArray<{ readonly shot: RegExp; readonly text: RegExp; readonly reason: string }> = [];

// ---- page functions (plain JS: serialized with toString and run in the page) --------------------

/**
 * quiet-e2e.ts's counter, unchanged: every visible control once (what is inside it is not counted
 * again), and outside controls every visible text, icon and dot. Message text is content, not
 * chrome. Only what is in the viewport.
 */
export function countAtoms(rootSelector: string | null, full: boolean) {
  const root = (rootSelector ? document.querySelector(rootSelector) : null) ?? document.querySelector("[data-testid=app-shell]") ?? document.body;
  const CONTROL = "a[href],button,input,textarea,select,summary,[role=button],[role=switch],[role=checkbox],[role=tab],[role=menuitem],[role=radio]";
  const shown = (element: Element) => {
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const box = element.getBoundingClientRect();
    if (box.width <= 1 || box.height <= 1) return false;
    return full || (box.bottom > 0 && box.right > 0 && box.top < innerHeight && box.left < innerWidth);
  };
  const ownText = (element: Element) => [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim() !== "");
  const items: Array<{ kind: string; text: string }> = [];
  const walk = (element: Element, inControl: boolean) => {
    if (element.matches("[data-find-text], [data-testid=peer-text], [data-testid=handoff-task]")) return;
    if (getComputedStyle(element).display === "none") return;
    // Screen-reader-only text (live regions, labels) is never on screen: §0 counts what you see.
    if (element.classList.contains("sr-only")) return;
    const control = element.matches(CONTROL) && shown(element);
    if (control) items.push({ kind: "control", text: (element.getAttribute("aria-label") || element.textContent || element.getAttribute("placeholder") || "").replace(/\s+/g, " ").trim().slice(0, 48) });
    else if (!inControl) {
      if (element.namespaceURI === "http://www.w3.org/2000/svg") {
        if (element.tagName.toLowerCase() === "svg" && shown(element)) items.push({ kind: "icon", text: /lucide-([a-z0-9-]+)/.exec(element.getAttribute("class") ?? "")?.[1] ?? "svg" });
        return;
      }
      if (ownText(element)) {
        const range = document.createRange();
        range.selectNodeContents(element);
        const box = range.getBoundingClientRect();
        if (element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && box.width > 1 && box.height > 1 && (full || (box.top < innerHeight && box.bottom > 0))) items.push({ kind: "text", text: element.textContent.replace(/\s+/g, " ").trim().slice(0, 48) });
      } else if (element.children.length === 0 && shown(element)) {
        const box = element.getBoundingClientRect();
        const background = getComputedStyle(element).backgroundColor;
        if (box.width <= 16 && box.height <= 16 && background !== "rgba(0, 0, 0, 0)" && background !== "transparent") items.push({ kind: "dot", text: element.getAttribute("data-status-dot") ?? element.getAttribute("data-badge") ?? "" });
      }
    }
    for (const child of element.children) walk(child, inControl || control);
  };
  walk(root, false);
  return { total: items.length, items };
}

/** A colour as the audit counts it: 0 to 255 a channel, and how opaque (0 to 1). */
type Rgba = { r: number; g: number; b: number; a: number };

/**
 * What a person feels and a screenshot hides (design-2): controls smaller than a finger on a phone
 * (44 px, Apple's minimum; 24 px, WCAG 2.2 AA, on a desktop), and text under WCAG AA contrast against
 * the first opaque background behind it (4.5:1, or 3:1 for 24 px / 18.66 px bold text). Only what is in
 * the viewport; a control inside a sentence (a link in a paragraph) is exempt, as WCAG exempts it.
 */
export function auditPage(minTarget: number) {
  // Any colour Chrome computes: rgb(…), and what color-mix(), oklch() and color() compute to, each
  // asked for again as sRGB. Null only for something that is no colour.
  const inks = new Map<string, Rgba | null>();
  const parse = (color: string): Rgba | null => {
    const known = inks.get(color);
    if (known !== undefined) return known;
    const probe = document.createElement("span");
    probe.style.color = `color(from ${color} srgb r g b / alpha)`;
    const asked = probe.style.color !== "";
    document.body.append(probe);
    const parts = asked ? /^color\(srgb ([^)]+)\)$/.exec(getComputedStyle(probe).color)?.[1]?.split(/[ /]+/).map(Number) : undefined;
    probe.remove();
    const [r = 0, g = 0, b = 0, a = 1] = parts ?? [];
    const ink = parts === undefined ? null : { r: r * 255, g: g * 255, b: b * 255, a };
    inks.set(color, ink);
    return ink;
  };
  const lum = ({ r, g, b }: Rgba) => {
    const f = (v: number) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const over = (top: Rgba, bottom: Rgba): Rgba => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
  const background = (element: Element) => {
    const layers: Array<Rgba> = [];
    for (let node: Element | null = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.backgroundImage !== "none") return null;
      const color = parse(style.backgroundColor);
      if (color && color.a > 0) {
        layers.push(color);
        if (color.a >= 1) break;
      }
    }
    let result: Rgba = { r: 255, g: 255, b: 255, a: 1 };
    // From the back: an opaque layer replaces the page's white, the rest go over it.
    for (const layer of layers.reverse()) result = over(layer, result);
    return result;
  };
  const inView = (box: DOMRect) => box.width > 1 && box.height > 1 && box.bottom > 0 && box.right > 0 && box.top < innerHeight && box.left < innerWidth;
  const label = (element: Element) => (element.getAttribute("aria-label") || element.textContent || element.getAttribute("data-testid") || element.tagName).replace(/\s+/g, " ").trim().slice(0, 40);
  const small = [];
  const CONTROL = "a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=switch],[role=checkbox],[role=tab],[role=menuitem],[role=radio],[role=option]";
  for (const element of document.querySelectorAll(CONTROL)) {
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const box = element.getBoundingClientRect();
    if (!inView(box)) continue;
    if (element.matches("a") && element.closest("p,li,td")) continue;
    if (element.closest("[data-sonner-toaster]")) continue;
    if (box.width < minTarget - 0.5 || box.height < minTarget - 0.5) small.push({ control: label(element), w: Math.round(box.width), h: Math.round(box.height) });
  }
  // On a phone, what a finger hits, not the box: from the control's centre, how far
  // elementFromPoint still lands on it each way, 1 px at a time. A grown ::after (PHONE_HIT, ui/button's
  // pointer-coarse hit area) counts, since a hit on a pseudo-element is its element's; a neighbour on
  // top does not. A label or a clickable row around it (Connect apps' cards) forwards the tap, and the
  // screen's edge counts as a hit (a finger there still lands on it). A control whose centre is covered
  // is not tappable here at all and is left out.
  //
  // Not a target at this moment, so not measured, and listed in `notTargets` with why:
  // only a control a finger cannot reach right now, for one of two reasons, never by its name.
  //  - "scrolled out": its own box is not wholly inside the visible box of an ancestor that a person
  //    scrolls (overflow auto or scroll, with something to scroll); a scroll brings it out, whole.
  //    A clip by a box that does not scroll (overflow hidden) is the app's, so it is still measured.
  //  - "covered": what its centre hits belongs to another layer that does not hold it (an open
  //    sheet, a dialog, a menu, a popover, or a fixed or sticky bar over it); a finger there taps that.
  const hitTargets: Array<{ control: string; testid: string; w: number; h: number; hitW: number; hitH: number; stops: Array<string>; scrolledIntoView?: boolean }> = [];
  const notTargets: Array<{ control: string; testid: string; why: string; by?: string }> = [];
  const scrolledOut = (element: Element, box: DOMRect) => {
    for (let node = element.parentElement; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
      const scrollsX = ["auto", "scroll"].includes(style.overflowX) && node.scrollWidth > node.clientWidth + 1;
      const scrollsY = ["auto", "scroll"].includes(style.overflowY) && node.scrollHeight > node.clientHeight + 1;
      if (!scrollsX && !scrollsY) continue;
      const outer = node.getBoundingClientRect();
      const left = outer.left + node.clientLeft;
      const top = outer.top + node.clientTop;
      if (scrollsX && (box.left < left - 0.5 || box.right > left + node.clientWidth + 0.5)) return true;
      if (scrollsY && (box.top < top - 0.5 || box.bottom > top + node.clientHeight + 0.5)) return true;
    }
    return false;
  };
  const LAYER = "dialog,[popover],[role=dialog],[role=alertdialog],[role=menu],[role=listbox],[data-slot$=-popup]";
  const layerOf = (node: Element) => {
    for (let up: Element | null = node; up && up !== document.body && up !== document.documentElement; up = up.parentElement) {
      const { position } = getComputedStyle(up);
      if (position === "fixed" || position === "sticky" || up.matches(LAYER)) return up;
    }
    return null;
  };
  const coveredAtCentre = (element: Element, host: Element | null, x: number, y: number) => {
    const at = document.elementFromPoint(x, y);
    if (at === null || element.contains(at) || at.contains(element) || at.closest(CONTROL) === element) return false;
    if (host !== null && host.contains(at)) return false;
    const layer = layerOf(at);
    return layer !== null && !layer.contains(element);
  };
  // One control: measured, left out, or (scrolled out of its scroller, or under a bar) kept for the pass below.
  const later: Array<Element> = [];
  const describe = (at: Element | null) => (at ? `${at.tagName.toLowerCase()}${at.getAttribute("data-testid") ? `[${at.getAttribute("data-testid")}]` : ""}${at.getAttribute("data-slot") ? `[${at.getAttribute("data-slot")}]` : ""} "${label(at).slice(0, 24)}"` : "nothing");
  const measure = (element: Element, scrolled: boolean) => {
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || element.matches(":disabled,[aria-disabled=true]")) return;
    if (element.closest("[inert],[aria-hidden=true],[data-sonner-toaster]")) return;
    const box = element.getBoundingClientRect();
    if (!inView(box)) return;
    if (element.matches("a") && element.closest("p,li,td,blockquote,[data-find-text],.prose,[data-markdown]")) return;
    let host: Element | null = null;
    for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
      if (node.matches(CONTROL)) break;
      if (node.matches("label") || (getComputedStyle(node).cursor === "pointer" && getComputedStyle(node.parentElement ?? document.body).cursor !== "pointer")) {
        host = node;
        break;
      }
    }
    const hits = (x: number, y: number) => {
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return true;
      const at = document.elementFromPoint(x, y);
      // No element there: past the viewport's edge (as above).
      if (at === null) return true;
      if (element.contains(at) || at.closest(CONTROL) === element) return true;
      // Inside its own box under something that takes no tap (a sticky composer, a scroller's clip):
      // where it sits after a scroll, not its size. Under another control it is a miss.
      if (x >= box.left && x < box.right && y >= box.top && y < box.bottom && at.closest(CONTROL) === null) return true;
      // Under an open menu or popover above it (it isn't tappable there until that closes).
      if (at.closest("[role=menu],[data-slot$=-popup]:not([data-slot=dialog-popup]):not([data-slot=alert-dialog-popup])") && !element.closest("[role=menu],[data-slot$=-popup]")) return true;
      // Under a bar that floats over the scroller (the chat's header pill: its layer takes no tap,
      // only its pill does): where a scroll left it, as above. A scroll brings it out.
      for (let up: Element | null = at; up && up !== document.body; up = up.parentElement) {
        if (up.contains(element)) break;
        if (getComputedStyle(up).pointerEvents === "none") return true;
      }
      return host !== null && host.contains(at) && (at.closest(CONTROL) === null || !host.contains(at.closest(CONTROL)));
    };
    const cx = box.left + box.width / 2;
    const cy = box.top + box.height / 2;
    if (scrolledOut(element, box)) {
      // Measured where a scroll brings it (below), never left out for being off its scroller.
      if (scrolled) notTargets.push({ control: label(element), testid: element.getAttribute("data-testid") ?? "", why: "scrolled out" });
      else later.push(element);
      return;
    }
    if (coveredAtCentre(element, host, cx, cy)) {
      // A bar it scrolled under (a sticky composer) lets go of it after a scroll; an open sheet does not.
      if (scrolled) notTargets.push({ control: label(element), testid: element.getAttribute("data-testid") ?? "", why: "covered", by: describe(document.elementFromPoint(cx, cy)) });
      else later.push(element);
      return;
    }
    if (!hits(cx, cy)) return;
    // Where a reach stops short, what the finger lands on instead (for reading the rule's findings).
    const stops: Array<string> = [];
    const reach = (dx: number, dy: number) => {
      let steps = 0;
      // Up to the whole target size each way: a large control with a small one near its centre (a voice
      // tile's play button) is measured across, not cut at a fixed 30 px a side.
      while (steps < minTarget && hits(cx + dx * (steps + 1), cy + dy * (steps + 1))) steps += 1;
      if (steps < minTarget / 2 - 1) {
        const at = document.elementFromPoint(cx + dx * (steps + 1), cy + dy * (steps + 1));
        stops.push(`${dx < 0 ? "left" : dx > 0 ? "right" : dy < 0 ? "up" : "down"}: ${at ? `${at.tagName.toLowerCase()}${at.getAttribute("data-testid") ? `[${at.getAttribute("data-testid")}]` : ""}${at.getAttribute("data-slot") ? `[${at.getAttribute("data-slot")}]` : ""} "${label(at).slice(0, 24)}"` : "nothing"}`);
      }
      return steps;
    };
    const hitW = reach(-1, 0) + reach(1, 0) + 1;
    const hitH = reach(0, -1) + reach(0, 1) + 1;
    // 1 px of slack: the probe steps whole pixels from a centre that can sit on a half pixel.
    if (hitW < minTarget - 1 || hitH < minTarget - 1) hitTargets.push({ control: label(element), testid: element.getAttribute("data-testid") ?? "", w: Math.round(box.width), h: Math.round(box.height), hitW, hitH, stops, ...(scrolled ? { scrolledIntoView: true } : {}) });
  };
  if (minTarget >= 44) {
    for (const element of document.querySelectorAll(CONTROL)) measure(element, false);
    // A control scrolled out of its scroller, or scrolled under a bar, is not a target there, but it is
    // one a scroll away: each is scrolled into the middle of its scrollers, measured there
    // (`scrolledIntoView` on a finding), and every scroll position is put back at once, so the page
    // reads as it was shot. Only one that still cannot come out whole (its scroller is smaller than
    // it) is listed as "scrolled out", and one still covered (an open sheet) as "covered".
    for (const element of later) {
      const saved: Array<[node: Element, top: number, left: number]> = [];
      for (let node = element.parentElement; node; node = node.parentElement) if (node.scrollTop !== 0 || node.scrollLeft !== 0 || node.scrollHeight > node.clientHeight || node.scrollWidth > node.clientWidth) saved.push([node, node.scrollTop, node.scrollLeft]);
      try {
        element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        measure(element, true);
      } finally {
        for (const [node, top, left] of saved) {
          node.scrollTop = top;
          node.scrollLeft = left;
        }
      }
    }
  }
  const low: Array<{ text: string; ratio: number; size: number; ink: string; on: string; at: string }> = [];
  const hex = ({ r, g, b }: Rgba) => `#${[r, g, b].map((channel) => Math.round(Math.min(255, Math.max(0, channel))).toString(16).padStart(2, "0")).join("")}`;
  const seen = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = (node.nodeValue ?? "").trim();
    if (!text) continue;
    const element = node.parentElement;
    if (!element || seen.has(element)) continue;
    seen.add(element);
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    if (element.closest("[aria-hidden=true],.sr-only,[disabled],[aria-disabled=true],[data-disabled]")) continue;
    // Part of a control that is switched off, as WCAG leaves it out: inside an inert block, or the
    // label of a disabled control (a settings row's title beside its disabled switch).
    if (element.closest("[inert]") || element.closest("label")?.querySelector(":disabled,[aria-disabled=true],[data-disabled]")) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    if (!inView(range.getBoundingClientRect())) continue;
    const style = getComputedStyle(element);
    let opacity = 1;
    for (let up: Element | null = element; up; up = up.parentElement) opacity *= Number(getComputedStyle(up).opacity);
    const fg = parse(style.color);
    const bg = background(element);
    if (!fg || !bg) continue;
    const ink = over({ ...fg, a: fg.a * opacity }, bg);
    const hi = Math.max(lum(ink), lum(bg));
    const lo = Math.min(lum(ink), lum(bg));
    const ratio = (hi + 0.05) / (lo + 0.05);
    const size = parseFloat(style.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
    if (ratio < (large ? 3 : 4.5)) low.push({ text: text.slice(0, 40), ratio: Math.round(ratio * 100) / 100, size, ink: hex(ink), on: hex(bg), at: describe(element.closest("[data-testid],[data-slot]") ?? element) });
  }
  // One primary action per screen: visible, enabled buttons filled with the primary token.
  const probe = document.createElement("span");
  probe.style.background = "var(--primary)";
  document.body.append(probe);
  const primaryFill = getComputedStyle(probe).backgroundColor;
  probe.remove();
  const primaries = [];
  for (const element of document.querySelectorAll("button,a[href],[role=button]")) {
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || element.matches(":disabled,[aria-disabled=true]")) continue;
    if (!inView(element.getBoundingClientRect())) continue;
    if (element.closest("[inert]")) continue;
    // A chosen tab or chip is a state, not an action; the composer's Send is every chat's own and
    // shows filled only while there is text to send.
    if (element.matches("[aria-current]:not([aria-current=false]),[aria-pressed=true],[aria-selected=true],[data-pressed],[data-testid=composer-send]")) continue;
    if (getComputedStyle(element).backgroundColor === primaryFill) primaries.push(label(element));
  }
  // Filled buttons are pills (D142.3): a visible button filled with the primary or the destructive token
  // (bot-ui Button's default and destructive variants, or anything drawn like them) whose smallest
  // corner radius is under half its height. Disabled ones count (a disabled Save is still drawn); a
  // chosen chip is a state, as for one primary.
  probe.style.background = "var(--destructive-fill)";
  document.body.append(probe);
  const destructiveFill = getComputedStyle(probe).backgroundColor;
  probe.remove();
  const squareFilled = [];
  for (const element of document.querySelectorAll("button,a[href],[role=button]")) {
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const box = element.getBoundingClientRect();
    if (!inView(box) || element.closest("[inert]")) continue;
    if (element.matches("[aria-current]:not([aria-current=false]),[aria-pressed=true],[aria-selected=true],[data-pressed]")) continue;
    const style = getComputedStyle(element);
    const fill = style.backgroundColor === primaryFill ? "" : style.backgroundColor === destructiveFill ? " (destructive)" : null;
    if (fill === null) continue;
    const corner = (value: string, side: number) => (value.endsWith("%") ? (parseFloat(value) / 100) * side : parseFloat(value));
    const radius = Math.min(...[style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius, style.borderBottomRightRadius].map((value) => corner(value.split(" ")[0]!, box.height)));
    if (radius < box.height / 2 - 0.5) squareFilled.push(`${label(element)}${fill} ${Math.round(box.height)}px tall, radius ${Math.round(radius)}px`);
  }
  // A settings group whose rows disagree about the icon tile: their titles start at two places.
  const mixedIcons = [];
  for (const group of document.querySelectorAll("[data-slot=settings-group]")) {
    if (!inView(group.getBoundingClientRect())) continue;
    // Its own rows (a SwitchRow wraps its row in a label), never a row nested in another row or another group.
    const rows = [...group.querySelectorAll("[data-slot=settings-row]")].filter((row) => row.closest("[data-slot=settings-group]") === group && !row.parentElement?.closest("[data-slot=settings-row]"));
    const withIcon = rows.filter((row) => row.querySelector("[data-slot=settings-row-icon]"));
    if (withIcon.length > 0 && withIcon.length < rows.length) mixedIcons.push(rows.filter((row) => !withIcon.includes(row)).map((row) => (row.querySelector("h3")?.textContent ?? "?").trim().slice(0, 40)).join(", "));
  }
  // A card's stacked actions keep together: no line of words sits between two of its buttons.
  const splitActions = [];
  for (const footer of document.querySelectorAll("[data-stack]")) {
    if (!inView(footer.getBoundingClientRect())) continue;
    const parts = [...footer.children].filter((child) => child.checkVisibility()).map((child) => ({ button: child.matches("button,[role=button]") || child.querySelector(":scope > button") !== null, top: child.getBoundingClientRect().top, text: (child.textContent ?? "").trim().slice(0, 40) })).sort((a, b) => a.top - b.top);
    for (let index = 1; index < parts.length - 1; index += 1) {
      const part = parts[index]!;
      if (!part.button && parts.slice(0, index).some((other) => other.button) && parts.slice(index + 1).some((other) => other.button)) splitActions.push(part.text);
    }
  }
  // A short button label never breaks over two lines ("Not / now" in a squeezed row).
  const wrapped = [];
  for (const element of document.querySelectorAll("button,[role=button]")) {
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || !inView(element.getBoundingClientRect())) continue;
    // A pick tile (a face over its name, aria-pressed) wraps its name under the face by design.
    if (element.matches("[aria-pressed]")) continue;
    const text = (element.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text === "" || text.split(" ").length > 3) continue;
    // Its text's own line boxes (not an icon's or a face's), one line apart or more: a line break.
    const rects = [];
    const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = texts.nextNode(); node; node = texts.nextNode()) {
      if (!node.nodeValue?.trim() || node.parentElement?.closest(".sr-only,[aria-hidden=true]") || !node.parentElement?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) if (rect.width > 1) rects.push(rect);
    }
    const tops = rects.map((rect) => rect.top);
    const line = Math.min(...rects.map((rect) => rect.height));
    if (tops.length > 1 && Math.max(...tops) - Math.min(...tops) >= line * 0.9) wrapped.push(text);
  }
  // Words a box cuts off (type-scale): a text whose line boxes reach past an ancestor that hides its
  // overflow (hidden or clip, not a scroller, which can be scrolled to), and labels cut short on
  // purpose (an ellipsis, a line clamp). At a larger text size neither may appear where the same shot
  // at the default had none (--baseline): boxes grow, words are never capped.
  // A label is a name, a title or a control's words. A secondary line (in the muted or faint ink:
  // a chat's last message, a group's members, a row's detail) is one line by design (calm-ui §0.2),
  // and so is a text inside [data-one-line] (a page's title in a one-line header): those may cut
  // sooner at a larger text size, since the whole text is a tap away.
  const clipped = [];
  const cut = [];
  const words = (element: Element) => (element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 48);
  const ink = (token: string) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${token})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  };
  const secondary = new Set([ink("--muted-foreground"), ink("--faint")]);
  for (const element of document.body.querySelectorAll("*")) {
    if (!inView(element.getBoundingClientRect()) || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const style = getComputedStyle(element);
    const clamped = style.webkitLineClamp !== "none" && style.webkitLineClamp !== "" && element.scrollHeight > element.clientHeight + 1;
    const ellipsis = style.textOverflow === "ellipsis" && element.scrollWidth > element.clientWidth + 1;
    if (!(clamped || ellipsis) || words(element) === "") continue;
    // The box that cuts can be the line's wrapper: one holding a [data-one-line] line is that line.
    if (secondary.has(style.color) || element.closest("[data-one-line]") || element.querySelector("[data-one-line]")) continue;
    cut.push(words(element));
  }
  const seenClip = new Set();
  const textWalker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = textWalker.nextNode(); node; node = textWalker.nextNode()) {
    const owner = node.parentElement;
    if (!node.nodeValue?.trim() || !owner || seenClip.has(owner)) continue;
    if (owner.closest(".sr-only,[aria-hidden=true],svg,[data-sonner-toaster]") || !owner.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1 || !inView(rect)) continue;
    for (let up: Element | null = owner; up && up !== document.body; up = up.parentElement) {
      const style = getComputedStyle(up);
      const x = style.overflowX;
      const y = style.overflowY;
      if (x === "visible" && y === "visible") continue;
      // A scroller shows the rest on a scroll; past it nothing clips this text that a person can't reach.
      if (["auto", "scroll"].includes(x) || ["auto", "scroll"].includes(y)) break;
      // Cut short on purpose (counted above), a fold that fades its end out ("Show more"), or a 1px
      // visually-hidden box.
      if (style.textOverflow === "ellipsis" || (style.webkitLineClamp !== "none" && style.webkitLineClamp !== "")) break;
      if ((style.maskImage && style.maskImage !== "none") || (style.webkitMaskImage && style.webkitMaskImage !== "none")) break;
      const box = up.getBoundingClientRect();
      if (box.width <= 1 || box.height <= 1) break;
      const left = box.left + up.clientLeft;
      const top = box.top + up.clientTop;
      const outX = x !== "visible" && (rect.left < left - 1 || rect.right > left + up.clientWidth + 1);
      const outY = y !== "visible" && (rect.top < top - 1 || rect.bottom > top + up.clientHeight + 1);
      if (outX || outY) {
        seenClip.add(owner);
        clipped.push(words(owner));
        break;
      }
    }
  }
  // An open dialog's buttons that act (its footer's, else its filled ones) are on screen and take a
  // tap where they are, or sit in a scroller inside the dialog that brings them into view.
  const unreachable = [];
  // The topmost open dialog only (the last one shown): one under it is covered by design.
  const open = [...document.querySelectorAll("[role=dialog],[role=alertdialog]")].filter((popup) => popup.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && inView(popup.getBoundingClientRect()));
  for (const popup of open.slice(-1)) {
    const footer = [...popup.querySelectorAll("[data-slot=dialog-footer] button,[data-slot=alert-dialog-footer] button,[data-slot=sheet-footer] button")];
    const acts = footer.length > 0 ? footer : [...popup.querySelectorAll("button")].filter((button) => /(?:^|\s)bg-(?:primary|destructive)(?:\s|$)/.test(button.className));
    for (const button of acts) {
      if (!button.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || button.matches(":disabled,[aria-disabled=true]")) continue;
      const box = button.getBoundingClientRect();
      const whole = box.top >= -0.5 && box.left >= -0.5 && box.bottom <= innerHeight + 0.5 && box.right <= innerWidth + 0.5;
      const at = whole ? document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) : null;
      if (whole && at !== null && (button.contains(at) || at.closest("button") === button)) continue;
      let scroller = false;
      for (let up = button.parentElement; up && up !== popup.parentElement; up = up.parentElement) {
        const { overflowX, overflowY } = getComputedStyle(up);
        if ((["auto", "scroll"].includes(overflowY) && up.scrollHeight > up.clientHeight + 1) || (["auto", "scroll"].includes(overflowX) && up.scrollWidth > up.clientWidth + 1)) scroller = true;
      }
      if (scroller) continue;
      unreachable.push(`${(button.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 32) || button.getAttribute("aria-label") || "a button"}${whole ? " (covered)" : ` (off screen: ${Math.round(box.top)}..${Math.round(box.bottom)} of ${innerHeight})`}`);
    }
  }
  // A finger has no keys: no shortcut chip on a control where the main pointer is coarse (a phone, a
  // touch tablet). A key named inside a sentence stays (it is part of what the sentence says), and so
  // does an option's letter (`data-mark`: a question card's A, B, C, also the picked option's fill).
  const keyHints = [];
  if (matchMedia("(pointer: coarse)").matches) {
    const seenControl = new Set();
    for (const kbd of document.querySelectorAll("kbd:not([data-mark])")) {
      const control = kbd.closest("button,a,[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox],[role=option],[data-slot=command-item]");
      if (control === null || seenControl.has(control) || !inView(kbd.getBoundingClientRect()) || !kbd.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      seenControl.add(control);
      keyHints.push(`${words(control).slice(0, 40)} [${words(kbd)}]`);
    }
  }
  // No empty room: a box inside a control that takes room and draws nothing because everything it
  // held is hidden (a mark or chip a coarse pointer hides while its column stays, so the words sit
  // behind a gap). A box drawn on purpose (its own fill, border or image), one with words of its own,
  // and a placeholder kept with `visibility: hidden` (its child still renders) are not empty.
  const emptyRoom = [];
  for (const control of document.querySelectorAll<HTMLElement>(CONTROL)) {
    if (!control.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || !inView(control.getBoundingClientRect())) continue;
    for (const box of control.querySelectorAll("*")) {
      if (box.childElementCount === 0 || box.closest("svg")) continue;
      const rect = box.getBoundingClientRect();
      if (rect.width < 12 || rect.height < 12 || !box.checkVisibility()) continue;
      if ([...box.children].some((child) => child.checkVisibility())) continue;
      if ([...box.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && (node.nodeValue ?? "").trim() !== "")) continue;
      const style = getComputedStyle(box);
      const fill = !["transparent", "rgba(0, 0, 0, 0)"].includes(style.backgroundColor);
      if (style.backgroundImage !== "none" || fill || parseFloat(style.borderTopWidth) + parseFloat(style.borderLeftWidth) > 0 || style.boxShadow !== "none") continue;
      emptyRoom.push(`${(control.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 40)} [${Math.round(rect.width)}x${Math.round(rect.height)} empty]`);
      break;
    }
  }
  // A card docked in the composer never lies over the chat header's controls. The phone-target probe
  // can't say so: a control whose centre is covered is no target there, and is left out.
  const overHeader: Array<string> = [];
  for (const card of document.querySelectorAll("[data-testid=decision-dock] [data-composer-banner-surface], [data-testid=room-dock] [data-composer-banner-surface]")) {
    const top = card.getBoundingClientRect();
    for (const control of document.querySelectorAll("[data-testid=chat-header] :is(button, a), [data-testid=chat-phone-header] :is(button, a), [data-testid=room-header] :is(button, a)")) {
      const box = control.getBoundingClientRect();
      const over = Math.round(Math.min(box.bottom, top.bottom) - Math.max(box.top, top.top));
      if (box.width > 0 && over > 0 && box.left < top.right && box.right > top.left) overHeader.push(`${label(control)} (by ${over} px)`);
    }
  }
  // Nothing scrolls sideways (a phone at 390 above all).
  const sideways = document.documentElement.scrollWidth > innerWidth + 1 ? document.documentElement.scrollWidth - innerWidth : 0;
  return { smallTargets: small, hitTargets, notTargets, lowContrast: low, primaries, squareFilled, mixedIcons, splitActions, wrapped, sideways, clipped: [...new Set(clipped)], cut: [...new Set(cut)], unreachable, keyHints, emptyRoom, overHeader };
}

/**
 * The phone-target probe's own check, on a planted page a phone's size, so a change to
 * the probe can neither hide a real small target nor bring back a control a finger cannot reach yet.
 * Named: a 24 px button in view, one in view inside a scroller, one scrolled away inside it and one
 * scrolled under its scroller's sticky bar (each measured where a scroll brings it), one whose grown
 * hit area a fixed bar cuts at its edge. Not named: 44 px
 * buttons (one of them half scrolled out of its scroller, above another button: whole once scrolled),
 * a 24 px button whose ::after makes 44 px, a 160 px tile with a play button 12 px right of its centre
 * (as a voice tile has). Not a target now: a 24 px button with a 44 px ::after
 * under an open fixed sheet. The key hints and empty room finders: a key chip on a button found, a key
 * in a sentence and an option's letter (`data-mark`) not; a box whose only child is not drawn found, a
 * placeholder kept with visibility: hidden and a box with its own fill not. Then the app's own key-hint
 * rule (theme.css) on a question card's shape at a coarse pointer: the chip hidden, the option's letter
 * (`kbd[data-mark]`) drawn, no empty room. Returns what came out wrong (empty: ok).
 */
/**
 * The app's own coarse-pointer rule that hides a shortcut chip (bot-ui theme.css): every
 * `@media (pointer: coarse)` rule that sets a `kbd` to display: none, as CSS text, or null if none.
 */
export function appKeyHintRules(css = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../packages/bot-ui/src/styles/theme.css"), "utf8")): string | null {
  const rules: Array<string> = [];
  for (const media of css.matchAll(/@media \(pointer: coarse\) \{/g)) {
    const open = css.indexOf("{", media.index);
    let depth = 0;
    let end = open;
    for (let index = open; index < css.length; index += 1) {
      if (css[index] === "{") depth += 1;
      if (css[index] === "}" && --depth === 0) {
        end = index;
        break;
      }
    }
    for (const rule of css.slice(open + 1, end).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = rule[1]!.replace(/\/\*[\s\S]*?\*\//g, "").trim();
      if (/\bkbd\b/.test(selector) && /display:\s*none/.test(rule[2]!)) rules.push(`${selector} {${rule[2]}}`);
    }
  }
  return rules.length === 0 ? null : `@media (pointer: coarse) { ${rules.join(" ")} }`;
}

export async function probeSelfCheck(): Promise<Array<string>> {
  const html = `<style>
    body { margin: 0; font: 16px sans-serif; }
    button { all: unset; box-sizing: border-box; position: absolute; display: block; background: #ccc; }
    .grown::after { content: ""; position: absolute; inset: -10px; }
  </style>
  <button data-testid="small" style="left: 20px; top: 20px; width: 24px; height: 24px">a</button>
  <button data-testid="big" style="left: 100px; top: 20px; width: 44px; height: 44px">b</button>
  <button class="grown" data-testid="grown" style="left: 200px; top: 30px; width: 24px; height: 24px">c</button>
  <div data-testid="scroller" style="position: absolute; left: 20px; top: 100px; width: 200px; height: 120px; overflow-y: auto">
    <div style="position: relative; height: 400px">
      <button data-testid="small-in-scroller" style="left: 10px; top: 10px; width: 24px; height: 24px">d</button>
      <button data-testid="scrolled-out" style="left: 10px; top: 90px; width: 44px; height: 44px">e</button>
      <button data-testid="small-scrolled-away" style="left: 60px; top: 300px; width: 24px; height: 24px">i</button>
    </div>
  </div>
  <button data-testid="tile" style="left: 120px; top: 380px; width: 160px; height: 120px">k</button>
  <button class="grown" data-testid="tile-play" style="left: 212px; top: 425px; width: 30px; height: 30px">l</button>
  <button data-testid="below" style="left: 0; top: 220px; width: 300px; height: 44px">f</button>
  <div data-scrolled="140" style="position: absolute; left: 240px; top: 100px; width: 140px; height: 120px; overflow-y: auto">
    <div style="position: sticky; z-index: 1; top: 0; height: 40px; margin-bottom: -40px; background: #eee"></div>
    <div style="position: relative; height: 400px">
      <button data-testid="small-under-sticky" style="left: 10px; top: 150px; width: 24px; height: 24px">j</button>
    </div>
  </div>
  <button class="grown" data-testid="edge-under-bar" style="left: 20px; top: 330px; width: 24px; height: 24px">g</button>
  <div style="position: fixed; left: 0; right: 0; top: 300px; height: 26px; background: #eee"></div>
  <button class="grown" data-testid="under-sheet" style="left: 20px; top: 560px; width: 24px; height: 24px">h</button>
  <div role="dialog" style="position: fixed; left: 0; right: 0; bottom: 0; height: 300px; background: #fff"></div>
  <button data-testid="with-key" style="left: 300px; top: 20px; width: 80px; height: 44px">Save<kbd>Ctrl+S</kbd></button>
  <p style="position: absolute; left: 310px; top: 240px; margin: 0; width: 80px">Press <kbd>Ctrl+K</kbd> to search</p>
  <button data-testid="with-mark" style="left: 295px; top: 330px; width: 90px; height: 44px"><kbd data-mark>A</kbd>Lisbon</button>
  <button data-testid="hollow" style="left: 295px; top: 380px; width: 90px; height: 44px; display: grid; grid-template-columns: 26px 1fr"><span style="width: 26px; height: 26px"><b style="display: none">B</b></span>Porto</button>
  <button data-testid="kept" style="left: 295px; top: 430px; width: 90px; height: 44px; display: grid; grid-template-columns: 26px 1fr"><span style="width: 26px; height: 26px"><b style="visibility: hidden">C</b></span>Faro</button>
  <button data-testid="dot" style="left: 295px; top: 480px; width: 90px; height: 44px; display: grid; grid-template-columns: 26px 1fr"><span style="width: 26px; height: 26px; background: #888; border-radius: 13px"><b style="display: none">D</b></span>Remote</button>
  <p style="position: absolute; left: 20px; top: 490px; margin: 0; color: rgb(170, 170, 170)">Pale rgb</p>
  <p style="position: absolute; left: 110px; top: 490px; margin: 0; color: color-mix(in srgb, black 30%, white)">Pale mix</p>
  <p style="position: absolute; left: 200px; top: 490px; margin: 0; color: oklch(0.8 0 0)">Pale oklch</p>
  <p style="position: absolute; left: 20px; top: 512px; margin: 0; color: black; background: color-mix(in oklab, black 80%, white)">Dark mix</p>
  <p style="position: absolute; left: 110px; top: 512px; margin: 0; color: color-mix(in srgb, black 90%, white)">Dark enough</p>
  <div inert style="position: absolute; left: 210px; top: 512px; color: #aaa">Pale inert</div>
  <label style="position: absolute; left: 290px; top: 512px; color: #aaa">Pale off<input type="checkbox" disabled></label>
  <label style="position: absolute; left: 20px; top: 370px; width: 90px; color: #aaa">Pale on<input type="checkbox" data-testid="on" style="display: block; margin: 0; width: 44px; height: 44px"></label>`;
  const browser = (await launchChrome()) as { newPage: (options: Record<string, unknown>) => Promise<Page>; close: () => void };
  try {
    const page = await browser.newPage({ width: 390, height: 844, mobile: true });
    // A phone's layout viewport (390 px wide), as the app's own meta tag gives it.
    await page.evaluate(`(document.head.innerHTML = '<meta name="viewport" content="width=device-width, initial-scale=1">', document.body.innerHTML = ${JSON.stringify(html)}, document.querySelectorAll("[data-scrolled]").forEach((node) => (node.scrollTop = Number(node.dataset.scrolled))), "noop")`);
    const found = (await page.evaluate(`(${auditPage.toString()})(44)`)) as { hitTargets: Array<{ testid: string }>; notTargets: Array<{ testid: string; why: string }>; keyHints: Array<string>; emptyRoom: Array<string>; lowContrast: Array<{ text: string }> };
    const named = found.hitTargets.map((target) => target.testid).toSorted();
    const skipped = found.notTargets.map((target) => `${target.testid} (${target.why})`).toSorted();
    const problems: Array<string> = [];
    const wantNamed = ["edge-under-bar", "small", "small-in-scroller", "small-scrolled-away", "small-under-sticky"];
    const wantSkipped = ["under-sheet (covered)"];
    if (named.join() !== wantNamed.join()) problems.push(`named ${JSON.stringify(named)}, want ${JSON.stringify(wantNamed)}`);
    if (skipped.join() !== wantSkipped.join()) problems.push(`not targets ${JSON.stringify(skipped)}, want ${JSON.stringify(wantSkipped)}`);
    // The key hints finder at a coarse pointer: the chip on a button is found, a key named in a sentence is not.
    const wantKeys = ["SaveCtrl+S [Ctrl+S]"];
    if ((found.keyHints ?? []).join() !== wantKeys.join()) problems.push(`key hints ${JSON.stringify(found.keyHints ?? null)}, want ${JSON.stringify(wantKeys)}`);
    // The empty room finder: a box whose only child is not drawn is found; an option's letter, a
    // placeholder kept with visibility: hidden and a box with its own fill are not.
    const wantEmpty = ["Porto [26x26 empty]"];
    if ((found.emptyRoom ?? []).join() !== wantEmpty.join()) problems.push(`empty room ${JSON.stringify(found.emptyRoom ?? null)}, want ${JSON.stringify(wantEmpty)}`);
    // The contrast finder reads a colour however the page wrote it (color-mix, oklch), as text and as its background.
    const wantLow = ["Dark mix", "Pale mix", "Pale oklch", "Pale on", "Pale rgb"];
    const low = found.lowContrast.map((entry) => entry.text).toSorted();
    if (low.join() !== wantLow.join()) problems.push(`low contrast ${JSON.stringify(low)}, want ${JSON.stringify(wantLow)}`);
    // The app's own rule on a page shaped like a question card at a coarse pointer: the chip goes and
    // the option's letter stays drawn in its column (hidden, it left the empty column this finds).
    const appRule = appKeyHintRules();
    if (appRule === null) problems.push("theme.css has no coarse-pointer rule that hides a kbd (the app's key-hint rule moved?)");
    else {
      const cardHtml = `<style>body { margin: 0; font: 16px sans-serif; } button { all: unset; box-sizing: border-box; position: absolute; display: grid; grid-template-columns: 26px 1fr; align-items: center; background: #ccc; } kbd { display: inline-flex; } ${appRule}</style>
      <button data-testid="card-option" style="left: 20px; top: 20px; width: 160px; height: 44px"><span style="display: flex; width: 26px; height: 26px; align-items: center; justify-content: center"><kbd data-mark>A</kbd></span>Lisbon</button>
      <button data-testid="card-chip" style="left: 20px; top: 80px; width: 160px; height: 44px">Save<kbd>Ctrl+S</kbd></button>`;
      await page.evaluate(`(document.body.innerHTML = ${JSON.stringify(cardHtml)}, "noop")`);
      const card = (await page.evaluate(`(${auditPage.toString()})(44)`)) as { keyHints: Array<string>; emptyRoom: Array<string> };
      const letterDrawn = (await page.evaluate(`document.querySelector("[data-mark]").checkVisibility()`)) as boolean;
      if (!letterDrawn) problems.push("the app's key-hint rule hides an option's letter (kbd[data-mark]) at a coarse pointer");
      if ((card.emptyRoom ?? []).length > 0) problems.push(`with the app's key-hint rule: empty room ${JSON.stringify(card.emptyRoom)}, want none`);
      if ((card.keyHints ?? []).length > 0) problems.push(`with the app's key-hint rule a shortcut chip is still drawn: ${JSON.stringify(card.keyHints)}`);
    }
    // A docked card over the header's button is found, whole cover or not; one under it is not.
    const docked = (top: number) => `<header data-testid="chat-header"><button data-testid="name" style="left: 100px; top: 10px; width: 120px; height: 40px">Name</button></header><div data-testid="decision-dock"><div data-composer-banner-surface style="position: absolute; left: 20px; top: ${top}px; width: 350px; height: 200px"></div></div>`;
    for (const [top, want] of [[5, "Name (by 40 px)"], [45, "Name (by 5 px)"], [50, ""]] as const) {
      await page.evaluate(`(document.body.innerHTML = ${JSON.stringify("<style>button { position: absolute; }</style>")} + ${JSON.stringify(docked(top))}, "noop")`);
      const over = ((await page.evaluate(`(${auditPage.toString()})(44)`)) as { overHeader: Array<string> }).overHeader.join();
      if (over !== want) problems.push(`a card at ${top} px over the header: ${JSON.stringify(over)}, want ${JSON.stringify(want)}`);
    }
    return problems;
  } catch (error) {
    return [`the check could not run: ${error instanceof Error ? error.message : String(error)}`];
  } finally {
    browser.close();
  }
}

/** The taste rules each shot's audit breaks (rules.json); with a baseline, also the words it clipped or cut that the baseline did not. */
export function tasteRules(counts: Record<string, unknown>, baseline: Record<string, { audit?: { clipped?: Array<string>; cut?: Array<string> } }> | null) {
  // The taste rules, from each shot's audit: one primary in view, one title edge per settings group, no sideways scroll.
  const broken: Array<{ shot: string; rule: string; what: string }> = [];
  for (const [shot, entry] of Object.entries(counts)) {
    const found = (entry as { audit?: { primaries?: Array<string>; lowContrast?: Array<{ text: string; ratio: number; ink: string; on: string; at: string }>; squareFilled?: Array<string>; hitTargets?: Array<{ control: string; testid: string; w: number; h: number; hitW: number; hitH: number }>; mixedIcons?: Array<string>; splitActions?: Array<string>; wrapped?: Array<string>; sideways?: number; clipped?: Array<string>; cut?: Array<string>; unreachable?: Array<string>; keyHints?: Array<string>; emptyRoom?: Array<string>; overHeader?: Array<string> } }).audit;
    if (!found) continue;
    if ((found.primaries?.length ?? 0) > 1) broken.push({ shot, rule: "one primary", what: found.primaries!.join(" | ") });
    for (const text of found.squareFilled ?? []) broken.push({ shot, rule: "filled buttons are pills", what: text });
    for (const target of found.hitTargets ?? []) {
      const excused = PHONE_TARGET_EXCEPTIONS.find((exception) => exception.shot.test(shot) && exception.testid.test(target.testid));
      if (!excused) broken.push({ shot, rule: "phone targets", what: `${target.control}: hits ${target.hitW}x${target.hitH} (box ${target.w}x${target.h})` });
    }
    for (const low of found.lowContrast ?? []) {
      if (CONTRAST_EXCEPTIONS.some((exception) => exception.shot.test(shot) && exception.text.test(low.text))) continue;
      broken.push({ shot, rule: "text contrast", what: `"${low.text}": ${low.ratio}:1 (${low.ink} on ${low.on}) in ${low.at}` });
    }
    for (const rows of found.mixedIcons ?? []) broken.push({ shot, rule: "settings icons", what: `no icon tile: ${rows}` });
    for (const text of found.splitActions ?? []) broken.push({ shot, rule: "actions together", what: `words between a card's buttons: ${text}` });
    for (const text of found.wrapped ?? []) broken.push({ shot, rule: "labels on one line", what: `a short button label wraps: ${text}` });
    if ((found.sideways ?? 0) > 0) broken.push({ shot, rule: "no sideways scroll", what: `${found.sideways} px wider than the window` });
    for (const text of found.unreachable ?? []) broken.push({ shot, rule: "dialog actions", what: `a dialog's button out of reach: ${text}` });
    for (const text of found.keyHints ?? []) broken.push({ shot, rule: "no key hints on touch", what: `a shortcut chip a finger can't press: ${text}` });
    for (const text of found.emptyRoom ?? []) broken.push({ shot, rule: "no empty room", what: `a control keeps room for something it does not draw: ${text}` });
    for (const text of found.overHeader ?? []) broken.push({ shot, rule: "card under the header", what: `a docked card lies over ${text}` });
    if (baseline !== null) {
      const before = baseline[shot]?.audit;
      if (before === undefined) broken.push({ shot, rule: "no clipped words", what: "the baseline has no such shot" });
      else {
        for (const text of found.clipped ?? []) if (!(before.clipped ?? []).includes(text)) broken.push({ shot, rule: "no clipped words", what: `a box cuts off "${text}"` });
        for (const text of found.cut ?? []) if (!(before.cut ?? []).includes(text)) broken.push({ shot, rule: "labels cut", what: `cut short where the baseline was whole: "${text}"` });
      }
    }
  }
  return broken;
}
