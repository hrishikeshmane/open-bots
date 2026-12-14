/** Automatic work: the caps, the morning brief and check-ins, routine clocks and event routines. */
import type { BotEvents, EventDelivery, EventDeliverySummary, EventRoutineInput, EventSources, SavedEventRoutine } from "../events/types.ts";
import type { BotLimitsPatch, BotLimitsResponse, LimitValues, LimitsOverview } from "../limits/index.ts";
import type { ProactiveView } from "../proactive/store.ts";
import type { RoutineClockEntry } from "../routines/clock.ts";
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

/** The control client's calls for this area (`makeControlClient` composes them). */
export function routinesCalls({ segment, call, cast }: Transport) {
  return {
    /** The cap on automatic work for every Bot: defaults, today's counts, pauses, the launcher's zone and worker. */
    limits: () => cast<LimitsOverview>("GET", "/v1/limits"),
    /** Changes the default caps (`{ defaults: { runsPerDay?, weightedTokensPerDay? } }`). */
    putLimits: (body: { readonly defaults: Partial<LimitValues> }) => cast<LimitsOverview>("PUT", "/v1/limits", { json: body }),
    /** The morning brief and check-ins (docs/design/proactive.md): the switches, the day window, who speaks, today, the routines and their cost. */
    proactive: () => cast<ProactiveView>("GET", "/v1/proactive"),
    /** Turns the brief and check-ins on or off (409 `no_primary`: no Bot is primary; 403 on a phone turning one on). */
    putProactive: (body: { readonly brief?: boolean; readonly checkIns?: boolean; readonly checkInHours?: 1 | 2 | 4 }) => cast<ProactiveView>("PUT", "/v1/proactive", { json: body }),
    /** One Bot's caps, today's automatic runs and tokens, today's pause (if the limit paused it) and its events. */
    botLimits: (botId: string) => cast<BotLimitsResponse>("GET", `/v1/bots/${segment(botId)}/limits`),
    /**
     * Changes one Bot's caps; `resume: true` is "Raise and resume" (409 `still_over_cap` while the
     * cap is at or below today's count, 503 when the launcher can't reach T3), `acknowledge: true`
     * is "Keep paused" (the card goes; routines still resume at midnight).
     */
    putBotLimits: (botId: string, body: BotLimitsPatch) => cast<BotLimitsResponse>("PUT", `/v1/bots/${segment(botId)}/limits`, { json: body }),
    /** GET /v1/routines/clock: the server's zone, the install's, and each routine's record (docs/hld/routine-proposals.md). */
    routineClock: () => cast<RoutineClockInfo>("GET", "/v1/routines/clock"),
    /** PUT /v1/routines/clock: the install's time zone (the owner's). */
    setRoutineZone: (timeZone: string) => cast<RoutineClockInfo>("PUT", "/v1/routines/clock", { json: { timeZone } }),
    /** PUT /v1/routines/clock/:taskId: a routine's wall time, zone and source, saved with the routine. */
    putRoutineClock: (taskId: string, entry: RoutineClockInput) => cast<RoutineClockInfo>("PUT", `/v1/routines/clock/${segment(taskId)}`, { json: entry }),
    /** DELETE /v1/routines/clock/:taskId: the routine was deleted. */
    deleteRoutineClock: (taskId: string) => cast<RoutineClockInfo>("DELETE", `/v1/routines/clock/${segment(taskId)}`),
    /**
     * POST /v1/routines/clock/claims: a proposal card claimed before its routine is created (one tab
     * at a time). 409 `claimed` (another tab is on it), 409 `created` (its routine exists; `reason` is its id).
     */
    claimProposal: (source: string) => cast<{ readonly claimed: true; readonly expiresInMs: number }>("POST", "/v1/routines/clock/claims", { json: { source } }),
    /** POST /v1/routines/clock/claims/release: a create that failed gives the card back. */
    releaseProposal: (source: string) => cast<{ readonly released: true }>("POST", "/v1/routines/clock/claims/release", { json: { source } }),
    /** Drops a deleted Bot's caps and counts (the delete flow), so a new Bot on its slug starts on the defaults. */
    removeBotLimits: (botId: string) => cast<{ readonly removed: { readonly config: boolean; readonly ledger: boolean } }>("DELETE", `/v1/bots/${segment(botId)}/limits`),
    /**
     * Event routines ("When something happens in…" GitHub, Linear or Sentry; bot-kit `events`): the
     * connected apps a trigger can watch, a Bot's triggers, save (create or change the routine and
     * its trigger; 409 `not_connected`), remove a trigger, and what a routine received.
     */
    events: {
      sources: () => cast<EventSources>("GET", "/v1/events/sources"),
      list: (botId: string) => cast<BotEvents>("GET", `/v1/bots/${segment(botId)}/events`),
      save: (botId: string, input: EventRoutineInput) => cast<SavedEventRoutine>("PUT", `/v1/bots/${segment(botId)}/events`, { json: input }),
      remove: (botId: string, routineId: string) => cast<{ readonly removed: string }>("DELETE", `/v1/bots/${segment(botId)}/events/${segment(routineId)}`),
      deliveries: (botId: string, routineId: string) => cast<{ readonly deliveries: ReadonlyArray<EventDeliverySummary> }>("GET", `/v1/bots/${segment(botId)}/events/${segment(routineId)}/deliveries`),
      delivery: (botId: string, routineId: string, deliveryId: string) => cast<{ readonly delivery: EventDelivery }>("GET", `/v1/bots/${segment(botId)}/events/${segment(routineId)}/deliveries/${segment(deliveryId)}`),
    },
  };
}
