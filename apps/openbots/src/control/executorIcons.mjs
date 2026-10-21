// App icons from OpenBots' own origin (research 22 §8). Executor's catalog names each app's icons
// as content-hashed files on catalog.executor.sh (`/icons/<16 hex>.<svg|png|webp>`, immutable); the
// launcher fetches one the first time a page asks for it, keeps it under <state>/executor/icon-cache,
// and serves it on `GET /v1/executor/icons/:file` with the same bearer and Origin rules as every
// other route. So a page never loads a remote image, and an icon is fetched once per computer.
// Installed apps carry their own icons as `data:` URIs (`appIcons`), passed through as they are.
import * as path from "node:path";

import { Reply } from "./bots.mjs";
import { ensureRoot, GuardError, readManaged, writeManaged } from "./fsguard.mjs";

/** Where Executor's catalog keeps its icons. */
export const ICON_ORIGIN = "https://catalog.executor.sh/icons/";
export const ICON_FILE = /^[0-9a-f]{16}\.(svg|png|webp)$/;
const MIME = { svg: "image/svg+xml", png: "image/png", webp: "image/webp" };
/** An icon file is small (the feed's largest is ~40 KB); anything bigger is refused. */
export const MAX_ICON_BYTES = 256 * 1024;
/** A `data:` icon an installed app carries (Executor caps its own at 32 KB). */
const MAX_DATA_ICON = 48 * 1024;
const DATA_ICON = /^data:image\/(svg\+xml|png|webp);base64,[A-Za-z0-9+/=]+$/;

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const themeOf = (icon) => (icon.theme === "light" || icon.theme === "dark" ? icon.theme : null);

/** The icon file a catalog `src` names (`4a255e631f5e08a0.svg`), or null for any other address. */
export function iconFile(src) {
  if (typeof src !== "string" || !src.startsWith(ICON_ORIGIN)) return null;
  const file = src.slice(ICON_ORIGIN.length);
  return ICON_FILE.test(file) ? file : null;
}

/** A catalog entry's icons as OpenBots' route: `[{ url: "/v1/executor/icons/<file>", theme }]`, at most 4. */
export function catalogIcons(icons) {
  return (Array.isArray(icons) ? icons : [])
    .filter(isRecord)
    .flatMap((icon) => {
      const file = iconFile(icon.src);
      return file === null ? [] : [{ url: `/v1/executor/icons/${file}`, theme: themeOf(icon) }];
    })
    .slice(0, 4);
}

/** An installed app's own icons (`requirements.icons`): `data:` images only, small, with their theme. */
export function appIcons(icons) {
  return (Array.isArray(icons) ? icons : [])
    .filter(isRecord)
    .flatMap((icon) => (typeof icon.src === "string" && icon.src.length <= MAX_DATA_ICON && DATA_ICON.test(icon.src) ? [{ url: icon.src, theme: themeOf(icon) }] : []))
    .slice(0, 4);
}

/** Where icons come from: the catalog's host; a DEV launcher's QA may point it at a local stand-in. */
function iconOrigin(paths) {
  const dev = paths.dev === true ? process.env.OPEN_BOTS_DEV_APP_ICONS_URL : undefined;
  if (typeof dev === "string" && /^http:\/\/127\.0\.0\.1:\d+\/(?:[a-z0-9-]+\/)*$/.test(dev)) return dev;
  return ICON_ORIGIN;
}

const inflight = new Map();

/** `{ bytes, mime }` for an icon file: the cached copy, else fetched once and cached (0600, atomic). */
export async function readIcon(paths, file, { fetchImpl = globalThis.fetch } = {}) {
  if (typeof file !== "string" || !ICON_FILE.test(file)) throw new GuardError(400, "not an app icon");
  const mime = MIME[file.split(".").pop()];
  const root = ensureRoot(paths.executorDir ?? path.join(paths.root, "executor"));
  const cached = readManaged(root, ["icon-cache", file], { maxBytes: MAX_ICON_BYTES });
  if (cached !== null) return { bytes: new Uint8Array(cached), mime };
  if (!inflight.has(file)) {
    const pending = (async () => {
      let response;
      try {
        response = await fetchImpl(new URL(file, iconOrigin(paths)), { redirect: "error", signal: AbortSignal.timeout(10_000), headers: { accept: mime } });
      } catch {
        throw new GuardError(502, "the icon couldn't be fetched");
      }
      if (!response.ok) throw new GuardError(response.status === 404 ? 404 : 502, "no such icon");
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length === 0 || bytes.length > MAX_ICON_BYTES) throw new GuardError(502, "the icon is empty or too large");
      writeManaged(root, ["icon-cache", file], bytes);
      return bytes;
    })().finally(() => inflight.delete(file));
    inflight.set(file, pending);
  }
  return { bytes: await inflight.get(file), mime };
}

/**
 * GET /v1/executor/icons/:file. The bytes with their own type, cached by the browser for good (the
 * name is the content's hash). An SVG is served with a CSP that runs nothing; bot-web shows it in
 * an <img> (from a blob), never inline.
 */
export async function iconReply(paths, file, options) {
  const { bytes, mime } = await readIcon(paths, file, options);
  return new Reply(bytes, {
    "content-type": mime,
    "x-openbots-mime": mime,
    "cache-control": "private, max-age=31536000, immutable",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    "access-control-expose-headers": "etag, x-openbots-mime",
  });
}
