// A hand on a phone, for a page from cdp.mjs opened 390 wide: every press is a real touch at the
// point a finger would hit, with what that press found and what moved after it.
//
//   const hand = await phoneHand(page);
//   await hand.tap("[data-testid=composer-send]", "Send");
//   await hand.type("[data-testid=composer-input]", "Composer", "Hello");   // taps the field, the keyboard comes up
//   hand.taps      each press: { what, swipes (to bring it on screen), x, y, width, height, hit, wide, tall (a 40 px reach), moved }
//   hand.jumps     each layout shift nobody pressed for (Chrome's own layout-shift entries, input's excluded)
//   hand.screens   each look(): the phone audit's findings and what the keyboard covers
//
// A press that lands on something else is an error, never worked around with el.click(). Chrome has no
// software keyboard: `type` takes its height off the screen while the field has the focus, which is
// what `interactive-widget=resizes-content` does on Android. iOS slides its keyboard over the page instead.
import { IPHONE_INSETS, phoneAudit } from "./phoneAudit.mjs";

export const PHONE = { width: 390, height: 844 };
/** An iPhone's keyboard with its suggestion bar, in CSS px. */
const KEYBOARD = 336;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const NAME = `(node) => {
  const el = node?.nodeType === 1 ? node : node?.parentElement;
  if (!el) return "(gone)";
  const named = el.closest("[data-testid],[aria-label]") ?? el;
  return (named.getAttribute("data-testid") ?? named.getAttribute("aria-label") ?? named.tagName.toLowerCase()) + " " + JSON.stringify((el.innerText ?? "").replace(/\\s+/g, " ").trim().slice(0, 40));
}`;
/** Installed before the page's own scripts, so a shift on the first paint counts too. */
const WATCH = `(() => {
  const name = ${NAME};
  window.__shifts = [];
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      const box = (rect) => [rect.x, rect.y, rect.width, rect.height].map(Math.round);
      window.__shifts.push({ at: Math.round(entry.startTime), value: Math.round(entry.value * 10000) / 10000, afterInput: entry.hadRecentInput, moved: entry.sources.map((source) => ({ what: name(source.node), from: box(source.previousRect), to: box(source.currentRect) })) });
    }
  }).observe({ type: "layout-shift", buffered: true });
})()`;

