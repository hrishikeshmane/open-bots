/**
 * Routines (mockup: "Routines +", rows "Morning scan · Weekdays · 7:30 AM · ✓ Today"): the Bot's
 * T3 scheduled tasks, live. The heading shows the clock they run on; a digest line says when
 * routine runs are waiting on you, with a jump to the card. Rows open the routine dialog.
 *
 * Honest markers (bot-kit routines `outcome`/`runs`/`timing`): each row's latest run in the chat
 * says how it really ended (quiet, `[ROUTINE_FAILURE]`, a plan limit, a T3 failure), a fixed-time
 * slot T3 skipped is "Missed 7:30 AM" with Run now, a stuck one "Overdue". The launcher's
 * automatic-work limit (`~/lib/limits`) adds the "Paused automatic work" card, "Limit" rows and
 * the day's count; its time zone makes the missed slots exact. A routine with "Catch up on start"
 * off says a skipped slot quietly ("missed 7:30 AM while off"); the calendar icon opens the week
 * (RoutineWeek: read only, a run opens its routine). Each row says what its runs cost, quietly
 * ("12.4k tokens · avg 9.8k": the last settled run, the 7-day average), and "This week" under the
 * rows the last seven days' runs and tokens (bot-kit limits `routineCosts`, `week`, from the launcher).
 */
