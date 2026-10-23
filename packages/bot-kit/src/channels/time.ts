/** Epoch milliseconds as an ISO string: the one place channels makes a Date (pure: the caller's clock). */
// @effect-diagnostics-next-line globalDate:off
export const isoOf = (ms: number): string => new Date(ms).toISOString();
