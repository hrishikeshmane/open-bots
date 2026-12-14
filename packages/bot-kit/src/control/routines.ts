/** Automatic work: the caps, the morning brief and check-ins, routine clocks and event routines. */
import type { BotEvents, EventDelivery, EventDeliverySummary, EventFilter, EventPost, EventRoutineInput, EventSources, EventTriggerView, SavedEventRoutine } from "../events/types.ts";
import type { BotLimitsPatch, BotLimitsResponse, BotLimitsStatus, LimitEvent, LimitPause, LimitValues, LimitsOverview, LimitsWorkerStatus } from "../limits/index.ts";
import type { RoutineCost, WeekTotals } from "../limits/costs.ts";
import type { ProactiveView, RoutineSummary } from "../proactive/store.ts";
import type { RoutineClockEntry, RoutineWhen } from "../routines/clock.ts";
import { arrayOf, bool, decodeWith, type Guard, int, literal, nullable, num, optional, or, recordOf, shape, str } from "./decode.ts";
import type { Transport } from "./transport.ts";

/** `GET /v1/routines/clock`. */
export interface RoutineClockInfo {
  readonly version: 1;
  /** The server's (this launcher host's) zone: T3 runs fixed-time routines on its wall clock. */
  readonly serverTimeZone: string;
  /** The install's zone (the owner's), null until a browser sets it. */
  readonly timeZone: string | null;
  readonly routines: Readonly<Record<string, RoutineClockEntry>>;
}

/** What bot-web posts with a routine (the launcher stamps `savedAt` and settles `state`; `catchUp` is off unless sent). */
export type RoutineClockInput = Pick<RoutineClockEntry, "botId" | "timeZone" | "when" | "source" | "baseRunCount" | "wrote"> & { readonly catchUp?: boolean };

// ---------------------------------------------------------------- decoders (Transport.decoded)

const metric = literal("runs", "tokens");
const isLimitValues = shape<LimitValues>()({ runsPerDay: int, weightedTokensPerDay: nullable(num), awayDeclineMinutes: optional(num) });
const isWorker = shape<LimitsWorkerStatus>()({ state: literal("running", "starting", "error", "off"), lastCycleAt: nullable(str), error: nullable(str) });
const isPause = shape<LimitPause>()({
  at: str,
  day: str,
  metric,
  count: num,
  cap: num,
  routines: arrayOf(shape<LimitPause["routines"][number]>()({ id: str, title: str, updatedAt: str })),
  enforcedAt: str,
  acknowledgedAt: nullable(str),
});
type EventOf<T extends LimitEvent["type"]> = Extract<LimitEvent, { readonly type: T }>;
const isLimitEvent: Guard<LimitEvent> = or(
  shape<EventOf<"paused">>()({ key: str, type: literal("paused"), at: str, metric, count: num, cap: num, routines: arrayOf(str) }),
  shape<EventOf<"resumed">>()({ key: str, type: literal("resumed"), at: str, reason: literal("midnight", "raised"), cap: nullable(num), routines: arrayOf(str), kept: arrayOf(str) }),
);
const botStatusFields = {
  botId: str,
  limits: isLimitValues,
  override: nullable(shape<NonNullable<BotLimitsStatus["override"]>>()({ runsPerDay: optional(int), weightedTokensPerDay: optional(nullable(num)), identity: optional(str) })),
  today: shape<BotLimitsStatus["today"]>()({ day: str, automaticRuns: int, manualRuns: int, weightedTokens: num, runsWithoutTokens: int }),
  pause: nullable(isPause),
  resetsAt: str,
  events: arrayOf(isLimitEvent),
  armedSince: recordOf(nullable(str)),
  caughtUp: recordOf(str),
  routineCosts: optional(recordOf(shape<RoutineCost>()({ lastRunAt: nullable(str), last: nullable(num), average: nullable(num), runs: int, measured: int }))),
  week: optional(shape<WeekTotals>()({ from: str, to: str, timeZone: str, runs: int, weightedTokens: num, runsWithoutTokens: int })),
};
const isBotStatus = shape<BotLimitsStatus>()(botStatusFields);
const overview = decodeWith(
  shape<LimitsOverview>()({ version: literal(1), timeZone: str, day: str, resetsAt: str, defaults: isLimitValues, worker: isWorker, problem: optional(nullable(str)), bots: arrayOf(isBotStatus) }),
);
const botLimits = decodeWith(shape<BotLimitsResponse>()({ ...botStatusFields, timeZone: str, worker: isWorker, problem: optional(nullable(str)) }));

