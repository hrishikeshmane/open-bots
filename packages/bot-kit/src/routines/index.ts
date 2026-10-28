/**
 * @open-bots/bot-kit/routines: a Bot's routines (T3 scheduled tasks bound to its home thread) as
 * the details pane shows them. Pure: the adapter's plain RoutineView / ThreadChatView in, text and
 * small records out; locale, time zone and "now" are passed in.
 *
 *   schedule      "Weekdays · 7:30 AM", the routine's clock and time zone (T3 runs fixed-time
 *                 routines on the SERVER's wall clock: the zone is inferred from `nextRunAt`)
 *   markers       "✓ Today" / "New" / "Paused" / "Needs you" / "Missed 7:30 AM" / "Failed" / …
 *   outcome       reply markers: `[SILENT]`/`NO_REPLY` (quiet), `[ROUTINE_FAILURE] <reason>`,
 *                 plan-limit notices; a run's outcome (dependency-free: the launcher reuses it)
 *   runs          each run's final reply and outcome in the chat window, per routine
 *   timing        missed slots (T3 skips fixed-time runs >10 min late) and overdue runs
 *   waits         routine runs stalled on an approval or question, with a digest
 *   drafts        the create/edit form ↔ RoutineInput (Supervised, the Bot's model, home thread)
 *   week          the routine calendar: next runs (T3's next run, then its rule) and seven days of them
 *   catchUp       "Catch up on start": which missed routines the launcher runs once when it starts
 *   away          cards declined while nobody was there: the note, its id, the report line
 */
export * from "./schedule.ts";
export * from "./markers.ts";
export * from "./outcome.ts";
export * from "./runs.ts";
export * from "./timing.ts";
export * from "./waits.ts";
export * from "./drafts.ts";
export * from "./titles.ts";
export * from "./clock.ts";
export * from "./proposal.ts";
export * from "./week.ts";
export * from "./catchUp.ts";
export * from "./away.ts";
