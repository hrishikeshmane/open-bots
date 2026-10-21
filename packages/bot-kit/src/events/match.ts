/**
 * The owner's filter, checked without a model: repo, label, team, project and kind. The poller
 * already asks the app for the filter's things; this is the check that decides, so an answer that
 * holds more (another repo, no label, someone else's issue) never runs the routine. Pure.
 */
import { isoAt } from "../chat/format.ts";
import type { EventFilter, EventItem, PollState } from "./types.ts";

const same = (a: string | null | undefined, b: string) => typeof a === "string" && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Whether `item` is something `filter` asked for. */
export function matchEvent(filter: EventFilter, item: EventItem): boolean {
  if (item.app !== filter.app || item.kind !== filter.kind) return false;
  switch (filter.app) {
    case "github":
      if (!same(item.scope, filter.repo)) return false;
      if (filter.label !== null && !item.labels.some((label) => same(label, filter.label!))) return false;
      return true;
    case "linear":
      if (!same(item.scope, filter.team) && !same(item.scopeName, filter.team)) return false;
      // "Assigned to me": the query asked for mine; an answer that says someone else's never runs it.
      if (filter.kind === "assigned" && item.assignedToMe === false) return false;
      return true;
    case "sentry": {
      const project = filter.project.includes("/") ? filter.project.split("/")[1]! : filter.project;
      return same(item.scope, project);
    }
  }
}

/** How many event ids a trigger remembers (newest first). */
export const SEEN_LIMIT = 500;
/** Something that happened this long before the cursor was recorded is still new (clocks differ). */
export const SINCE_SLACK_MS = 5 * 60_000;
/** At most this many runs from one look at one trigger (a burst waits for the next look). */
export const MAX_POSTS_PER_LOOK = 5;

export const EMPTY_POLL_STATE: PollState = Object.freeze({ primed: false, seen: Object.freeze([]) as ReadonlyArray<string>, since: null });

/**
 * One look's items against what the trigger remembers. The first look records the cursor (every
 * id it sees, and since when) and delivers nothing: no backfill flood. Later looks deliver each
 * new id once (dedupe by id) when it matches the filter and didn't happen before the cursor;
 * every new id is remembered either way, so a non-matching one is never looked at again.
 * `deliver` is oldest first, at most MAX_POSTS_PER_LOOK; `later` the matches left for the next look.
 */
export function pollStep(state: PollState, items: ReadonlyArray<EventItem>, filter: EventFilter, nowMs: number): { readonly state: PollState; readonly deliver: ReadonlyArray<EventItem>; readonly later: number } {
  const unique = [...new Map(items.map((item) => [item.id, item] as const)).values()];
  if (!state.primed) {
    return { state: { primed: true, seen: unique.map((item) => item.id).slice(0, SEEN_LIMIT), since: isoAt(nowMs) }, deliver: [], later: 0 };
  }
  const seen = new Set(state.seen);
  const since = Date.parse(state.since ?? "") || 0;
  const fresh = unique.filter((item) => !seen.has(item.id));
  const matches = fresh.filter((item) => {
    if (!matchEvent(filter, item)) return false;
    const at = Date.parse(item.at ?? "");
    return !Number.isFinite(at) || at >= since - SINCE_SLACK_MS;
  });
  // Oldest first, so a burst's first events run first; at most a few per look.
  const ordered = matches.toSorted((a, b) => (Date.parse(a.at ?? "") || 0) - (Date.parse(b.at ?? "") || 0));
  const deliver = ordered.slice(0, MAX_POSTS_PER_LOOK);
  const held = new Set(ordered.slice(MAX_POSTS_PER_LOOK).map((item) => item.id));
  // Held matches stay unseen, so the next look delivers them.
  const remembered = [...fresh.filter((item) => !held.has(item.id)).map((item) => item.id), ...state.seen].slice(0, SEEN_LIMIT);
  return { state: { primed: true, seen: remembered, since: state.since }, deliver, later: held.size };
}