export async function phoneHand(page) {
  const insets = IPHONE_INSETS.portrait;
  const taps = [];
  const jumps = [];
  const screens = [];
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: WATCH });
  await page.send("Emulation.setSafeAreaInsetsOverride", { insets });
  const size = (height) => page.send("Emulation.setDeviceMetricsOverride", { width: PHONE.width, height, deviceScaleFactor: 2, mobile: true });
  /** The shifts since the last call; a page that has just been replaced has none yet. */
  const shifts = () => page.evaluate("(window.__shifts ?? []).splice(0)").catch(() => []);
  const settle = async (after) => {
    for (const shift of await shifts()) if (!shift.afterInput) jumps.push({ after, ...shift });
  };

  /** One swipe of a finger from `from` by [dx, dy], then the time its glide takes. */
  async function swipe(from, [dx, dy]) {
    const at = (step) => [{ x: Math.round(from.x + (dx * step) / 12), y: Math.round(from.y + (dy * step) / 12), id: 1, radiusX: 4, radiusY: 4, force: 1 }];
    await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
    for (let step = 1; step <= 12; step += 1) {
      await page.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(step) });
      await sleep(16);
    }
    await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await sleep(500);
  }
  /** Swipes what holds `selector` until all of it is on the screen; how many swipes that took. */
  async function reach(selector) {
    for (let swipes = 0; swipes < 12; swipes += 1) {
      const off = await page.evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return null;
        const r = el.getBoundingClientRect();
        const sideways = r.left < 0 || r.right > innerWidth;
        if (!sideways && r.top >= 0 && r.bottom <= innerHeight) return null;
        let box = el.parentElement;
        const scrolls = (node) => sideways ? node.scrollWidth > node.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(node).overflowX) : node.scrollHeight > node.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(node).overflowY);
        while (box && !scrolls(box)) box = box.parentElement;
        const b = (box ?? document.documentElement).getBoundingClientRect();
        const left = Math.max(0, b.left), right = Math.min(innerWidth, b.right), top = Math.max(0, b.top), bottom = Math.min(innerHeight, b.bottom);
        const by = sideways ? [(r.left < 0 ? 0.7 : -0.7) * (right - left), 0] : [0, (r.top < 0 ? 0.6 : -0.6) * (bottom - top)];
        return { x: (left + right) / 2 - by[0] / 2, y: (top + bottom) / 2 - by[1] / 2, by };
      })()`);
      if (off === null) return swipes;
      await swipe(off, off.by);
    }
    return 12;
  }

  async function tap(selector, what) {
    await page.waitFor(selector);
    await settle(`before ${what}`);
    const swipes = await reach(selector);
    // Where it is once it has stopped moving. Around the message box the pill it sits in counts: a press there puts the cursor in it (Composer focusField).
    const read = `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const name = ${NAME};
      const own = (x, y) => { const at = document.elementFromPoint(x, y); return at !== null && (el === at || el.contains(at) || el.matches("[data-testid=composer-input]") && at.contains(el) && at.closest("[data-testid=composer]") !== null); };
      const x = r.x + r.width / 2, y = r.y + r.height / 2;
      // How far a finger may land along one line through the middle and still press it (the audit's 40 px, wherever they lie).
      const reach = (dx, dy) => { let px = 0; for (const way of [-1, 1]) for (let step = 1; step <= 40 && own(x + dx * way * step, y + dy * way * step); step += 1) px += 1; return px; };
      return { x: Math.round(x), y: Math.round(y), width: Math.round(r.width), height: Math.round(r.height), hit: own(x, y), wide: reach(1, 0) >= 40, tall: reach(0, 1) >= 40, under: name(document.elementFromPoint(x, y)) };
    })()`;
    let spot = null;
    for (let last = "", tries = 0; tries < 40; tries += 1) {
      const next = await page.evaluate(read);
      const at = JSON.stringify(next);
      if (next?.hit && at === last) {
        spot = next;
        break;
      }
      last = at;
      spot = next;
      await sleep(60);
    }
    const row = { what, swipes, ...spot };
    taps.push(row);
    if (!spot?.hit) throw new Error(`a finger can't press ${what} (${selector}): ${spot === null ? "it is gone" : `${spot.under} is on top at ${spot.x},${spot.y}`}`);
    await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: spot.x, y: spot.y, id: 1, radiusX: 4, radiusY: 4, force: 1 }] });
    await sleep(60);
    await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await sleep(700);
    // Moving because it was pressed is not a jump; it is kept beside the press, to be read.
    const after = await shifts();
    row.moved = after.filter((shift) => shift.afterInput && shift.value >= 0.02).map(({ value, moved }) => ({ value, moved }));
    for (const shift of after) if (!shift.afterInput) jumps.push({ after: what, ...shift });
    return row;
  }

  /** Taps the field, brings the keyboard up, types; leaves the keyboard up until `keyboardAway`. */
  async function type(selector, what, text) {
    await tap(selector, what);
    const focused = await page.evaluate(`document.activeElement === document.querySelector(${JSON.stringify(selector)})`);
    if (!focused) throw new Error(`a tap on ${what} did not put the cursor in it`);
    await size(PHONE.height - KEYBOARD);
    await sleep(350);
    await page.send("Input.insertText", { text });
    await sleep(200);
    const box = await page.evaluate(`(() => { const r = document.activeElement.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), screen: innerHeight }; })()`);
    if (box.top < 0 || box.bottom > box.screen) jumps.push({ after: what, covered: `the field is at ${box.top} to ${box.bottom} on the ${box.screen} px the keyboard leaves` });
    await shifts(); // the keyboard's own resize
  }
  async function keyboardAway() {
    await size(PHONE.height);
    await sleep(350);
    await shifts();
  }

  /** The phone audit of the screen as it is now. */
  async function look(label) {
    await settle(label);
    const found = await page.evaluate(`(${phoneAudit.toString()})(${JSON.stringify(insets)})`);
    screens.push({ label, found });
    return found;
  }
  return { taps, jumps, screens, tap, type, keyboardAway, look };
}
