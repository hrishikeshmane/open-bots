import { useMemo } from "react";

import { useBotDirectory } from "../../lib/bots";
import { useLeavingBots } from "../bots/deleteFlow";
import { useRosterSnapshot } from "../roster/useRoster";
import { landingBot } from "./landing";

export interface Landing {
  /** The Bot a landing opens (landing.ts), or null: none yet, every one hidden, or the directory still being read. */
  readonly slug: string | null;
  /** Bots that count (made, not being deleted); null while the directory is read. */
  readonly bots: number | null;
  /** Of those, the ones in the sidebar (not hidden). */
  readonly shown: number | null;
}

/** Where a landing goes, leaving out Bots whose delete runs now (deleteFlow). */
export function useLanding(): Landing {
  const directory = useBotDirectory();
  const roster = useRosterSnapshot();
  const order = roster.view.order;
  const leaving = useLeavingBots();
  return useMemo(() => {
    const records = directory.records
      .filter((record) => (record.spec !== null || record.project !== null) && !leaving.has(record.slug))
      .map((record) => ({ slug: record.slug, primary: record.state?.primary === true, hidden: record.state?.placement.hidden === true }));
    const known = directory.root !== null;
    // A cold "/" waits for the sidebar's order (pins, sections) before it picks: the directory's first
    // record is not the first row (e2e: it opened Chief, not the pinned Scout).
    const orderPending = roster.status !== "ready" && order.length === 0 && records.length > 0;
    return {
      slug: orderPending ? null : landingBot({ order: order.filter((row) => !leaving.has(row.slug)), records }),
      bots: known ? records.length : null,
      shown: known ? records.filter((record) => !record.hidden).length : null,
    };
  }, [directory.records, directory.root, order, roster.status, leaving]);
}

/** The Bot a landing opens (landing.ts), or null: none yet, or the directory is still being read. */
export function useLandingBot(): string | null {
  return useLanding().slug;
}