import { useAtomValue } from "@effect/atom-react";
import { costLine, costTitle, DEFAULT_RUNS_PER_DAY, limitCard, usageLine, usageLineShown, weekLine } from "@open-bots/bot-kit/limits";
import {
  botRoutines,
  reportedMissedRun,
  overdueRun,
  routineClock,
  routineDigest,
  routineMarker,
  routineRunOutcomes,
  routineRunsPerDay,
  routineWorkingRuns,
  routineTitle,
  routineWaits,
  routineZoneLabel,
  scheduleText,
  whenOfSchedule,
  whenText,
  type MarkerOptions,
  type RoutineDraft,
  type RoutineMarker,
} from "@open-bots/bot-kit/routines";
import { Badge } from "@open-bots/bot-ui/components/badge";
import { Button } from "@open-bots/bot-ui/components/button";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { modelUnavailableHere } from "@open-bots/bot-kit/prefs";
import { proactiveWhenOf } from "@open-bots/bot-kit/proactive";
import { BOTS_PROVIDER_INSTANCE_ID, type RoutineView } from "@open-bots/t3-adapter";
import { useNavigate } from "@tanstack/react-router";
import { CalendarDaysIcon, CheckIcon, ClockIcon, MessagesSquareIcon, PlusIcon, Repeat2Icon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { botPath } from "../../app/shell/selection";
import type { DetailsSectionProps } from "../../app/registry/types";
import { useShell } from "../../app/shell/ShellContext";
import { t3 } from "../../connection/client";
import { useBotEvents } from "../../lib/events";
import { refreshBotLimits, useBotLimits } from "../../lib/limits";
import { editUnfinished } from "../../lib/routineChips";
import { installZone, useRoutineClock } from "../../lib/routineClock";
import { clearRoutineIntent, scrollToRequest, useRoutineIntent } from "./intents";
import { RoutineDialog } from "./RoutineDialog";
import { RoutineWeek } from "./RoutineWeek";
import { LimitCard, MissedLines } from "./RoutineNotices";
import type { DetailsBot } from "./useDetailsBot";
import { useSelectedBot } from "./useSelectedBot";
import { useDetailsAttention } from "./fold";
import { routinesAttention } from "./routinesAttention";
import { useProactive, type ProactiveState } from "../../lib/proactive";
import { setPanelPlace } from "./panelNav";
import { browserZone, PANEL_ROW, PaneNote, PaneSection, PanelGroup, PanelValueRow, RowButton, RowList, useMinuteNow } from "./ui";
import { useIsPhoneCredential } from "../../connection/control";
import { useHostModels } from "../connection/launcher";

const MARKER_TONE: Readonly<Record<RoutineMarker["tone"], string>> = {
  ok: "text-muted-foreground",
  muted: "text-muted-foreground",
  warn: "text-warning-foreground",
  fail: "text-error-foreground",
};

/** In the panel, these markers (today's state) show after the when; the rest leave the when alone. */
const PANEL_MARKERS: ReadonlySet<RoutineMarker["kind"]> = new Set(["needs-you", "missed", "overdue", "failed", "limit", "limit-paused", "running", "today", "paused"]);

const DOT_KINDS: ReadonlySet<RoutineMarker["kind"]> = new Set(["needs-you", "missed", "overdue", "limit", "limit-paused"]);

/**
 * A panel row's columns: the clock, then the name and the when (or, when only a short word follows,
 * "Paused" or "Model unavailable", the name and that word: the name takes the rest).
 */
export function panelRowColumns(wordOnly: boolean): string {
  return wordOnly ? "grid-cols-[1rem_minmax(0,1fr)_auto]" : "grid-cols-[1rem_minmax(0,1fr)]";
}

/**
 * The name and the when beside it while both fit; else the when goes under the name, whole. The
 * name comes first (dogfood day one: "Look ahe…" beside "Weekdays 8:30 AM"), and the time is never
 * cut ("Weekdays 9:0…"). The name grows, so the when sits at the row's end on one line and under
 * the name's start on two.
 */
const NAME_AND_WHEN = "flex min-w-0 flex-wrap items-center gap-x-2.5";
const NAME = "min-w-0 max-w-full grow truncate text-15 text-foreground";

const WHEN = "min-w-0 text-xs break-words text-muted-foreground tabular-nums";

/**
 * A panel row's end: when it runs, and today's marker after it while one applies ("Weekdays
 * 9:00 AM ✓", the mockup's row; "✓ Today" is the check alone here, its word for a screen reader).
 * The marker used to take the when's place, so a routine that had run read "Morning scan · Today"
 * and hid its schedule (QA d-15). A paused routine won't run at that time, so its row says
 * "Paused" alone and its name has the room (D142.2); the when stays in the row's title and the dialog.
 */
export function RoutineRowEnd(props: { readonly line: string; readonly marker: RoutineMarker | null; readonly modelMissing: boolean }) {
  if (props.modelMissing) {
    return (
      <span className="text-xs whitespace-nowrap text-warning-foreground" data-testid="routine-model-unavailable">
        Model unavailable
      </span>
    );
  }
  if (props.marker?.kind === "paused") return <Marker key={props.marker.kind} marker={props.marker} />;
  const when = props.line.replace(/ · /g, " ");
  if (props.marker === null) {
    return (
      <span className={cn("max-w-full", WHEN)} data-testid="routine-when">
        {when}
      </span>
    );
  }
  return (
    <span className="flex max-w-full items-center gap-1.5">
      <span className={WHEN} data-testid="routine-when">
        {when}
      </span>
      <Marker compact key={props.marker.kind} marker={props.marker} />
    </span>
  );
}

function Marker(props: { readonly marker: RoutineMarker; readonly compact?: boolean }) {
  const { marker } = props;
  const label = props.compact && marker.kind === "today" ? <span className="sr-only">{marker.label}</span> : marker.label;
  return (
    // Keyed by kind (the row passes `key={marker.kind}`), so a new state ("Needs you", "Failed", "✓ Today") fades in
    // once; its ticking label never replays it.
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap text-xs in-data-[routines-ready]:enter-fade", MARKER_TONE[marker.tone])} data-testid="routine-marker" title={marker.title}>
      {marker.kind === "today" ? <CheckIcon aria-hidden="true" className="size-3 text-success" /> : null}
      {DOT_KINDS.has(marker.kind) && marker.tone !== "muted" ? <span aria-hidden="true" className="size-1.5 rounded-full bg-warning" /> : null}
      {marker.kind === "failed" ? <span aria-hidden="true" className="size-1.5 rounded-full bg-destructive" /> : null}
      {label}
    </span>
  );
}

/** Jumps to a request's card in the Bot's chat: close the sheet on small screens, open the chat, scroll. */
export function useJumpToCard(bot: DetailsBot): (requestId: string) => Promise<boolean> {
  const navigate = useNavigate();
  const shell = useShell();
  const pathname = useShell().pathname;
  return useCallback(
    async (requestId: string) => {
      if (shell.mode !== "desktop") shell.setDetailsOpen(false);
      if (pathname !== botPath(bot.slug)) await navigate({ to: "/bots/$slug", params: { slug: bot.slug } });
      return scrollToRequest(requestId);
    },
    [shell, pathname, navigate, bot.slug],
  );
}

function Routines(props: { readonly bot: DetailsBot; readonly panel: boolean }) {
  const { bot, panel } = props;
  const nowMs = useMinuteNow();
  const zone = browserZone();
  const list = useAtomValue(t3.routines.listAtom(bot.environmentId));
  // A routine on a model this host lacks would quietly run on Claude's default (QA-2 B3 review): its row says so.
  const hostModels = useHostModels();
  const homeId = bot.homeThread?.id ?? null;
  const chat = useAtomValue(t3.thread.chatOutlineAtom(bot.environmentId, homeId));
  const routines = useMemo(() => botRoutines(list.routines, bot.projectId), [list.routines, bot.projectId]);
  // Every routine on the server shares its clock, so any of them can show the zone.
  const clock = useMemo(() => routineClock(list.routines, { timeZone: zone, nowMs }), [list.routines, zone, nowMs]);
  const waits = useMemo(() => routineWaits(chat), [chat]);
  const titles = useMemo(() => new Map(routines.map((routine) => [routine.id, routineTitle(routine.title)])), [routines]);
  const digest = routineDigest(waits, titles, { nowMs, timeZone: zone });
  const limitsState = useBotLimits(bot.slug);
  // Routines that run "When something happens in…" (the launcher's event triggers).
  const eventTriggers = useBotEvents(bot.slug);
  // A run that settles may have moved today's count (and a re-pause the card): read it again now.
  const latestRunKey = chat?.runs.at(-1) ? `${chat.runs.at(-1)!.id}:${chat.runs.at(-1)!.status}` : null;
  useEffect(() => {
    if (latestRunKey !== null) void refreshBotLimits(bot.slug);
  }, [latestRunKey, bot.slug]);
  const limits = limitsState.status === "ready" ? limitsState.value : null;
  const outcomes = useMemo(() => routineRunOutcomes(chat), [chat]);
  const working = useMemo(() => routineWorkingRuns(chat), [chat]);
  // Everything a row's marker knows beyond T3's row: the chat's latest run, a skipped slot (on
  // the launcher's exact zone when it reports one), a stuck one, and the limit's pause.
  const markerOptions = useMemo(() => {
    const pausedIds = new Set(limits?.pause?.routines.map((routine) => routine.id) ?? []);
    return new Map(
      routines.map((routine): [string, MarkerOptions] => {
        const outcome = outcomes.get(routine.id) ?? null;
        return [
          routine.id,
          {
            nowMs,
            timeZone: zone,
            waitingSince: waits.get(routine.id)?.since ?? null,
            outcome,
            // Only on the launcher's word (its zone and since when it saw the routine armed).
            missed: reportedMissedRun(routine, { nowMs, launcher: limits }),
            // The run that is working, never a later fire queued behind it (R3-014).
            overdue: overdueRun(routine, { nowMs, latestRun: working.get(routine.id) ?? null }),
            pausedByLimit: pausedIds.has(routine.id) && !routine.enabled ? { resumesAt: limits?.resetsAt ?? null } : null,
          },
        ];
      }),
    );
  }, [routines, outcomes, working, waits, limits, nowMs, zone]);
  // A phone can look at routines and run or pause them, never add one (the launcher's clock is the computer's).
  const phone = useIsPhoneCredential();
  const [open, setOpen] = useState<{ readonly routineId: string | "new"; readonly prefill?: { readonly draft: RoutineDraft; readonly source: string | null; readonly zone: string | null } } | null>(null);
  // The launcher's routine clock: each routine's own zone, once reminders, the server's zone.
  const clockState = useRoutineClock();
  const clockInfo = "value" in clockState ? clockState.value : null;
  // A row's marker, with a once routine's state on that clock (done after it ran, never "Paused").
  const markerFor = (routine: (typeof routines)[number]) => {
    const record = clockInfo?.routines[routine.id] ?? null;
    return routineMarker(routine, { ...(markerOptions.get(routine.id) ?? { nowMs, timeZone: zone }), once: record?.when.kind === "once" ? record.state : null, missedQuietly: record?.catchUp !== true, editUnfinished: editUnfinished(routine, record) });
  };
  const [note, setNote] = useState<string | null>(null);
  const [weekOpen, setWeekOpen] = useState(false);
  const jump = useJumpToCard(bot);
  const intent = useRoutineIntent(bot.slug);

  // Entrances (a marker that changes, the digest, the limit card, a missed slot, the note) wait
  // until the loaded list has rendered: what is there when the pane opens just appears.
  const loaded = list.status !== "loading";
  // A marker also reads the chat's runs and the launcher's limits: wait for those too, so a
  // marker that resolves late on load just appears (motion review 2).
  const settled = loaded && limitsState.status !== "loading" && (homeId === null || chat?.sync.status === "live");
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (settled) setReady(true);
  }, [settled]);
  // A routine that appears while the list is open (made here, from the palette, by the Bot)
  // glows once in the Bot's tint (fresh-highlight: opacity only, so also under reduced motion).
  const seenIds = useRef<ReadonlySet<string> | null>(null);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    if (!loaded) return;
    const ids = routines.map((routine) => routine.id);
    const seen = seenIds.current;
    seenIds.current = new Set(ids);
    if (seen === null) return;
    const added = ids.filter((id) => !seen.has(id));
    if (added.length > 0 && added.length <= 3) setFresh(new Set(added));
  }, [routines, loaded]);

  useEffect(() => {
    if (!intent) return;
    setOpen({ routineId: intent.routineId, ...(intent.draft ? { prefill: { draft: intent.draft, source: intent.source ?? null, zone: intent.zone ?? null } } : {}) });
    clearRoutineIntent();
  }, [intent]);

  useEffect(() => {
    if (note === null) return;
    const id = window.setTimeout(() => setNote(null), 4_000);
    return () => window.clearTimeout(id);
  }, [note]);

  const editing: RoutineView | null = open && open.routineId !== "new" ? (routines.find((routine) => routine.id === open.routineId) ?? null) : null;
  // The dialog's hint warns past the Bot's cap: its cap, and its other routines' runs a day.
  const editingId = editing?.id ?? null;
  const capLimit = useMemo(
    () => ({
      cap: limits?.limits.runsPerDay ?? DEFAULT_RUNS_PER_DAY,
      others: routines.reduce((sum, routine) => sum + (routine.id === editingId ? 0 : routineRunsPerDay(routine, clockInfo?.routines[routine.id] ?? null)), 0),
    }),
    [limits, routines, editingId, clockInfo],
  );
  const jumpTo = (requestId: string) =>
    void jump(requestId).then((found) => {
      if (!found) setNote("The card is further up the chat: scroll up to it.");
    });

  // What needs you here, named by its cause, for the panel's Needs you row: the limits file, the
  // limit's pause, a run waiting on you, else the first failed, missed, overdue or limit-paused
  // routine, or one on a model this host lacks.
  const flagged = routines.flatMap((routine) => {
    const marker = markerFor(routine);
    if (marker.kind === "missed" && clockInfo?.routines[routine.id]?.catchUp !== true) return [];
    const modelMissing = modelUnavailableHere(routine.model, BOTS_PROVIDER_INSTANCE_ID, hostModels);
    return marker.tone === "warn" || marker.tone === "fail" || modelMissing ? [{ title: routineTitle(routine.title), marker: marker.label, modelMissing }] : [];
  });
  const attention = routinesAttention({
    limitsProblem: limits !== null && Boolean(limits.problem),
    limitPaused: limits !== null && limitCard(limits, (iso) => iso) !== null,
    waiting: digest !== null,
    flagged: flagged[0] ?? null,
  });
  useDetailsAttention("details.routines", attention);

  // "+" New routine; a phone's token can look and run, never add (the launcher's clock is the computer's).
  // On a phone its 44px target keeps to the heading's line (-my-2).
  const proactive = useProactive();
  const newRoutine = phone ? null : (
    <Button aria-label="New routine" className="-me-1.5 text-muted-foreground max-md:-my-2 touch:size-11" data-testid="routine-new" onClick={() => setOpen({ routineId: "new" })} size="icon-xs" variant="ghost">
      <PlusIcon />
    </Button>
  );
  const botTint = bot.color ? ({ "--bot": bot.color } as React.CSSProperties) : undefined;
  const body = (
    <>
      {digest ? (
        <button
          className="flex w-full items-start gap-3 bg-warning-surface px-3 py-3 text-start text-xs text-foreground hover:bg-warning-surface/80 sm:px-4 touch:min-h-11 touch:items-center in-data-[routines-ready]:enter-drop"
          data-testid="routines-digest"
          onClick={() => jumpTo(digest.firstRequestId)}
          type="button"
        >
          <span aria-hidden="true" className="mt-1.5 size-1.5 shrink-0 rounded-full bg-warning max-md:mt-0" />
          <span className="min-w-0 flex-1">
            {digest.text}
            {digest.expired > 0 ? <span className="block text-muted-foreground">{digest.expired === 1 ? "One request expired with its session" : `${digest.expired} requests expired with their sessions`}</span> : null}
          </span>
          <span className="shrink-0 font-medium text-warning-foreground">Open</span>
        </button>
      ) : null}
      {limits ? <LimitCard limits={limits} nowMs={nowMs} slug={bot.slug} /> : null}
      <MissedLines
        missed={routines.flatMap((routine) => {
          const missed = markerOptions.get(routine.id)?.missed ?? null;
          // Without "Catch up on start" a slot skipped while the computer was off is expected: said quietly.
          return missed && markerFor(routine).kind === "missed" ? [{ routine, missed, quiet: clockInfo?.routines[routine.id]?.catchUp !== true }] : [];
        })}
        environmentId={bot.environmentId}
        nowMs={nowMs}
        onDone={setNote}
        slug={bot.slug}
        timeZone={zone}
      />
      {list.status === "error" ? (
        <PaneNote className="text-error-foreground">Couldn't load routines: {list.error}</PaneNote>
      ) : routines.length === 0 ? (
        list.status === "loading" ? (
          <PaneNote>Loading…</PaneNote>
        ) : phone ? (
          <PaneNote data-testid="routines-empty">No routines yet. Add one on your computer.</PaneNote>
        ) : (
          // The heading's "+" adds one: this line only says there are none (simplify §0, a second "New routine" was the same control).
          <PaneNote data-testid="routines-empty">No routines yet. Ask {bot.name} to set one up for you.</PaneNote>
        )
      ) : (
        <RowList variant={panel ? "plain" : "divided"} {...(panel ? { className: "mx-0 gap-0" } : {})}>
          {routines.map((routine) => {
            const marker = markerFor(routine);
            const schedule = scheduleText(routine.schedule);
            // On its own clock when the launcher keeps one (an older routine read from the server's zone): never the server's "UTC".
            const record = clockInfo?.routines[routine.id] ?? null;
            const when = record?.when ?? (clockInfo === null ? null : whenOfSchedule(routine.schedule, { serverZone: clockInfo.serverTimeZone, zone, nowMs }));
            const own = when === null ? null : whenText(when, record?.timeZone ?? zone, { viewerZone: zone, state: record?.state ?? null });
            const trigger = routine.schedule.type === "webhook" ? (eventTriggers.get(routine.id) ?? null) : null;
            // The morning brief and check-ins run on the launcher's look, not a clock: their own words.
            const loop = proactiveWhen(proactive, routine.id);
            const line = loop ?? (trigger !== null ? trigger.line : own === null ? schedule.line : `${own.line}${own.zone ? ` (${own.zone})` : ""}`);
            const sentence = loop ?? (trigger !== null ? trigger.line : own === null ? schedule.sentence : `${own.sentence}${own.zone ? ` (${own.zone})` : ""}`);
            const zoneSuffix = own === null && routine.schedule.type === "daily" && clock.basis === "server" ? ` ${routineZoneLabel(routine, clock, { timeZone: zone })}` : "";
            // A fresh chat each time: its own icon, so the row's line keeps the time (the words fit on phones only).
            const ownChat = routine.threadId === null;
            const elsewhere = ownChat ? "" : routine.threadId !== homeId ? " · another chat" : "";
            const modelMissing = modelUnavailableHere(routine.model, BOTS_PROVIDER_INSTANCE_ID, hostModels);
            const cost = limits?.routineCosts?.[routine.id];
            const costText = costLine(cost);
            // The Bot saved it itself (T3 schedule_task, through the launcher's guard).
            const madeBy = routine.createdBy === "agent" ? `Made by ${bot.name}` : null;
            const title = `${routineTitle(routine.title)}: ${sentence}${zoneSuffix}.${ownChat ? " Runs in a fresh chat each time." : ""} ${marker.title}${costText !== null ? ` ${costTitle(cost)}` : ""}${modelMissing ? ` ${routine.enabled ? `Its model, ${routine.model.model}, isn't available on this computer: Claude would quietly use its own default, so OpenBots pauses it.` : `Paused: ${routine.model.model} isn't available on this computer.`} Open it and save it again to put it on the Bot's model, then resume it.` : ""}${madeBy !== null ? ` ${madeBy}.` : ""}`;
            if (panel) {
              // The panel's row (shell design §5, T3's SidebarThreadRow): a PANEL_ROW in its card, a clock in the Bot's colour,
              // the name, the when after it (under it where both don't fit), and today's marker while one applies (RoutineRowEnd).
              const marked = PANEL_MARKERS.has(marker.kind);
              const wordOnly = modelMissing || marker.kind === "paused";
              const name = (
                <span className={NAME} data-testid="routine-name">
                  {routineTitle(routine.title)}
                </span>
              );
              const end = <RoutineRowEnd line={line} marker={marked ? marker : null} modelMissing={modelMissing} />;
              return (
                <button
                  className={cn(PANEL_ROW, "grid gap-2.5", panelRowColumns(wordOnly), fresh.has(routine.id) && "fresh-highlight")}
                  data-marker={marker.kind}
                  data-model-unavailable={modelMissing ? "" : undefined}
                  data-routine-id={routine.id}
                  data-testid="routine-row"
                  key={routine.id}
                  onClick={() => setOpen({ routineId: routine.id })}
                  title={title}
                  type="button"
                >
                  <ClockIcon aria-hidden="true" className="size-4 shrink-0 text-bot" />
                  {wordOnly ? (
                    <>
                      {name}
                      {end}
                    </>
                  ) : (
                    <span className={NAME_AND_WHEN}>
                      {name}
                      {end}
                    </span>
                  )}
                </button>
              );
            }
            return (
              <RowButton
                className={fresh.has(routine.id) ? "fresh-highlight" : undefined}
                data-marker={marker.kind}
                data-model-unavailable={modelMissing ? "" : undefined}
                data-routine-id={routine.id}
                data-trigger={trigger !== null ? trigger.filter.app : undefined}
                data-testid="routine-row"
                end={<Marker key={marker.kind} marker={marker} />}
                heading={
                  madeBy === null ? (
                    routineTitle(routine.title)
                  ) : (
                    <>
                      {routineTitle(routine.title)}
                      <Badge className="ms-1.5 align-middle" data-testid="routine-made-by" size="sm" variant="outline">
                        {madeBy}
                      </Badge>
                    </>
                  )
                }
                icon={ownChat ? <MessagesSquareIcon /> : <Repeat2Icon />}
                key={routine.id}
                onClick={() => setOpen({ routineId: routine.id })}
                subtitle={
                  <>
                    {`${line}${zoneSuffix}${elsewhere}`}
                    {ownChat ? (
                      <span className="md:sr-only" data-testid="routine-own-chat">
                        {" "}
                        · own chat
                      </span>
                    ) : null}
                    {modelMissing ? (
                      // Paused (the launcher pauses one at its next look, and never resumes it): the reason.
                      <span className="text-warning-foreground" data-testid="routine-model-unavailable">
                        {routine.enabled ? " · model unavailable" : ` · Paused: ${routine.model.model} isn't available on this computer`}
                      </span>
                    ) : null}
                    {costText !== null ? (
                      // Its own quiet line: the pane is narrow, and the schedule line already fills it.
                      <span className="block truncate text-faint" data-testid="routine-cost" title={costTitle(cost) ?? costText}>
                        {costText}
                      </span>
                    ) : null}
                  </>
                }
                title={title}
              />
            );
          })}
        </RowList>
      )}
      {/* The last seven days' routine runs and tokens, quiet (one line). */}
      {!panel && limits && routines.length > 0 && weekLine(limits.week) !== null ? (
        <p
          className="px-3 py-2.5 text-xs text-faint sm:px-4"
          data-runs={limits.week!.runs}
          data-testid="routines-week-total"
          data-tokens={limits.week!.weightedTokens}
          title={`The last 7 days (${limits.week!.from} to ${limits.week!.to}, ${limits.week!.timeZone}): every run of this Bot's routines, your Run now too, in weighted tokens.${limits.week!.runsWithoutTokens > 0 ? ` ${limits.week!.runsWithoutTokens} reported no tokens.` : ""}`}
        >
          {weekLine(limits.week)}
        </p>
      ) : null}
      {/* The day's count from 75% of the cap, or while the counting is off (simplify-v04 change 2). */}
      {!panel && limits && routines.length > 0 && usageLineShown(limits, { problem: Boolean(limits.problem), running: limits.worker.state === "running" }) ? (
        <p
          className={cn("px-3 py-2.5 text-xs sm:px-4", limits.problem ? "text-warning-foreground" : "text-muted-foreground")}
          data-problem={limits.problem ? "true" : undefined}
          data-testid="limits-usage"
          data-worker={limits.worker.state}
          title={
            limits.problem
              ? `OpenBots stopped counting and pausing: ${limits.problem}`
              : limits.worker.state === "running"
                ? "Counted on your computer: routine runs (not your Run now), per day on its clock. At the cap it pauses this Bot's routines until midnight; your own messages always go through."
                : `OpenBots isn't counting right now, so nothing is paused for this cap.${limits.worker.error ? ` ${limits.worker.error}` : ""}`
          }
        >
          {limits.problem ? "The limits file is damaged: nothing is counted or paused" : usageLine(limits)}
          {limits.problem || limits.worker.state === "running" ? null : " · not enforced right now"}
        </p>
      ) : null}
      {note ? (
        <p aria-live="polite" className="px-3 py-2.5 text-xs text-muted-foreground sm:px-4 in-data-[routines-ready]:enter-fade" data-testid="routines-note" key={note}>
          {note}
        </p>
      ) : null}
    </>
  );
  const dialogs = (
    <>
      <RoutineDialog
        bot={bot}
        clock={clock}
        clockInfo={clockInfo}
        prefill={open?.prefill ?? null}
        nowMs={nowMs}
        onDone={setNote}
        onJump={jumpTo}
        onOpenChange={(next) => {
          if (!next) setOpen(null);
        }}
        markerOptions={editing ? markerOptions.get(editing.id) : undefined}
        capLimit={capLimit}
        caughtUpAt={editing ? (limits?.caughtUp?.[editing.id] ?? null) : null}
        cost={editing ? (limits?.routineCosts?.[editing.id] ?? null) : null}
        eventTrigger={editing ? (eventTriggers.get(editing.id) ?? null) : null}
        open={open !== null && (open.routineId === "new" || editing !== null)}
        routine={editing}
        wait={editing ? waits.get(editing.id) : undefined}
      />
      <RoutineWeek
        botName={bot.name}
        entries={clockInfo?.routines ?? null}
        nowMs={nowMs}
        onOpenChange={setWeekOpen}
        onOpenRoutine={(routineId) => setOpen({ routineId })}
        open={weekOpen}
        costs={limits?.routineCosts ?? null}
        routines={routines}
        serverZone={clockInfo?.serverTimeZone ?? limits?.timeZone ?? null}
        timeZone={zone}
      />
    </>
  );
  if (panel) {
    // With none yet, one muted sentence (shell design §4). The dialogs stay mounted either way: the
    // palette's "New routine…" opens them here.
    if (routines.length === 0 && digest === null && list.status !== "error") {
      return (
        <>
          <PanelGroup action={newRoutine} label="Routines" testId="details-routines">
            <p className="px-3.5 py-2.5 text-13 text-muted-foreground" data-testid="routines-empty">
              None yet. Ask {bot.name} to do something on a schedule.
            </p>
          </PanelGroup>
          {dialogs}
        </>
      );
    }
    return (
      <>
        <PanelGroup action={newRoutine} label="Routines" testId="details-routines">
          <div data-panel="" data-routines-ready={ready || undefined} style={botTint}>
            {body}
          </div>
          {/* The whole list one tap on: this week, the zones, what each costs (the sub-page). */}
          <div data-page="routines">
            <PanelValueRow label="This week and costs" onClick={() => setPanelPlace({ slug: bot.slug, tab: "details", page: "routines", dialog: null })} testId="routines-all" />
          </div>
        </PanelGroup>
        {dialogs}
      </>
    );
  }
  return (
    <PaneSection
      data-routines-ready={ready || undefined}
      data-testid="details-routines"
      style={botTint}
      headerAction={
        <span className="flex items-center gap-1.5 text-muted-foreground">
        {/* With the launcher's clock: the install's zone, only when it isn't this browser's. Else only a zone a saved routine showed. */}
        {clockInfo !== null ? (
          installZone(clockInfo) !== zone ? (
            <span className="text-xs text-muted-foreground" data-testid="routines-zone" title="Routines run on this install's time zone unless one says otherwise.">
              {installZone(clockInfo)}
            </span>
          ) : null
        ) : clock.basis !== "assumed" ? (
          <span className="text-xs text-muted-foreground" data-clock={clock.basis} data-testid="routines-zone" title={clock.note}>
            {clock.label}
          </span>
        ) : null}
        {routines.length > 0 ? (
          <Button aria-label="This week" className="text-muted-foreground touch:size-11" data-testid="routines-week-open" onClick={() => setWeekOpen(true)} size="icon-xs" title="This week" variant="ghost">
            <CalendarDaysIcon />
          </Button>
        ) : null}
        {newRoutine}
        </span>
      }
      // Bot settings › Routines titles the page: the header keeps only its actions.
      title={<span className="sr-only">Routines</span>}
    >
      {body}
      {dialogs}
    </PaneSection>
  );
}

/** "Each morning at 7:00 AM", "Every 2 hours, if needed": when the proactive loop's routines run (lib/proactive), else null. */
function proactiveWhen(proactive: ProactiveState, routineId: string): string | null {
  return proactiveWhenOf(proactive.status === "ready" ? proactive.view : null, routineId);
}

export function RoutinesSection(props: DetailsSectionProps) {
  const state = useSelectedBot(props.selection);
  if (state.status !== "ready") return null;
  // Per Bot: another Bot's routines are never "new" ones.
  return <Routines bot={state.bot} key={state.bot.slug} panel={props.variant === "panel"} />;
}
