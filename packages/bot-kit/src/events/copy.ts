/**
 * Event triggers in words, and the parts both sides agree on: the filter's checks (the dialog's
 * and the launcher's), the routine's line ("When a new issue opens in owner/repo"), the prompt's
 * one placeholder, and the body the worker posts. Pure.
 */
import type { EventApp, EventFilter, EventItem, GithubKind, LinearKind } from "./types.ts";

export const EVENT_APP_NAMES: Readonly<Record<EventApp, string>> = { github: "GitHub", linear: "Linear", sentry: "Sentry" };

export const GITHUB_KINDS: ReadonlyArray<readonly [GithubKind, string]> = [
  ["issue", "New issue"],
  ["pr", "New pull request"],
  ["review", "Review requested"],
];
export const LINEAR_KINDS: ReadonlyArray<readonly [LinearKind, string]> = [
  ["assigned", "Assigned to me"],
  ["changed", "Changed"],
];

/** How often the worker looks (the launcher's default; QA shortens it on a dev launcher). */
export const EVENTS_INTERVAL_MS = 2 * 60_000;

const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const TEAM = /^[\p{L}\p{N}_ .-]{1,64}$/u;
const PROJECT = /^[A-Za-z0-9_.-]{1,100}(\/[A-Za-z0-9_.-]{1,100})?$/;
const LABEL = /^[^\u0000-\u001f\u007f]{1,50}$/;

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** The filter's field errors in words (`{}`: fine), as the dialog shows them. */
export function filterErrors(filter: EventFilter): Partial<Record<"repo" | "label" | "team" | "project" | "kind", string>> {
  switch (filter.app) {
    case "github": {
      const errors: Partial<Record<"repo" | "label" | "kind", string>> = {};
      if (!REPO.test(filter.repo)) errors.repo = "Use owner/repo, like octocat/hello-world.";
      if (filter.label !== null && !LABEL.test(filter.label)) errors.label = "A label is one line, up to 50 characters.";
      if (!GITHUB_KINDS.some(([kind]) => kind === filter.kind)) errors.kind = "Pick what to watch for.";
      return errors;
    }
    case "linear": {
      const errors: Partial<Record<"team" | "kind", string>> = {};
      if (!TEAM.test(filter.team)) errors.team = "Use the team's key or name, like ENG.";
      if (!LINEAR_KINDS.some(([kind]) => kind === filter.kind)) errors.kind = "Pick what to watch for.";
      return errors;
    }
    case "sentry":
      return PROJECT.test(filter.project) ? {} : { project: "Use the project's slug, like web (or org/web)." };
  }
}

/** A filter from JSON (the launcher's body, a stored trigger): strict, trimmed; null when it isn't one. */
export function parseFilter(value: unknown): EventFilter | null {
  if (!isRecord(value)) return null;
  let filter: EventFilter;
  if (value.app === "github") {
    const label = text(value.label);
    filter = { app: "github", repo: text(value.repo), kind: value.kind as GithubKind, label: label === "" ? null : label };
  } else if (value.app === "linear") filter = { app: "linear", team: text(value.team), kind: value.kind as LinearKind };
  else if (value.app === "sentry") filter = { app: "sentry", project: text(value.project), kind: "issue" };
  else return null;
  return Object.keys(filterErrors(filter)).length === 0 ? filter : null;
}

/** The routine's trigger, plainly: "When a new issue opens in owner/repo". */
export function triggerLine(filter: EventFilter): string {
  switch (filter.app) {
    case "github": {
      const label = filter.label ? ` labeled ${filter.label}` : "";
      if (filter.kind === "issue") return `When a new issue${label} opens in ${filter.repo}`;
      if (filter.kind === "pr") return `When a new pull request${label} opens in ${filter.repo}`;
      return `When your review is requested in ${filter.repo}`;
    }
    case "linear":
      return filter.kind === "assigned" ? `When an issue in ${filter.team} is assigned to you` : `When an issue changes in ${filter.team}`;
    case "sentry":
      return `When a new Sentry issue shows up in ${filter.project}`;
  }
}

/** The routine row's short line ("New issue · owner/repo"). */
export function triggerShort(filter: EventFilter): string {
  switch (filter.app) {
    case "github":
      return `${GITHUB_KINDS.find(([kind]) => kind === filter.kind)?.[1] ?? "Event"} · ${filter.repo}${filter.label ? ` · ${filter.label}` : ""}`;
    case "linear":
      return `${filter.kind === "assigned" ? "Assigned to me" : "Changed"} · ${filter.team}`;
    case "sentry":
      return `New issue · ${filter.project}`;
  }
}

/**
 * The one placeholder an event routine's prompt ends with. T3 renders it from the posted body
 * inside its `<webhook-data-ID>` frame, with its note that the framed text is untrusted.
 */
export const EVENT_PROMPT_SUFFIX = "\n\nWhat happened:\n{{body.event}}";

/** The T3 routine's prompt for the owner's words. */
export const eventRoutinePrompt = (ownerPrompt: string): string => `${ownerPrompt.trim()}${EVENT_PROMPT_SUFFIX}`;

/** The owner's words of an event routine's prompt (the placeholder taken off). */
export const ownerPromptOf = (prompt: string): string => (prompt.endsWith(EVENT_PROMPT_SUFFIX) ? prompt.slice(0, -EVENT_PROMPT_SUFFIX.length) : prompt);

const KIND_WORDS: Readonly<Record<string, string>> = {
  "github:issue": "New issue",
  "github:pr": "New pull request",
  "github:review": "Review requested",
  "linear:assigned": "Assigned to you",
  "linear:changed": "Changed",
  "sentry:issue": "New Sentry issue",
};

/** The event as a few plain lines, what the Bot reads in its frame. */
export function eventText(item: EventItem): string {
  const head = `${KIND_WORDS[`${item.app}:${item.kind}`] ?? "Event"}${item.ref ? ` ${item.ref}` : ""}${item.scope ? ` in ${item.scope}` : ""}: ${item.title}`;
  return [head, item.labels.length > 0 ? `Labels: ${item.labels.join(", ")}` : null, item.author ? `By ${item.author}` : null, item.url].filter((line): line is string => line !== null).join("\n");
}

/** The JSON body the worker posts (T3 keeps it as the delivery's body; the prompt reads `event`). */
export function deliveryBody(item: EventItem): string {
  return JSON.stringify({ openbots: 1, app: item.app, kind: item.kind, id: item.id, scope: item.scope, ref: item.ref, title: item.title, url: item.url, labels: item.labels, at: item.at, event: eventText(item) });
}

/** The outcome of a delivery in words (the "Events received" list). */
export const DELIVERY_OUTCOME_WORDS: Readonly<Record<string, string>> = {
  accepted: "Ran",
  dispatch_failed: "Run failed",
  rejected_signature: "Not signed",
  disabled: "Routine paused",
  rate_limited: "Too many at once",
  expired: "Too old",
};
