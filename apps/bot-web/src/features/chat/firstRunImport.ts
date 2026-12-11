/**
 * SEAM(unit import): "bring in what you had in another coding tool" for OpenBot's first run.
 *
 * The import itself lives in its own module (not built here). When it lands, this one function
 * calls it and returns a short summary of what came in: a title line and a few bullet lines. The
 * first run shows a summary as one more Bot bubble after its card of starter jobs (FirstRun.tsx,
 * bot-kit `firstRunBubbles` `imported`). Null means nothing to say, and no bubble shows.
 *
 * Asked once per Bot when its home chat opens with a first run. It must not throw for "nothing
 * was imported"; a rejection is treated as null.
 */
import type { FirstRunImported } from "@open-bots/bot-kit/bots";

export type FirstRunImportSummary = FirstRunImported;

export async function firstRunImportSummary(_input: { readonly botSlug: string }): Promise<FirstRunImportSummary | null> {
  return null;
}
