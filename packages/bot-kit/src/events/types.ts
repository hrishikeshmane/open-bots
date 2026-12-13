/**
 * Event triggers' shapes (research 25 §5 row 6): a routine that runs "When something happens in…"
 * GitHub, Linear or Sentry. The launcher's events worker polls the connected app with read-only
 * tools, checks the owner's filter here (no model), and posts a match to T3's own webhook routine.
 * Dependency-free: the launcher loads this module under Node's type stripping (kit.mjs).
 */

/** The apps an event trigger can watch. */
export type EventApp = "github" | "linear" | "sentry";
export const EVENT_APPS: ReadonlyArray<EventApp> = ["github", "linear", "sentry"];

export type GithubKind = "issue" | "pr" | "review";
export type LinearKind = "assigned" | "changed";
export type SentryKind = "issue";

/** The owner's filter: a few plain fields per app. */
export type EventFilter =
  | { readonly app: "github"; readonly repo: string; readonly kind: GithubKind; readonly label: string | null }
  | { readonly app: "linear"; readonly team: string; readonly kind: LinearKind }
  | { readonly app: "sentry"; readonly project: string; readonly kind: SentryKind };

/** One thing that happened, as the poller read it from a read tool's answer. */
export interface EventItem {
  /** The dedupe key: stable per event (`github:issue:o/r#12`; a Linear change carries its time). */
  readonly id: string;
  readonly app: EventApp;
  readonly kind: GithubKind | LinearKind | SentryKind;
  /** The repo (`owner/repo`), the team key, or the project slug, as the app reported it. */
  readonly scope: string | null;
  /** The team's name too (Linear), so a filter may name either. */
  readonly scopeName?: string | null;
  readonly title: string;
  readonly url: string | null;
  /** `#12`, `ENG-4`, `WEB-3F`. */
  readonly ref: string | null;
  readonly labels: ReadonlyArray<string>;
  readonly author: string | null;
  /** When it happened (created, or updated for a Linear change), ISO; null when the app didn't say. */
  readonly at: string | null;
  /** Linear "assigned to me": whether the answer says it is (null: the query asked for mine). */
  readonly assignedToMe?: boolean | null;
}

/** A connected app a trigger can watch (`GET /v1/events/sources`). */
export interface EventSource {
  readonly app: EventApp;
  /** Executor's app id. */
  readonly appId: string;
  readonly name: string;
}

export interface EventSources {
  /** Apps are set up at all. */
  readonly configured: boolean;
  readonly sources: ReadonlyArray<EventSource>;
}

/** What the poller remembers per trigger: whether it recorded its cursor, the ids it saw, since when. */
export interface PollState {
  readonly primed: boolean;
  /** Newest first, at most SEEN_LIMIT. */
  readonly seen: ReadonlyArray<string>;
  /** When it was primed (ISO): nothing that happened before this is ever delivered. */
  readonly since: string | null;
}

/** One post the worker made to the routine (newest first in a trigger's `posted`). */
export interface EventPost {
  readonly event: string;
  readonly title: string;
  readonly at: string;
  /** The server's answer: 202 accepted, else the status (0: not reached). */
  readonly status: number;
  readonly deliveryId: string | null;
}

/** A routine's event trigger as the launcher shows it (never its secret). */
export interface EventTriggerView {
  readonly routineId: string;
  readonly botId: string;
  readonly filter: EventFilter;
  readonly appId: string;
  readonly appName: string;
  /** The owner's own words (the routine's prompt without the event's placeholder). */
  readonly prompt: string;
  /** "When a new issue opens in owner/repo". */
  readonly line: string;
  readonly primed: boolean;
  readonly lastPollAt: string | null;
  readonly lastError: string | null;
  readonly posted: ReadonlyArray<EventPost>;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface EventsWorkerStatus {
  readonly state: "off" | "starting" | "running" | "error";
  readonly intervalMs: number;
  readonly lastCycleAt: string | null;
  readonly error: string | null;
}

/** `GET /v1/bots/:bot/events`. */
export interface BotEvents {
  readonly triggers: ReadonlyArray<EventTriggerView>;
  readonly worker: EventsWorkerStatus;
}

/** `PUT /v1/bots/:bot/events`: create (no routineId) or change an event routine. */
export interface EventRoutineInput {
  readonly routineId?: string;
  readonly title: string;
  readonly prompt: string;
  readonly enabled: boolean;
  /** Runs in a fresh chat each time (no thread), else the Bot's home chat. */
  readonly freshChat?: boolean;
  /** The Bot's model with its options (its effort), as its home chat runs it. */
  readonly model: { readonly instanceId: string; readonly model: string; readonly options?: ReadonlyArray<{ readonly id: string; readonly value: string | boolean }> };
  readonly appId: string;
  readonly filter: EventFilter;
}

export interface SavedEventRoutine {
  readonly routineId: string;
  readonly trigger: EventTriggerView;
}

/** T3's webhook delivery outcomes (contracts `ScheduledTaskWebhookDeliveryOutcome`), as strings. */
export type EventDeliveryOutcome = "accepted" | "dispatch_failed" | "rejected_signature" | "disabled" | "rate_limited" | "expired" | (string & {});

/** One request the routine received (T3's deliveries list). */
export interface EventDeliverySummary {
  readonly id: string;
  readonly receivedAt: string;
  readonly method: string;
  readonly contentType: string | null;
  readonly bodyBytes: number;
  readonly outcome: EventDeliveryOutcome;
  readonly signatureVerified: boolean;
  readonly missingFields: ReadonlyArray<string>;
  readonly error: string | null;
}

/** One request with what it carried and the prompt it made (T3's delivery detail). */
export interface EventDelivery extends EventDeliverySummary {
  readonly query: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly bodyTruncated: boolean;
  readonly renderedPrompt: string | null;
}
