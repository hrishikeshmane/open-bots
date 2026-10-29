/**
 * What needs you in the Bot panel (shell design §5 row 2): sections report it (a paused rule, an app
 * that isn't connected, a routine that failed or waits), and the panel's Needs you row says the first
 * in words and opens Bot settings at it. The panel (app/shell/DetailsPane) holds the reports; outside
 * it (Bot settings) a report goes nowhere.
 */
import { createContext, useContext, useEffect } from "react";

/** `report(id, label)`: the section `id` needs you (`label` says what, a sentence), or no longer (`null`). */
export type ReportAttention = (id: string, label: string | null) => void;

export const DetailsAttentionContext = createContext<ReportAttention | null>(null);

/** The panel's current reports, section id → what needs you. */
export const DetailsAttentionState = createContext<Readonly<Record<string, string>>>({});

/** A section says whether something in it needs you. Outside the panel, a no-op. */
export function useDetailsAttention(id: string, label: string | null): void {
  const report = useContext(DetailsAttentionContext);
  useEffect(() => {
    if (report === null) return;
    report(id, label);
    return () => report(id, null);
  }, [report, id, label]);
}

/** The order the Needs you row picks in: apps, then rules, then routines. */
export const ATTENTION_ORDER: ReadonlyArray<string> = ["connectors.apps", "details.rules", "details.routines"];

/** The row's one line: the first report in that order, and how many more. */
export function needsYouLine(reports: Readonly<Record<string, string>>): { readonly id: string; readonly text: string; readonly more: number } | null {
  const ids = Object.keys(reports).toSorted((a, b) => (ATTENTION_ORDER.indexOf(a) + 1 || 99) - (ATTENTION_ORDER.indexOf(b) + 1 || 99));
  const first = ids[0];
  return first === undefined ? null : { id: first, text: reports[first]!, more: ids.length - 1 };
}