const isSummary = shape<RoutineSummary>()({
  id: str,
  enabled: bool,
  cost: nullable(shape<NonNullable<RoutineSummary["cost"]>>()({ last: nullable(num), average: nullable(num), runs: int })),
});
const proactive = decodeWith(
  shape<ProactiveView>()({
    settings: shape<ProactiveView["settings"]>()({ brief: bool, checkIns: bool, checkInHours: literal(1, 2, 4), updatedAt: nullable(str) }),
    window: shape<ProactiveView["window"]>()({ start: str, end: str, zone: str, quietHoursOn: bool }),
    primary: nullable(shape<{ readonly slug: string }>()({ slug: str })),
    routines: shape<ProactiveView["routines"]>()({ brief: nullable(isSummary), checkIns: nullable(isSummary) }),
    today: shape<ProactiveView["today"]>()({
      date: str,
      phase: literal("quiet", "day"),
      brief: nullable(shape<NonNullable<ProactiveView["today"]["brief"]>>()({ outcome: literal("sent", "quiet", "missed", "held"), at: str })),
      checkIns: int,
      maxCheckIns: int,
      nextBriefAt: str,
      runsAtMost: int,
    }),
    last: nullable(
      shape<NonNullable<ProactiveView["last"]>>()({
        at: str,
        wait: nullable(literal("off", "quiet-hours", "no-primary", "routine-off", "cap", "busy", "daily-cap", "too-soon", "nothing-meets-the-bar", "handled")),
        sent: nullable(literal("brief", "check-in")),
        error: nullable(str),
      }),
    ),
    worker: shape<ProactiveView["worker"]>()({ state: literal("off", "starting", "running", "error"), intervalMs: int, error: nullable(str) }),
  }),
);

type WhenOf<K extends RoutineWhen["kind"]> = Extract<RoutineWhen, { readonly kind: K }>;
const isWhen: Guard<RoutineWhen> = or(
  or(shape<WhenOf<"daily">>()({ kind: literal("daily"), time: str, weekdays: nullable(arrayOf(int)) }), shape<WhenOf<"every">>()({ kind: literal("every"), minutes: num })),
  shape<WhenOf<"once">>()({ kind: literal("once"), at: str }),
);
type Wrote = NonNullable<RoutineClockEntry["wrote"]>;
const isWrote: Guard<Wrote> = or(
  shape<Extract<Wrote, { readonly timeOfDay: string }>>()({ timeOfDay: str, weekdays: nullable(arrayOf(int)) }),
  shape<Extract<Wrote, { readonly everyMs: number }>>()({ everyMs: num }),
);
const clock = decodeWith(
  shape<RoutineClockInfo>()({
    version: literal(1),
    serverTimeZone: str,
    timeZone: nullable(str),
    routines: recordOf(
      shape<RoutineClockEntry>()({
        botId: str,
        timeZone: str,
        when: isWhen,
        source: nullable(str),
        baseRunCount: int,
        wrote: nullable(isWrote),
        state: nullable(literal("pending", "done", "missed")),
        catchUp: bool,
        savedAt: str,
      }),
    ),
  }),
);

