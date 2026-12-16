/**
 * The Bot the details pane shows, behind one small interface: F2's shared Bot data
 * (`~/lib/bots`: `useBotRecord(slug)` for the spec, BotState and model via `modelOf`), resolved
 * the way the chat resolves `/bots/:slug` (`useBotBySlug`: the directory, or without a launcher
 * token the provable fallback), so the pane and the chat always agree on which Bot this is.
 */
import type { EnvironmentId, ModelRef, ProjectId, ServerInfo, ThreadSummary } from "@open-bots/t3-adapter";
import { useMemo, useRef } from "react";

import { modelOf, useBotRecord } from "../../lib/bots";
import { useBotBySlug } from "../chat/useBot";
import { CONNECT_THIS_BROWSER } from "../connection/ui";

export interface DetailsBot {
  readonly slug: string;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  /** The Bot folder on the T3 host. */
  readonly workspaceRoot: string;
  /**
   * The pinned home thread: the chat, and where routines run. Only its id: the thread's shell row
   * changes on every run start, end and visit, and the whole pane would re-render with it.
   */
  readonly homeThread: Pick<ThreadSummary, "id"> | null;
  readonly name: string;
  /** BotSpec `label` (the portable role), else "Primary Bot" for the primary one. */
  readonly role: string | null;
  readonly description: string | null;
  readonly shape: string | null;
  readonly color: string | null;
  /** The model the Bot (and its routines) run on: BotState's, else the project default, else the home thread's. */
  readonly model: ModelRef | null;
}

export type DetailsBotState =
  | { readonly status: "no-server" | "loading" | "missing" | "unpaired" }
  /** It is there, but its bot.json keeps failing to read (retried by itself; `retryBotJsons` now). */
  | { readonly status: "unreadable"; readonly error: string }
  /** bot.json doesn't decode (B12): `problem` names the field. */
  | { readonly status: "invalid"; readonly problem: string; readonly slug: string }
  | { readonly status: "ready"; readonly bot: DetailsBot };

export function useDetailsBot(slug: string): DetailsBotState {
  const resolution = useBotBySlug(slug);
  const { record } = useBotRecord(slug);
  const ready = resolution.status === "ready" ? resolution.bot : null;
  // useBotBySlug builds a new object each render; its parts (project, thread, identity) are stable.
  const status = resolution.status;
  const problem = resolution.status === "invalid" ? resolution.problem : resolution.status === "unreadable" ? resolution.error : null;
  const environmentId = ready?.environmentId ?? null;
  const project = ready?.project ?? null;
  const homeThread = ready?.homeThread ?? null;
  const identity = ready?.identity ?? null;
  const next = useMemo((): DetailsBotState => {
    if (status === "invalid") return { status, problem: problem ?? "", slug };
    if (status === "unreadable") return { status, error: problem ?? "" };
    if (status !== "ready" || environmentId === null || project === null || identity === null) return { status: status === "ready" ? "loading" : status };
    const spec = record?.project?.id === project.id ? record.spec : null;
    const role = spec?.label?.trim() || (record?.state?.primary ? "Primary Bot" : null);
    return {
      status: "ready",
      bot: {
        slug,
        environmentId,
        projectId: project.id,
        workspaceRoot: project.workspaceRoot,
        homeThread: homeThread === null ? null : { id: homeThread.id },
        name: identity.name,
        role,
        description: identity.description,
        shape: identity.shape,
        color: identity.color,
        model: (record && record.project?.id === project.id ? modelOf(record) : null) ?? project.defaultModel ?? homeThread?.model ?? null,
      },
    };
  }, [status, problem, environmentId, project, homeThread, identity, slug, record]);
  // The same object while the pane would show the same Bot (the record and the home thread's row
  // change on every run start and end; every section takes this object).
  const kept = useRef(next);
  if (kept.current !== next && !sameState(kept.current, next)) kept.current = next;
  return kept.current;
}

function sameState(a: DetailsBotState, b: DetailsBotState): boolean {
  if (a.status !== "ready" || b.status !== "ready") {
    return (
      a.status === b.status &&
      a.status !== "ready" &&
      (a.status !== "invalid" || (b.status === "invalid" && a.problem === b.problem && a.slug === b.slug)) &&
      (a.status !== "unreadable" || (b.status === "unreadable" && a.error === b.error))
    );
  }
  const [x, y] = [a.bot, b.bot];
  return (
    x.slug === y.slug &&
    x.environmentId === y.environmentId &&
    x.projectId === y.projectId &&
    x.workspaceRoot === y.workspaceRoot &&
    (x.homeThread?.id ?? null) === (y.homeThread?.id ?? null) &&
    x.name === y.name &&
    x.role === y.role &&
    x.description === y.description &&
    x.shape === y.shape &&
    x.color === y.color &&
    x.model?.instanceId === y.model?.instanceId &&
    x.model?.model === y.model?.model
  );
}

/**
 * What a page about one Bot says while it can't show it, past loading (`what`: "files",
 * "memory"…). One plain sentence; only `missing`, which the server confirmed, says there is no
 * such Bot (qa-fresh L-01).
 */
export function unshownBotLine(state: DetailsBotState, slug: string, what: string): string {
  switch (state.status) {
    case "loading":
    case "ready":
      return "Loading…";
    case "no-server":
      return `${CONNECT_THIS_BROWSER} to see this Bot's ${what}.`;
    case "unpaired":
      return `Connect this browser again to open this Bot's ${what}.`;
    case "invalid":
      return "This Bot's settings file has a mistake. Repair it in Edit.";
    case "unreadable":
      return UNREADABLE_LINE;
    case "missing":
      return `There is no Bot called “${slug}” on this server.`;
  }
}

/** A Bot whose bot.json keeps failing to read (it is retried by itself; Retry tries now). */
export const UNREADABLE_LINE = "Can't read this Bot's settings from your computer right now.";

/** "Claude Opus 5.5": the model's name as its provider lists it, else the slug. */
export function modelLabel(info: ServerInfo | null, model: ModelRef | null): string | null {
  if (model === null) return null;
  const provider = info?.providers.find((candidate) => candidate.instanceId === model.instanceId);
  const entry = provider?.models.find((candidate) => candidate.slug === model.model);
  if (entry?.name) return entry.name;
  if (provider && model.model === "default") return provider.displayName ?? provider.instanceId;
  return model.model;
}
