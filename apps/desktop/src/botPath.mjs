/**
 * A Bot's address in the web app, `/bots/<segment>`: bot-kit's `slugSegmentOf`
 * (packages/bot-kit/src/domain/slug.ts), copied because the desktop app is installed in its own
 * folder and imports nothing of the repo's. A Bot folder made by hand with a system page's name
 * (`new`, `settings`, …) lives at `/bots/~new`; every other slug is its own segment. The list is
 * kept equal to bot-kit's by scripts/test/desktopBotPath.test.mjs.
 */
export const RESERVED_SEGMENTS = Object.freeze(new Set(["new", "import", "export", "templates", "archived", "hidden", "settings", "search", "pinned"]));

/** The slug an address segment names (`/bots/~new` is the Bot `new`). */
export const slugOfSegment = (segment) => (segment.startsWith("~") ? segment.slice(1) : segment);

/** The path of a Bot's chat, or of a page under it (`rest` starts with "/"). */
export const botPath = (slug, rest = "") => `/bots/${encodeURIComponent(RESERVED_SEGMENTS.has(slug.toLowerCase()) ? `~${slug}` : slug)}${rest}`;
