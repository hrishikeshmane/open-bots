// What host.mjs reads of a page before an act: whether a click's target is the visible element under
// its own centre and not in another site's frame (hitTest), the words a step names it by (labelOf),
// and the facts the secret-field check reads (fieldFacts). Reads through Playwright handles only; no
// host state.

/** Whether the element is the one under its own centre, visible, and not in another site's frame: null when it is, else why not. */
export async function hitTest(browser, handle) {
  const page = browser.page;
  const box = await handle.boundingBox();
  if (!box || box.width < 1 || box.height < 1) return { why: "It isn't visible." };
  const visible = await handle.evaluate((element) => {
    const style = getComputedStyle(element);
    const shown = typeof element.checkVisibility === "function" ? element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : style.visibility !== "hidden";
    return shown && Number(style.opacity) >= 0.1;
  });
  if (!visible) return { why: "It isn't visible." };
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const mainOrigin = originOf(page.url());
  let frame = await handle.ownerFrame();
  let target = handle;
  for (let depth = 0; frame && depth < 8; depth += 1) {
    if (frame !== page.mainFrame() && originOf(frame.url()) !== mainOrigin) return { why: "It is inside another site's frame." };
    let offset = { x: 0, y: 0 };
    if (frame !== page.mainFrame()) {
      // The frame's content box in page coordinates: its element's border box plus border and padding.
      const element = await frame.frameElement();
      const outer = await element.boundingBox();
      if (!outer) return { why: "It isn't visible." };
      const inset = await element.evaluate((node) => {
        const style = getComputedStyle(node);
        return { x: node.clientLeft + parseFloat(style.paddingLeft || "0"), y: node.clientTop + parseFloat(style.paddingTop || "0") };
      });
      offset = { x: outer.x + inset.x, y: outer.y + inset.y };
    }
    const hit = await target.evaluate((element, point) => {
      const root = element.getRootNode();
      const under = (typeof root.elementFromPoint === "function" ? root : document).elementFromPoint(point.x, point.y);
      return under !== null && (under === element || element.contains(under));
    }, { x: x - offset.x, y: y - offset.y });
    if (!hit) return { why: "Something else covers it." };
    if (frame === page.mainFrame()) return { point: { x, y } };
    target = await frame.frameElement();
    frame = frame.parentFrame();
  }
  return { why: "It is nested too deep in frames." };
}

export async function labelOf(handle) {
  return handle
    .evaluate((element) => (element.getAttribute("aria-label") || element.innerText || element.value || element.getAttribute("title") || element.tagName.toLowerCase()).trim().replace(/\s+/g, " ").slice(0, 60))
    .catch(() => "it");
}

/** The DOM facts the secret-field check reads, of the target (`locator`) or else the focused element. */
export async function fieldFacts(page, locator, timeout) {
  const read = (element) => {
    let field = element;
    while (field?.shadowRoot?.activeElement) field = field.shadowRoot.activeElement;
    if (!field || field === document.body || field === document.documentElement) return null;
    const label = field.getAttribute?.("aria-label") || (field.labels && field.labels[0] ? field.labels[0].textContent : "") || "";
    return { type: field.type ?? "", autocomplete: field.getAttribute?.("autocomplete") ?? "", name: field.getAttribute?.("name") ?? "", id: field.id ?? "", label: String(label).slice(0, 120), placeholder: field.getAttribute?.("placeholder") ?? "", tag: field.tagName };
  };
  return locator ? locator.evaluate(read, undefined, { timeout }) : page.evaluate(`(${read.toString()})(document.activeElement)`);
}

function originOf(url) {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}
