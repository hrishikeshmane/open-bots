/**
 * Where a landing opens (Home, a new pairing, setup's finish). Grok has no picker page: with any
 * Bot, the app opens one. The starred (primary) Bot, else the sidebar's first; the directory's
 * first visible Bot while the sidebar's order isn't known yet.
 */
export interface LandingCandidate {
  readonly slug: string;
  readonly primary?: boolean;
  readonly hidden?: boolean;
}

export function landingBot(input: { readonly order: ReadonlyArray<LandingCandidate>; readonly records: ReadonlyArray<LandingCandidate> }): string | null {
  const shown = input.order.filter((row) => row.hidden !== true);
  const pool = shown.length > 0 ? shown : input.records.filter((record) => record.hidden !== true);
  return (pool.find((row) => row.primary === true) ?? pool[0])?.slug ?? null;
}
