/**
 * Where OpenBots' own offers (PrimaryOffer, StarterOffer) sit in a home chat: once, in the flow,
 * after what was there when the offer first showed (the rows, and the rest of any turn already
 * under way: the intro's reply still coming). New messages come after it and it scrolls away with
 * the conversation; it never stays pinned under the newest reply (v0.7 §0).
 */

type PlacedRow = { readonly key: string; readonly kind: string; readonly runId?: string | null };

export interface OfferAnchor {
  /** The rows there when the offer first showed (but the transient "Working" row). */
  readonly keys: ReadonlySet<string>;
  /** Their turns, and any turn still running then: its later rows (a reply, its fold) stay before the offer. */
  readonly runs: ReadonlySet<string>;
}

const runOf = (row: PlacedRow): string | null => ("runId" in row && typeof row.runId === "string" ? row.runId : null);

/** The anchor for an offer showing now, over `feed`, with `activeRuns` still going. */
export function offerAnchor(feed: ReadonlyArray<PlacedRow>, activeRuns: ReadonlyArray<string> = []): OfferAnchor {
  const rows = feed.filter((row) => row.kind !== "pending");
  return { keys: new Set(rows.map((row) => row.key)), runs: new Set([...rows.flatMap((row) => runOf(row) ?? []), ...activeRuns]) };
}

/**
 * The feed with the offers in their place: after the last row the anchor holds (by key or turn),
 * else first. Without an anchor yet (the chat still syncing), at the end.
 */
export function placeOffers<Row extends PlacedRow>(feed: ReadonlyArray<Row>, offers: ReadonlyArray<Row>, anchor: OfferAnchor | null): ReadonlyArray<Row> {
  if (offers.length === 0) return feed;
  if (anchor === null) return [...feed, ...offers];
  const at = feed.findLastIndex((row) => anchor.keys.has(row.key) || (runOf(row) !== null && anchor.runs.has(runOf(row)!)));
  return [...feed.slice(0, at + 1), ...offers, ...feed.slice(at + 1)];
}
