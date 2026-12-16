/**
 * A number that changes once this browser's day does (just after local midnight), so what a page
 * derived with "now" (a chat's "Today 11:06 PM" stamp) is derived again and says "Yesterday"
 * without a reload. Put it in the memo's dependencies.
 */
import { useEffect, useReducer } from "react";

/** Milliseconds from `now` to this browser's next local midnight (a day of 23 or 25 hours included). */
export function msToNextDay(now: number): number {
  const at = new Date(now);
  return new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1).getTime() - now;
}

export function useDayTick(): number {
  const [tick, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const day = new Date().toDateString();
    // A little past midnight, so the day already reads as the new one.
    const timer = setTimeout(bump, msToNextDay(Date.now()) + 50);
    // A page that slept past midnight (a closed laptop) catches up when it is seen again.
    const seen = () => {
      if (document.visibilityState === "visible" && new Date().toDateString() !== day) bump();
    };
    document.addEventListener("visibilitychange", seen);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", seen);
    };
  }, [tick]);
  return tick;
}
