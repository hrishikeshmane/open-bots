/**
 * Which runs' step logs are open. A tiny pure reducer; React (or RN) state holds it.
 *
 * Rules: the user's toggles win; an interrupted latest run opens once so "You stopped after 3s"
 * shows what it did; when a new run starts, runs the reducer opened by itself close again
 * (mobile ThreadFeed's behaviour).
 */
import type { ThreadChatView } from "@open-bots/t3-adapter/types";

export interface FeedDisclosure {
  readonly expandedRunIds: ReadonlySet<string>;
  /** Runs the reducer opened by itself. */
  readonly autoOpened: ReadonlySet<string>;
  /** Runs the user toggled: auto rules leave them alone. */
  readonly touched: ReadonlySet<string>;
  readonly seenActiveRunId: string | null;
}

export const INITIAL_DISCLOSURE: FeedDisclosure = {
  expandedRunIds: new Set(),
  autoOpened: new Set(),
  touched: new Set(),
  seenActiveRunId: null,
};

export type DisclosureAction =
  | { readonly type: "toggle"; readonly runId: string }
  | { readonly type: "sync"; readonly chat: Pick<ThreadChatView, "runs" | "activity"> };

export function feedDisclosureReducer(state: FeedDisclosure, action: DisclosureAction): FeedDisclosure {
  if (action.type === "toggle") {
    const expanded = new Set(state.expandedRunIds);
    if (expanded.has(action.runId)) expanded.delete(action.runId);
    else expanded.add(action.runId);
    const touched = new Set(state.touched);
    touched.add(action.runId);
    return { ...state, expandedRunIds: expanded, touched };
  }
  const { runs, activity } = action.chat;
  const activeRunId = activity.working ? activity.activeRunId : null;
  let expanded = state.expandedRunIds;
  let autoOpened = state.autoOpened;
  if (activeRunId !== null && activeRunId !== state.seenActiveRunId && autoOpened.size > 0) {
    expanded = new Set([...expanded].filter((runId) => !autoOpened.has(runId) || state.touched.has(runId)));
    autoOpened = new Set();
  }
  // The newest run that ran (queued follow-ups after a Stop do not hide what it did).
  const latest = runs.findLast((run) => run.status !== "queued");
  if (latest && latest.status === "interrupted" && !state.touched.has(latest.id) && !autoOpened.has(latest.id) && !expanded.has(latest.id)) {
    expanded = new Set([...expanded, latest.id]);
    autoOpened = new Set([...autoOpened, latest.id]);
  }
  const seenActiveRunId = activeRunId ?? state.seenActiveRunId;
  if (expanded === state.expandedRunIds && autoOpened === state.autoOpened && seenActiveRunId === state.seenActiveRunId) return state;
  return { ...state, expandedRunIds: expanded, autoOpened, seenActiveRunId };
}
