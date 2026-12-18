/**
 * Where OpenBots' own offers (PrimaryOffer, StarterOffer) sit in a home chat: once, in the flow,
 * after what was there when the offer first showed (the rows, and the rest of any turn already
 * under way: the intro's reply still coming). New messages come after it and it scrolls away with
 * the conversation; it never stays pinned under the newest reply (v0.7 §0). Each offer keeps its
 * own place: one that waited for an earlier one (offerQueue.ts) shows where the chat is when it
 * comes, after the earlier one.
 */

type PlacedRow = { readonly key: string; readonly kind: string; readonly runId?: string | null; readonly offer?: string };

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

const ROUTINES_CREATED = /^event:routines?-created:/u;

/**
 * Where a template Bot's starter offer first showed, read from the chat itself so it is the same
 * on every visit: after the "Created routines" chip the Bot was made with and the turn under it
 * (the intro's reply), before the first message of yours. Null without that chip in the feed.
 * Anchored by the page alone, an offer still unanswered came back under the newest message each
 * time the chat was opened, between a question or an approval and the composer.
 */
export function starterHome(feed: ReadonlyArray<PlacedRow>): OfferAnchor | null {
  const chip = feed.findIndex((row) => row.kind === "chip" && ROUTINES_CREATED.test(row.key));
  if (chip === -1) return null;
  let end = chip + 1;
  while (end < feed.length && feed[end]!.kind !== "user" && feed[end]!.kind !== "pending" && feed[end]!.kind !== "offer") end += 1;
  return offerAnchor(feed.slice(0, end));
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

/**
 * Each offer's anchor: the ones already known kept, one taken now for each offer that has none,
 * over the feed with the offers before it already in their places (so a later offer never lands
 * above an earlier one). The same map back when nothing is new.
 */
export function offerAnchors<Row extends PlacedRow>(
  feed: ReadonlyArray<Row>,
  offers: ReadonlyArray<Row>,
  known: ReadonlyMap<string, OfferAnchor>,
  activeRuns: ReadonlyArray<string> = [],
): ReadonlyMap<string, OfferAnchor> {
  if (offers.every((offer) => known.has(offer.key))) return known;
  const anchors = new Map(known);
  let placed: ReadonlyArray<Row> = feed;
  for (const offer of offers) {
    // A starter offer alone has a place of its own in the chat; one that waited for another offer
    // comes where the chat is when it comes (offerQueue.ts), never above the first.
    const home = offers.length === 1 && offer.offer === "starter" ? starterHome(feed) : null;
    if (!anchors.has(offer.key)) anchors.set(offer.key, home ?? offerAnchor(placed, activeRuns));
    placed = placeOffers(placed, [offer], anchors.get(offer.key)!);
  }
  return anchors;
}

/** The feed with each offer in its own place, in order; an offer with no anchor yet goes at the end. */
export function placeEachOffer<Row extends PlacedRow>(feed: ReadonlyArray<Row>, offers: ReadonlyArray<Row>, anchors: ReadonlyMap<string, OfferAnchor> | null): ReadonlyArray<Row> {
  let placed = feed;
  for (const offer of offers) placed = placeOffers(placed, [offer], anchors?.get(offer.key) ?? null);
  return placed;
}