type FilterOf<A extends EventFilter["app"]> = Extract<EventFilter, { readonly app: A }>;
const isFilter: Guard<EventFilter> = or(
  or(
    shape<FilterOf<"github">>()({ app: literal("github"), repo: str, kind: literal("issue", "pr", "review"), label: nullable(str) }),
    shape<FilterOf<"linear">>()({ app: literal("linear"), team: str, kind: literal("assigned", "changed") }),
  ),
  shape<FilterOf<"sentry">>()({ app: literal("sentry"), project: str, kind: literal("issue") }),
);
const isTrigger = shape<EventTriggerView>()({
  routineId: str,
  botId: str,
  filter: isFilter,
  appId: str,
  appName: str,
  prompt: str,
  line: str,
  primed: bool,
  lastPollAt: nullable(str),
  lastError: nullable(str),
  posted: arrayOf(shape<EventPost>()({ event: str, title: str, at: str, status: int, deliveryId: nullable(str) })),
  createdAt: str,
  updatedAt: str,
});
const summaryFields = {
  id: str,
  receivedAt: str,
  method: str,
  contentType: nullable(str),
  bodyBytes: int,
  outcome: str,
  signatureVerified: bool,
  missingFields: arrayOf(str),
  error: nullable(str),
};
const events = {
  sources: decodeWith(shape<EventSources>()({ configured: bool, sources: arrayOf(shape<EventSources["sources"][number]>()({ app: literal("github", "linear", "sentry"), appId: str, name: str })) })),
  list: decodeWith(
    shape<BotEvents>()({
      triggers: arrayOf(isTrigger),
      worker: shape<BotEvents["worker"]>()({ state: literal("off", "starting", "running", "error"), intervalMs: int, lastCycleAt: nullable(str), error: nullable(str) }),
    }),
  ),
  saved: decodeWith(shape<SavedEventRoutine>()({ routineId: str, trigger: isTrigger })),
  removed: decodeWith(shape<{ readonly removed: string }>()({ removed: str })),
  deliveries: decodeWith(shape<{ readonly deliveries: ReadonlyArray<EventDeliverySummary> }>()({ deliveries: arrayOf(shape<EventDeliverySummary>()(summaryFields)) })),
  delivery: decodeWith(
    shape<{ readonly delivery: EventDelivery }>()({
      delivery: shape<EventDelivery>()({ ...summaryFields, query: str, headers: recordOf(str), body: str, bodyTruncated: bool, renderedPrompt: nullable(str) }),
    }),
  ),
};

const claims = {
  claimed: decodeWith(shape<{ readonly claimed: true; readonly expiresInMs: number }>()({ claimed: literal(true), expiresInMs: num })),
  released: decodeWith(shape<{ readonly released: true }>()({ released: literal(true) })),
};
const limitsRemoved = decodeWith(
  shape<{ readonly removed: { readonly config: boolean; readonly ledger: boolean } }>()({ removed: shape<{ readonly config: boolean; readonly ledger: boolean }>()({ config: bool, ledger: bool }) }),
);

