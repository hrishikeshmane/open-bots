// What the Bot reads of its page (the `preview_snapshot` tool): Playwright's AI snapshot, the
// accessibility tree with `[ref=eN]` refs a later act passes as `locator: "aria-ref=eN"` (T3's
// shape, ServerBrowserPage.ts), headed by the page's address and title and capped near 20 KB
// like T3's. With `includeImage` a JPEG of the viewport (quality 60, at most 1280 wide) is written
// to the Bot's `shots/` and returned too, so the chat can show it.
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

/** T3's cap on a snapshot's text (MAX_VISIBLE_TEXT_LENGTH is near 20 KB). */
export const MAX_SNAPSHOT_TEXT = 20_000;
/** A shot's file name. */
export const SHOT_NAME = /^[A-Za-z0-9_-]{1,80}\.jpg$/;
const CALL_ID = /^[A-Za-z0-9_-]{1,80}$/;
export const JPEG_QUALITY = 60;

/** The shot's name for a tool call: `<callId>.jpg`, else `<ms>-<rand6>.jpg`. */
export function shotName(callId, { now = Date.now(), random = crypto.randomBytes } = {}) {
  if (typeof callId === "string" && CALL_ID.test(callId)) return `${callId}.jpg`;
  return `${now}-${random(6).toString("base64url").replace(/[^A-Za-z0-9]/g, "x").slice(0, 6)}.jpg`;
}

/**
 * The Playwright locator a T3-shaped target names (`locator`, else the legacy CSS `selector`),
 * or null when neither is given. A stale `aria-ref` fails when it is used, with Playwright's error.
 */
export function targetLocator(page, input) {
  const selector = input?.locator ?? input?.selector;
  if (selector === undefined || selector === null) return null;
  const text = String(selector).trim();
  const ref = /^aria-ref\s*=\s*(\S+)$/.exec(text)?.[1];
  if (ref !== undefined) {
    if (!/^(?:f\d+)?e\d+$/.test(ref)) throw Object.assign(new Error("That element ref isn't one from a snapshot. Take a fresh snapshot and use its locator."), { code: "bad_args" });
    return page.locator(`aria-ref=${ref}`);
  }
  return input.locator !== undefined ? page.locator(text) : page.locator(`css=${text}`);
}

/**
 * Chrome's answer to a command sent while a tab is between pages: just after a cross-site address
 * committed, the tab's old page is no longer active and its new one not yet. The command did nothing.
 */
export function betweenPages(error) {
  return /Not attached to an active page/i.test(String(error?.message ?? error));
}

/** Playwright's and Chrome's words for what went wrong, as the Bot or the owner should read them. */
export function friendlyError(error) {
  const message = String(error?.message ?? error);
  if (betweenPages(message)) return "The page was still changing. Try again.";
  if (/aria-ref|No element matches|does not match any element|Element is not attached|stale/i.test(message)) return "That element is gone or the ref is stale. Take a fresh snapshot and use its locator.";
  if (/strict mode violation/i.test(message)) return "That locator matches more than one element. Use a ref from a fresh snapshot.";
  if (/Timeout \d+ms exceeded|TimeoutError/i.test(message)) return "The page didn't get there in time.";
  if (/ERR_BLOCKED_BY_CLIENT/.test(message)) return "The browser stopped that page.";
  if (/ERR_TUNNEL_CONNECTION_FAILED|ERR_PROXY|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION/.test(message)) return "The site could not be reached.";
  return message.split("\n")[0].replace(/^\w+\.\w+:\s*/, "").slice(0, 300);
}

/** Writes a viewport JPEG into `shotsDir` as `name` (0600); returns the bytes. */
export async function takeShot(page, shotsDir, name) {
  if (!SHOT_NAME.test(name)) throw new Error(`internal: shot name ${JSON.stringify(name)}`);
  const jpeg = await page.screenshot({ type: "jpeg", quality: JPEG_QUALITY, timeout: 10_000 });
  fs.mkdirSync(shotsDir, { recursive: true, mode: 0o700 });
  const file = path.join(shotsDir, name);
  fs.writeFileSync(`${file}.tmp`, jpeg, { mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file);
  return jpeg;
}

/**
 * The snapshot result: `{ text, image?, shot? }`. `text` starts with the page's address and title
 * (the browser's, not the page's claims), then the tree.
 */
export async function snapshot(page, { includeImage = false, shotsDir = null, callId = null, timeoutMs = 10_000 } = {}) {
  const tree = await page.ariaSnapshot({ mode: "ai", timeout: timeoutMs });
  const title = await page.title().catch(() => "");
  const capped = tree.length > MAX_SNAPSHOT_TEXT ? `${tree.slice(0, MAX_SNAPSHOT_TEXT)}\n… (the rest of the page is left out: scroll, then take another snapshot)` : tree;
  const result = { text: `url: ${page.url()}\ntitle: ${title}\n${capped}` };
  if (includeImage && shotsDir) {
    const name = shotName(callId);
    const jpeg = await takeShot(page, shotsDir, name);
    result.image = { mimeType: "image/jpeg", data: jpeg.toString("base64") };
    result.shot = name;
  }
  return result;
}

/** An input's or textarea's DOM facts, in the page (the shape gates.mjs `secretField` reads). */
const fieldFactsOf = (field) => {
  const label = field.getAttribute?.("aria-label") || (field.labels && field.labels[0] ? field.labels[0].textContent : "") || "";
  return { type: field.type ?? "", autocomplete: field.getAttribute?.("autocomplete") ?? "", name: field.getAttribute?.("name") ?? "", id: field.id ?? "", label: String(label).slice(0, 120), placeholder: field.getAttribute?.("placeholder") ?? "", tag: field.tagName, filled: typeof field.value === "string" && field.value !== "" };
};

/** Empties a field the way typing would, so the page's own state (a framework's) sees it too. */
const emptyField = (field) => {
  field.value = "";
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.dispatchEvent(new Event("change", { bubbles: true }));
};

/**
 * Empties every filled secret field (`isSecret`: gates.mjs `secretField`) in every frame of
 * `page`, open shadow roots included (Playwright's CSS pierces them): after Take over the Bot
 * never reads what the owner typed into a password, code or card field. Returns how many it
 * emptied; a frame that goes away meanwhile is skipped.
 */
export async function clearSecretFields(page, isSecret) {
  let cleared = 0;
  for (const frame of page.frames()) {
    const handles = await frame.$$("input, textarea").catch(() => []);
    for (const handle of handles) {
      try {
        const facts = await handle.evaluate(fieldFactsOf);
        if (facts?.filled && String(facts.type).toLowerCase() !== "hidden" && isSecret(facts)) {
          await handle.evaluate(emptyField);
          cleared += 1;
        }
      } catch {
        // detached meanwhile
      } finally {
        await handle.dispose().catch(() => {});
      }
    }
  }
  return cleared;
}

/** `{ width, height }` of a baseline or progressive JPEG (its first SOF marker), or null. */
export function jpegSize(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) return null;
    const marker = buffer[offset + 1];
    const length = buffer.readUInt16BE(offset + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
    }
    offset += 2 + length;
  }
  return null;
}
