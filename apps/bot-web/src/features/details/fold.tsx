/**
 * The Bot panel's "More" fold (calm-ui §1.8; T3 `FoldedSettingsSection`): Profile and Chats stay
 * open, every other section sits under one fold, closed at rest. A section under it that has
 * something needing you (a failed or missed routine, the limit card, a paused rule, an app that
 * needs attention) says so here, and the fold opens for it and names it: nothing about safety
 * waits behind a closed fold.
 */
import { createContext, useContext, useEffect } from "react";

/** `report(id, label)`: the section `id` needs you (`label` names it in the fold's line), or no longer (`null`). */
export type ReportAttention = (id: string, label: string | null) => void;

export const DetailsAttentionContext = createContext<ReportAttention | null>(null);

/** A folded section says whether something in it needs you. Outside the pane (Settings), a no-op. */
export function useDetailsAttention(id: string, label: string | null): void {
  const report = useContext(DetailsAttentionContext);
  useEffect(() => {
    if (report === null) return;
    report(id, label);
    return () => report(id, null);
  }, [report, id, label]);
}