/** The control client's calls for this area (`makeControlClient` composes them). */
export function routinesCalls({ segment, call, decoded }: Transport) {
  return {
    /** The cap on automatic work for every Bot: defaults, today's counts, pauses, the launcher's zone and worker. */
    limits: () => decoded(call("GET", "/v1/limits"), overview),
    /** Changes the default caps (`{ defaults: { runsPerDay?, weightedTokensPerDay? } }`). */
    putLimits: (body: { readonly defaults: Partial<LimitValues> }) => decoded(call("PUT", "/v1/limits", { json: body }), overview),
    /** The morning brief and check-ins (docs/design/proactive.md): the switches, the day window, who speaks, today, the routines and their cost. */
    proactive: () => decoded(call("GET", "/v1/proactive"), proactive),
    /** Turns the brief and check-ins on or off (409 `no_primary`: no Bot is primary; 403 on a phone turning one on). */
    putProactive: (body: { readonly brief?: boolean; readonly checkIns?: boolean; readonly checkInHours?: 1 | 2 | 4 }) => decoded(call("PUT", "/v1/proactive", { json: body }), proactive),
    /** One Bot's caps, today's automatic runs and tokens, today's pause (if the limit paused it) and its events. */
    botLimits: (botId: string) => decoded(call("GET", `/v1/bots/${segment(botId)}/limits`), botLimits),
    /**
     * Changes one Bot's caps; `resume: true` is "Raise and resume" (409 `still_over_cap` while the
     * cap is at or below today's count, 503 when the launcher can't reach T3), `acknowledge: true`
     * is "Keep paused" (the card goes; routines still resume at midnight).
     */
    putBotLimits: (botId: string, body: BotLimitsPatch) => decoded(call("PUT", `/v1/bots/${segment(botId)}/limits`, { json: body }), botLimits),
    /** GET /v1/routines/clock: the server's zone, the install's, and each routine's record (docs/hld/routine-proposals.md). */
    routineClock: () => decoded(call("GET", "/v1/routines/clock"), clock),
    /** PUT /v1/routines/clock: the install's time zone (the owner's). */
    setRoutineZone: (timeZone: string) => decoded(call("PUT", "/v1/routines/clock", { json: { timeZone } }), clock),
    /** PUT /v1/routines/clock/:taskId: a routine's wall time, zone and source, saved with the routine. */
    putRoutineClock: (taskId: string, entry: RoutineClockInput) => decoded(call("PUT", `/v1/routines/clock/${segment(taskId)}`, { json: entry }), clock),
    /** DELETE /v1/routines/clock/:taskId: the routine was deleted. */
    deleteRoutineClock: (taskId: string) => decoded(call("DELETE", `/v1/routines/clock/${segment(taskId)}`), clock),
    /**
     * POST /v1/routines/clock/claims: a proposal card claimed before its routine is created (one tab
     * at a time). 409 `claimed` (another tab is on it), 409 `created` (its routine exists; `reason` is its id).
     */
    claimProposal: (source: string) => decoded(call("POST", "/v1/routines/clock/claims", { json: { source } }), claims.claimed),
    /** POST /v1/routines/clock/claims/release: a create that failed gives the card back. */
    releaseProposal: (source: string) => decoded(call("POST", "/v1/routines/clock/claims/release", { json: { source } }), claims.released),
    /** Drops a deleted Bot's caps and counts (the delete flow), so a new Bot on its slug starts on the defaults. */
    removeBotLimits: (botId: string) => decoded(call("DELETE", `/v1/bots/${segment(botId)}/limits`), limitsRemoved),
    /**
     * Event routines ("When something happens in…" GitHub, Linear or Sentry; bot-kit `events`): the
     * connected apps a trigger can watch, a Bot's triggers, save (create or change the routine and
     * its trigger; 409 `not_connected`), remove a trigger, and what a routine received.
     */
    events: {
      sources: () => decoded(call("GET", "/v1/events/sources"), events.sources),
      list: (botId: string) => decoded(call("GET", `/v1/bots/${segment(botId)}/events`), events.list),
      save: (botId: string, input: EventRoutineInput) => decoded(call("PUT", `/v1/bots/${segment(botId)}/events`, { json: input }), events.saved),
      remove: (botId: string, routineId: string) => decoded(call("DELETE", `/v1/bots/${segment(botId)}/events/${segment(routineId)}`), events.removed),
      deliveries: (botId: string, routineId: string) => decoded(call("GET", `/v1/bots/${segment(botId)}/events/${segment(routineId)}/deliveries`), events.deliveries),
      delivery: (botId: string, routineId: string, deliveryId: string) => decoded(call("GET", `/v1/bots/${segment(botId)}/events/${segment(routineId)}/deliveries/${segment(deliveryId)}`), events.delivery),
    },
  };
}
