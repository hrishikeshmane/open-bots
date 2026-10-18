import { isReservedSegment } from "@open-bots/bot-kit/domain";

/**
 * The slug of a Bot's home chat route, exactly `/bots/<slug>` (a trailing slash allowed), or
 * null: the Bot's other pages (`/bots/<slug>/apps`, `/edit`…) and system pages (`/bots/new`)
 * never send its creation intro (IntroSender.tsx).
 */
export function chatSlugOf(pathname: string): string | null {
  const match = /^\/bots\/([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  let slug: string;
  try {
    slug = decodeURIComponent(match[1]!);
  } catch {
    return null;
  }
  return isReservedSegment(slug) ? null : slug;
}
