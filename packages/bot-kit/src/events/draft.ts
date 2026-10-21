/**
 * The routine dialog's "When something happens in…" fields as a draft: which connected app, and a
 * few plain fields per app (GitHub: repo, what, label; Linear: team, what; Sentry: project). Pure.
 */
import { filterErrors } from "./copy.ts";
import type { EventApp, EventFilter, EventSource, GithubKind, LinearKind } from "./types.ts";

export interface EventDraft {
  /** The connected app's Executor id ("" until one is picked). */
  readonly appId: string;
  readonly app: EventApp;
  readonly repo: string;
  readonly githubKind: GithubKind;
  readonly label: string;
  readonly team: string;
  readonly linearKind: LinearKind;
  readonly project: string;
}

export const NEW_EVENT_DRAFT: EventDraft = Object.freeze({ appId: "", app: "github", repo: "", githubKind: "issue", label: "", team: "", linearKind: "assigned", project: "" });

/** A draft for a saved filter, else for the first connected app. */
export function eventDraftFrom(saved: { readonly filter: EventFilter; readonly appId: string } | null, sources: ReadonlyArray<EventSource>): EventDraft {
  if (saved !== null) {
    const { filter } = saved;
    const base = { ...NEW_EVENT_DRAFT, appId: saved.appId, app: filter.app };
    if (filter.app === "github") return { ...base, repo: filter.repo, githubKind: filter.kind, label: filter.label ?? "" };
    if (filter.app === "linear") return { ...base, team: filter.team, linearKind: filter.kind };
    return { ...base, project: filter.project };
  }
  const first = sources[0];
  return first === undefined ? NEW_EVENT_DRAFT : { ...NEW_EVENT_DRAFT, appId: first.appId, app: first.app };
}

/** The filter a draft says (trimmed), whether or not it checks out. */
export function filterOfDraft(draft: EventDraft): EventFilter {
  if (draft.app === "github") return { app: "github", repo: draft.repo.trim(), kind: draft.githubKind, label: draft.label.trim() === "" ? null : draft.label.trim() };
  if (draft.app === "linear") return { app: "linear", team: draft.team.trim(), kind: draft.linearKind };
  return { app: "sentry", project: draft.project.trim(), kind: "issue" };
}

/** The draft's filter and its field errors (`ok` when there are none and an app is picked). */
export function checkEventDraft(draft: EventDraft): { readonly ok: boolean; readonly filter: EventFilter; readonly errors: Partial<Record<"app" | "repo" | "label" | "team" | "project" | "kind", string>> } {
  const filter = filterOfDraft(draft);
  const errors = { ...filterErrors(filter), ...(draft.appId === "" ? { app: "Pick an app." } : {}) };
  return { ok: Object.keys(errors).length === 0, filter, errors };
}
