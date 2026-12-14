/**
 * Local slugs for Bots and Rooms: the folder name (bots/<slug>) and the URL segment
 * (/bots/<slug>, /rooms/<slug>).
 */

/**
 * Second URL segments under /bots and /rooms that are system pages, never slugs (e.g. /bots/new).
 * bot-web's shell derives its selection from the URL with this list, and `uniqueSlug` never
 * hands one out.
 */
export const RESERVED_SEGMENTS: ReadonlySet<string> = new Set([
  "new",
  "import",
  "export",
  "templates",
  "archived",
  "hidden",
  "settings",
  "search",
  "pinned",
]);

/** True for a segment that names a system page (case-insensitive). */
export function isReservedSegment(segment: string): boolean {
  return RESERVED_SEGMENTS.has(segment.toLowerCase());
}

/**
 * A slug's segment in an address (/bots/<segment>, /rooms/<segment>). No new slug is ever a
 * reserved word, but a Bot folder made by hand or a room saved before the words were reserved can
 * be: its address carries a "~" first, which no slug has (`/bots/~new`), so it never opens the
 * system page and the system page never opens it. Every other slug is its own segment.
 */
export const slugSegmentOf = (slug: string): string => (isReservedSegment(slug) ? `~${slug}` : slug);

/** The slug an address segment names (`slugSegmentOf` undone). */
export const slugOfSegment = (segment: string): string => (segment.startsWith("~") ? segment.slice(1) : segment);

/** Turns a display name into a Bot/Room slug: lowercase ascii, dashes, max 48 chars. */
export function slugify(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return slug.length > 0 ? slug : "bot";
}

/** Appends -2, -3… until the slug is neither in `taken` nor a reserved segment. */
export function uniqueSlug(base: string, taken: ReadonlySet<string>): string {
  const free = (candidate: string) => !taken.has(candidate) && !isReservedSegment(candidate);
  if (free(base)) return base;
  for (let n = 2; ; n += 1) {
    const suffix = `-${n}`;
    const candidate = `${base.slice(0, 48 - suffix.length)}${suffix}`;
    if (free(candidate)) return candidate;
  }
}
