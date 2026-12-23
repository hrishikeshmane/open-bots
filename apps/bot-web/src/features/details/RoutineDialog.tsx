/**
 * Create or edit one routine: name, prompt, schedule (at a time, repeating, or once) in its own
 * time zone, and for an existing routine its run lines, a waiting run's card, Run now,
 * Pause/Resume and Delete. A Bot's routine runs in its home chat (or a fresh chat each time), Supervised, on the Bot's
 * model. With the launcher's routine clock (`~/lib/routineClock`) times are the routine's zone and
 * the server's wall clock is the launcher's business; without one (an older launcher), times are
 * the server's as before, with the shift notice.
 */
import { checkEventDraft, eventDraftFrom, type EventDraft, type EventTriggerView } from "@open-bots/bot-kit/events";
import { costTitle, type RoutineCost } from "@open-bots/bot-kit/limits";
import {
  checkDraft,
  clockMismatch,
  draftFromRoutine,
  draftFromWhen,
  canonicalTimeZone,
  localAt,
  nextOccurrence,
  whenOfSchedule,
  whenText,
  intervalHint,
  lastRunLine,
  localTimeOf,
  NEW_ROUTINE_DRAFT,
  nextRunLine,
  rebaseDraft,
  relativeAt,
  routineInput,
  routineMarker,
  routineRunsIn,
  routineTitle,
  sameSchedule,
  scheduleText,
  upcomingRuns,
  waitLine,
  type ClockMismatch,
  type DraftField,
  type MarkerOptions,
  type RoutineClock,
  type RoutineDraft,
  type RoutineMarker,
  type RoutineWait,
} from "@open-bots/bot-kit/routines";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "@open-bots/bot-ui/components/alert-dialog";
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Input } from "@open-bots/bot-ui/components/input";
import { toast } from "~/lib/toast";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@open-bots/bot-ui/components/select";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { Textarea } from "@open-bots/bot-ui/components/textarea";
import { Toggle, ToggleGroup } from "@open-bots/bot-ui/components/toggle-group";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { RoutineClockInfo } from "@open-bots/bot-kit/control";
import { modelUnavailableHere } from "@open-bots/bot-kit/prefs";
import { BOTS_PROVIDER_INSTANCE_ID, type RoutineView } from "@open-bots/t3-adapter";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";

import { t3 } from "../../connection/client";
import { useServerInfo } from "../../connection/hooks";
import { botModelProblem } from "../../lib/bots";
import { runRoutineNowChecked } from "../../lib/codexBots";
import { runCommand } from "../../lib/commands";
import { removeEventTrigger, saveEventRoutine, useEventSources } from "../../lib/events";
import { recordRoutineCreated } from "../../lib/routineLog";
import { forgetRoutineClock, installZone, saveRoutine } from "../../lib/routineClock";
import { useHostModels } from "../connection/launcher";
import { PHONE_DIALOG, PHONE_HIT, PHONE_INPUT, PHONE_TAP } from "../connection/ui";
import { EventsReceived } from "./EventsReceived";
import { RoutineEventFields } from "./RoutineEventFields";
import { modelLabel, type DetailsBot } from "./useDetailsBot";
import { browserZone } from "./ui";

/** How late the server still runs a fixed-time slot it was down for (T3's MISSED_FIXED_TIME_GRACE_MS; docs/guide/routines.md). */
const MISSED_GRACE_MINUTES = 10;

/** Markers the status box explains (the run line alone would hide them). */
const HONEST_KINDS: ReadonlySet<RoutineMarker["kind"]> = new Set(["missed", "overdue", "failed", "limit", "limit-paused"]);

/** Monday first, as people read a week; values are T3's (0 = Sunday). */
const WEEK: ReadonlyArray<readonly [number, string, string]> = [
  [1, "M", "Monday"],
  [2, "T", "Tuesday"],
  [3, "W", "Wednesday"],
  [4, "T", "Thursday"],
  [5, "F", "Friday"],
  [6, "S", "Saturday"],
  [0, "S", "Sunday"],
];
const ALL_DAYS = WEEK.map(([value]) => String(value));

function Field(props: { readonly label: string; readonly htmlFor?: string; readonly error?: string | undefined; readonly hint?: ReactNode; readonly children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <label className="text-12.5 font-medium text-strong max-md:text-sm" htmlFor={props.htmlFor}>
        {props.label}
      </label>
      {props.children}
      {props.error ? (
        <p className="text-xs text-error-foreground max-md:text-13" role="alert">
          {props.error}
        </p>
      ) : props.hint ? (
        <p className="text-xs text-muted-foreground max-md:text-13">{props.hint}</p>
      ) : null}
    </div>
  );
}

const sameDraft = (a: RoutineDraft, b: RoutineDraft) => JSON.stringify({ ...a, runsIn: a.runsIn ?? "home" }) === JSON.stringify({ ...b, runsIn: b.runsIn ?? "home" });

/** After a save: the server's clock differs from yours, so the time you meant isn't when it runs. */
function ShiftNotice(props: { readonly mismatch: ClockMismatch }) {
  const { mismatch } = props;
  const shifted = scheduleText({ ...mismatch.shifted, weekdays: mismatch.shifted.weekdays ?? null }).sentence;
  return (
    <div className="grid gap-1.5 rounded-lg bg-warning-surface px-3 py-2.5 text-13 max-md:text-sm" data-testid="routine-shift-notice" role="status">
      <p className="font-medium text-strong">
        Saved. This server's clock is {mismatch.serverLabel}
        {mismatch.alternativeLabel ? ` (or ${mismatch.alternativeLabel})` : ""}, so it runs at {mismatch.runs} your time, not {mismatch.meant}.
      </p>
      <p className="text-foreground/80">
        To run at {mismatch.meant} your time, it becomes {shifted} on the server's clock.
        {mismatch.yourClockChanges ? ` Your clock changes on ${mismatch.yourClockChanges} and the server's may not, so check it then.` : ""}
      </p>
    </div>
  );
}

export function RoutineDialog(props: {
  readonly bot: DetailsBot;
  /** null: a new routine. */
  readonly routine: RoutineView | null;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly clock: RoutineClock;
  readonly wait: RoutineWait | undefined;
  /** What the Routines block knows beyond T3's row (latest run outcome, missed, overdue, limit), for the same marker. */
  readonly markerOptions?: MarkerOptions | undefined;
  readonly nowMs: number;
  readonly onJump: (requestId: string) => void;
  /** A short confirmation for the Routines block after the dialog closes ("Created …"). */
  readonly onDone: (note: string) => void;
  /** The launcher's routine clock; null without one (times are then the server's, as before). */
  readonly clockInfo?: RoutineClockInfo | null;
  /** A new routine filled in (a proposal card's Edit first): its draft, the card, its zone. */
  readonly prefill?: { readonly draft: RoutineDraft; readonly source: string | null; readonly zone: string | null } | null;
  /** The Bot's cap on automatic runs a day and its other routines' runs: past it, the interval's hint warns (never refuses). */
  readonly capLimit?: { readonly cap: number; readonly others: number } | undefined;
  /** When the launcher last caught this routine up at its start (the Bot's limits `caughtUp`). */
  readonly caughtUpAt?: string | null;
  /** What its runs cost (the Bot's limits `routineCosts`): the last settled run, the 7-day average. */
  readonly cost?: RoutineCost | null;
  /** Its event trigger ("When something happens in…", the launcher's), when it runs on one. */
  readonly eventTrigger?: EventTriggerView | null;
}) {
  const { bot, routine } = props;
  // The routine this dialog was open on: the panel lets go of it as the dialog closes, before the
  // focus goes back, so its row is found by this.
  const shownId = useRef<string | null>(null);
  if (props.open) shownId.current = routine?.id ?? null;
  const info = useServerInfo(bot.environmentId);
  const hostModels = useHostModels();
  const clockInfo = props.clockInfo ?? null;
  const entry = routine && clockInfo ? (clockInfo.routines[routine.id] ?? null) : null;
  const viewerZone = browserZone();
  const defaultZone = entry?.timeZone ?? props.prefill?.zone ?? installZone(clockInfo);
  const serverZone = clockInfo?.serverTimeZone ?? null;
  // "When something happens in…": the connected GitHub, Linear and Sentry apps, and this routine's trigger.
  const sources = useEventSources().sources;
  const eventTrigger = routine !== null && routine.schedule.type === "webhook" ? (props.eventTrigger ?? null) : null;
  const initial = useMemo((): RoutineDraft | null => {
    if (routine && routine.schedule.type === "webhook") {
      // An event routine edits its owner's words (the launcher keeps the event's placeholder apart).
      return eventTrigger === null ? null : { ...NEW_ROUTINE_DRAFT, title: routine.title, prompt: eventTrigger.prompt, enabled: routine.enabled, ...(routine.threadId === null ? { runsIn: "fresh-chat" as const } : {}) };
    }
    if (routine) {
      const base = { title: routine.title, prompt: routine.prompt, enabled: routine.enabled };
      // A routine without a thread runs in a fresh chat each time (docs/hld/side-chats.md).
      const delivered = (draft: RoutineDraft | null) => (draft !== null && routineRunsIn(routine) !== "home" ? { ...draft, runsIn: routineRunsIn(routine) } : draft);
      // A once reminder that ran or missed its time comes back only with a new time (then it's armed).
      if (entry?.when.kind === "once" && entry.state !== "pending") return delivered(draftFromWhen({ ...base, enabled: true }, entry.when));
      if (entry) return delivered(draftFromWhen(base, entry.when));
      // An older routine: its server time read in the zone it is edited in.
      const when = serverZone === null ? null : whenOfSchedule(routine.schedule, { serverZone, zone: defaultZone, nowMs: props.nowMs });
      return delivered(when !== null && when.kind === "daily" ? draftFromWhen(base, when) : draftFromRoutine(routine));
    }
    if (props.prefill) return props.prefill.draft;
    const nine = nextOccurrence({ kind: "daily", time: "09:00", weekdays: null }, defaultZone, props.nowMs);
    return { ...NEW_ROUTINE_DRAFT, at: nine === null ? "" : localAt(nine, defaultZone) };
    // nowMs: only a new draft's default once time reads it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routine, entry, serverZone, props.prefill, defaultZone, eventTrigger]);
  const initialMode: "time" | "event" = eventTrigger !== null ? "event" : "time";
  const [mode, setMode] = useState<"time" | "event">(initialMode);
  const initialEvent = useMemo(() => eventDraftFrom(eventTrigger === null ? null : { filter: eventTrigger.filter, appId: eventTrigger.appId }, sources), [eventTrigger, sources]);
  const [eventDraft, setEventDraft] = useState<EventDraft>(initialEvent);
  const [received, setReceived] = useState(false);
  // The apps can arrive after the dialog opened: a new trigger starts on the first one.
  useEffect(() => {
    const first = sources[0];
    if (eventDraft.appId === "" && first !== undefined) setEventDraft((current) => ({ ...current, appId: first.appId, app: first.app }));
  }, [sources, eventDraft.appId]);
  const [zoneText, setZoneText] = useState(defaultZone);
  // Saved and shown by its canonical name, whatever case it was typed in.
  const typedZone = canonicalTimeZone(zoneText);
  const zoneValid = typedZone !== null;
  const routineZone = typedZone ?? defaultZone;
  const zones = useMemo(() => (typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : []), []);
  /** A once reminder that ran or missed its time: no Resume, a new time instead. */
  const onceOver = entry?.when.kind === "once" && entry.state !== "pending" ? entry.state : null;
  const [draft, setDraft] = useState<RoutineDraft>(initial ?? NEW_ROUTINE_DRAFT);
  // "Catch up on start" lives in the launcher's record, beside the routine's own clock (off by default).
  const savedCatchUp = entry?.catchUp === true;
  const [catchUp, setCatchUp] = useState(savedCatchUp);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState<"save" | "run" | "pause" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Saved, but the server's clock turned out to differ from the one the time was meant on.
  const [shift, setShift] = useState<{ readonly saved: RoutineView; readonly mismatch: ClockMismatch; readonly done: string; readonly created: boolean } | null>(null);
  const ids = { name: useId(), prompt: useId(), time: useId(), every: useId(), at: useId(), zone: useId(), zones: useId() };

  // What the form was filled from, to tell what was edited here from what changed elsewhere.
  const based = useRef({ initial, zone: defaultZone, catchUp: savedCatchUp });
  // A different routine (or a fresh "new") resets the form.
  useEffect(() => {
    if (!props.open) return;
    based.current = { initial, zone: defaultZone, catchUp: savedCatchUp };
    setDraft(initial ?? NEW_ROUTINE_DRAFT);
    setMode(initialMode);
    setEventDraft(initialEvent);
    setReceived(false);
    setCatchUp(savedCatchUp);
    setZoneText(defaultZone);
    setSubmitted(false);
    setError(null);
    setBusy(null);
    setShift(null);
  }, [props.open, routine?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Its routine changed while it is open (another tab, the Bot itself): a save here must not put the
  // old name, words or an earlier Pause back, so what was not edited here follows the routine.
  useEffect(() => {
    if (!props.open || routine === null || initial === null) return;
    const from = based.current;
    if (from.initial === initial && from.zone === defaultZone && from.catchUp === savedCatchUp) return;
    based.current = { initial, zone: defaultZone, catchUp: savedCatchUp };
    const zoneEdited = zoneText !== from.zone;
    setDraft((current) => (from.initial === null ? initial : rebaseDraft(current, from.initial, initial, { keepSchedule: zoneEdited })));
    if (!zoneEdited && (from.initial === null || sameSchedule(draft, from.initial))) setZoneText(defaultZone);
    if (catchUp === from.catchUp) setCatchUp(savedCatchUp);
  }, [props.open, routine, initial, defaultZone, savedCatchUp]); // eslint-disable-line react-hooks/exhaustive-deps

  const keep = routine?.schedule.type === "interval" && entry?.when.kind !== "once" ? { keepEveryMs: routine.schedule.everyMs } : {};
  const check = checkDraft(draft, { ...keep, timeZone: routineZone, nowMs: props.nowMs });
  // An event routine checks its name and words only (its trigger is the fields below).
  const basic = checkDraft({ ...draft, cadence: "daily", time: "09:00", weekdays: [] }, { timeZone: routineZone, nowMs: props.nowMs });
  const basicErrors: Partial<Record<DraftField, string>> = basic.ok ? {} : { ...(basic.errors.title ? { title: basic.errors.title } : {}), ...(basic.errors.prompt ? { prompt: basic.errors.prompt } : {}) };
  const errors: Partial<Record<DraftField, string>> = !submitted ? {} : mode === "event" ? basicErrors : !check.ok ? check.errors : {};
  const editable = routine === null || initial !== null;
  const eventDirty = mode !== initialMode || (mode === "event" && JSON.stringify(eventDraft) !== JSON.stringify(initialEvent));
  const dirty = routine === null || (initial !== null && (!sameDraft(draft, initial) || eventDirty || (draft.cadence === "daily" && catchUp !== savedCatchUp)));
  // The event option shows only with a GitHub, Linear or Sentry app connected (or for a routine already on one).
  const eventsOffered = sources.length > 0 || eventTrigger !== null;
  const model = modelLabel(info, bot.model);
  const homeThreadId = bot.homeThread?.id ?? null;
  const target = homeThreadId && bot.model ? { environmentId: bot.environmentId, projectId: bot.projectId, homeThreadId, model: bot.model } : null;
  const zone = browserZone();
  const options = { nowMs: props.nowMs, timeZone: zone };
  const set = (patch: Partial<RoutineDraft>) => setDraft((current) => ({ ...current, ...patch }));

  // A Bot on a model this host lacks (QA-2 B3 review): a Save keeps the routine paused, never turned
  // on (the launcher's guard would pause it only at its next look, and it could fire meanwhile).
  const modelProblem = target === null ? null : botModelProblem(target.model, hostModels);
  const toSave = modelProblem !== null && draft.enabled ? { ...draft, enabled: false } : draft;
  const keptPaused = () => {
    if (toSave !== draft && target !== null) toast({ type: "error", title: `Saved paused: ${target.model.model} isn't available on this computer. Switch ${bot.name}'s model, then resume it.` });
  };

  /** A routine that ran on events and now runs on a time: its trigger goes. */
  const dropTrigger = () => {
    if (routine !== null && eventTrigger !== null) void removeEventTrigger(bot.slug, routine.id);
  };

  const saveEvent = async () => {
    setSubmitted(true);
    const eventCheck = checkEventDraft(eventDraft);
    if (Object.keys(basicErrors).length > 0 || !eventCheck.ok || target === null || busy) return;
    setBusy("save");
    setError(null);
    const saved = await saveEventRoutine(bot.slug, {
      ...(routine ? { routineId: routine.id } : {}),
      title: draft.title.trim(),
      prompt: draft.prompt.trim(),
      enabled: toSave.enabled,
      freshChat: draft.runsIn === "fresh-chat",
      model: { instanceId: target.model.instanceId, model: target.model.model, ...(target.model.options?.length ? { options: target.model.options } : {}) },
      appId: eventDraft.appId,
      filter: eventCheck.filter,
    });
    setBusy(null);
    if (!saved.ok) {
      setError(saved.error);
      return;
    }
    // It ran on a time before: its clock record goes (the launcher would re-time it otherwise).
    if (routine !== null && entry !== null) void forgetRoutineClock(routine.id);
    keptPaused();
    props.onOpenChange(false);
    props.onDone(`${routine ? "Saved" : "Created"} ${routineTitle(draft.title)}`);
  };

  const save = async () => {
    if (mode === "event") return saveEvent();
    setSubmitted(true);
    if (!check.ok || target === null || busy) return;
    if (clockInfo !== null) {
      // On the routine's own clock: the launcher keeps its zone and the server's wall time.
      // The zone field says what is wrong under itself: not again in the dialog's error line.
      if (!zoneValid) return;
      const fresh = checkDraft(draft, { ...keep, timeZone: routineZone, nowMs: Date.now() });
      if (!fresh.ok) return;
      setBusy("save");
      setError(null);
      const saved = await saveRoutine({ slug: bot.slug, target, draft: toSave, when: fresh.when, zone: routineZone, id: routine?.id, source: routine ? (entry?.source ?? null) : (props.prefill?.source ?? null), catchUp });
      setBusy(null);
      if (!saved.ok) {
        setError(saved.error);
        return;
      }
      keptPaused();
      dropTrigger();
      props.onOpenChange(false);
      props.onDone(`${routine ? "Saved" : "Created"} ${routineTitle(saved.value.title)}${saved.warning ? `. ${saved.warning}` : ""}`);
      return;
    }
    setBusy("save");
    setError(null);
    const result = await runCommand(t3.routines.upsert, routineInput(toSave, check.schedule, target, routine?.id));
    setBusy(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    keptPaused();
    dropTrigger();
    const done = routine ? `Saved ${routineTitle(result.value.title)}` : `Created ${routineTitle(result.value.title)}`;
    // The time was meant on your clock (assumed or matching): the saved run shows the server's.
    const mismatch = props.clock.basis === "server" ? null : clockMismatch(result.value, { timeZone: zone, nowMs: props.nowMs });
    if (mismatch) {
      setShift({ saved: result.value, mismatch, done, created: !routine });
      return;
    }
    // What the chat's "Created routine" chip keeps showing (QA-016).
    if (!routine) recordRoutineCreated(bot.environmentId, result.value);
    props.onOpenChange(false);
    props.onDone(done);
  };

  const shiftToYourTime = async () => {
    if (!shift || target === null || busy) return;
    setBusy("save");
    setError(null);
    const result = await runCommand(t3.routines.upsert, routineInput(toSave, shift.mismatch.shifted, target, shift.saved.id));
    setBusy(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    // Created and moved to your time in one go: the chip shows the time you meant.
    if (shift.created) recordRoutineCreated(bot.environmentId, result.value);
    props.onOpenChange(false);
    props.onDone(`${shift.done} · runs at ${shift.mismatch.meant} your time`);
  };

  const act = async (kind: "run" | "pause", run: () => Promise<{ readonly ok: boolean; readonly error?: string }>, done: string) => {
    if (busy) return;
    setBusy(kind);
    setError(null);
    const result = await run();
    setBusy(null);
    if (!result.ok) setError(result.error ?? "That didn't work.");
    else {
      props.onOpenChange(false);
      props.onDone(done);
    }
  };

  const remove = async () => {
    if (!routine || busy) return;
    setBusy("delete");
    const result = await runCommand(t3.routines.remove, { environmentId: bot.environmentId, id: routine.id });
    setBusy(null);
    setConfirmDelete(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    void forgetRoutineClock(routine.id);
    dropTrigger();
    props.onOpenChange(false);
    props.onDone(`Deleted ${routineTitle(routine.title)}`);
  };

  const marker = routine ? routineMarker(routine, { ...(props.markerOptions ?? {}), ...options, waitingSince: props.wait?.since ?? null }) : null;
  // T3's own dispatch failure already shows its error line above.
  const honest = marker !== null && HONEST_KINDS.has(marker.kind) && !(marker.kind === "failed" && routine?.lastRunStatus === "failed") ? marker : null;
  const waiting = props.wait ? waitLine(props.wait, options) : null;
  // The next three runs: T3's next run, then T3's rule (on the routine's own clock where the launcher keeps one).
  const nextRuns = routine ? upcomingRuns(routine, { nowMs: props.nowMs, serverZone, entry }) : [];
  const serverTime = clockInfo === null && props.clock.basis === "server" && draft.cadence === "daily" ? localTimeOf(draft.time, props.clock, options) : null;
  // On the routine's own clock: its zone named when it isn't this browser's.
  const ownZone = clockInfo !== null && routineZone !== viewerZone ? routineZone : null;
  const days = draft.weekdays.length === 0 ? ALL_DAYS : draft.weekdays.map(String);
  const sentence = scheduleText({ type: "daily", timeOfDay: draft.time, weekdays: draft.weekdays.length > 0 ? draft.weekdays : null }).sentence;
  const keepShift = () => {
    if (!shift) return;
    if (shift.created) recordRoutineCreated(bot.environmentId, shift.saved);
    props.onOpenChange(false);
    props.onDone(shift.done);
  };

  return (
    <>
      <Dialog onOpenChange={props.onOpenChange} open={props.open}>
        <DialogPopup
          // Its Close 44px on a phone (QA d-12), as the other sheets' are.
          className={cn("max-w-md", PHONE_DIALOG)}
          data-testid="routine-dialog"
          // Back on its row in the panel (or the panel's +), never lost on the page: opened from the
          // palette there is no trigger to return to.
          finalFocus={() =>
            (shownId.current !== null ? document.querySelector<HTMLElement>(`[data-testid=bot-panel] [data-routine-id="${CSS.escape(shownId.current)}"]`) : null) ??
            document.querySelector<HTMLElement>("[data-testid=bot-panel] [data-testid=routine-new]") ??
            true
          }
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && editable && !shift) {
              event.preventDefault();
              void save();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle className="text-lg">{routine ? routineTitle(routine.title) : "New routine"}</DialogTitle>
            <DialogDescription className="text-13">
              {draft.runsIn === "fresh-chat" ? "Runs in a fresh chat each time" : `Runs in ${bot.name}'s chat`}
              {model ? `, on ${model}` : ""}.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            {!shift && routine && marker ? (
              <div className="grid gap-0.5 rounded-lg bg-control px-3 py-2 text-12.5 max-md:text-13.5" data-testid="routine-status">
                <span className="text-strong">{eventTrigger !== null ? (routine.enabled ? eventTrigger.line : "Paused: it won't run on events") : nextRunLine(routine, options)}</span>
                {nextRuns.length > 1 ? (
                  <span className="text-muted-foreground" data-runs={nextRuns.map((at) => new Date(at).toISOString()).join(" ")} data-testid="routine-next-runs">
                    Then {nextRuns
                      .slice(1)
                      .map((at) => relativeAt(new Date(at).toISOString(), options))
                      .join(" · ")}
                  </span>
                ) : null}
                <span className="text-muted-foreground">{lastRunLine(routine, { ...(props.markerOptions ?? {}), ...options })}</span>
                {costTitle(props.cost ?? undefined) !== null ? (
                  <span className="text-faint" data-testid="routine-dialog-cost">
                    {costTitle(props.cost ?? undefined)}
                  </span>
                ) : null}
                {props.caughtUpAt ? (
                  <span className="text-muted-foreground" data-testid="routine-caught-up">
                    Caught up when OpenBots started, {relativeAt(props.caughtUpAt, options)}
                  </span>
                ) : null}
                {routine.lastRunStatus === "failed" && routine.lastRunError ? <span className="text-error-foreground">{routine.lastRunError}</span> : null}
                {eventTrigger !== null ? (
                  <button className="justify-self-start text-muted-foreground underline decoration-border underline-offset-2 hover:text-foreground touch:min-h-11" data-testid="routine-events-received" onClick={() => setReceived(true)} type="button">
                    Events received
                  </button>
                ) : null}
                {honest ? (
                  <span className={honest.tone === "fail" ? "text-error-foreground" : "text-warning-foreground"} data-marker={honest.kind} data-testid="routine-honest">
                    {honest.title}
                  </span>
                ) : null}
              </div>
            ) : null}
            {!shift && onceOver !== null ? (
              <p className="rounded-lg bg-control px-3 py-2 text-12.5 text-muted-foreground max-md:text-13.5" data-testid="routine-once-over">
                {onceOver === "done" ? "It ran, so it paused itself." : "It missed its time, so it paused itself."} Pick a new time below and save to be reminded again.
              </p>
            ) : null}
            {!shift && waiting && props.wait ? (
              <div className="grid gap-1 rounded-lg bg-warning-surface px-3 py-2 text-12.5 max-md:text-13.5" data-testid="routine-wait">
                <span className="font-medium text-strong">{waiting.text}</span>
                <span className="text-foreground/80">{waiting.note}</span>
                {props.wait.answerable ? (
                  <Button
                    className={cn("justify-self-start", PHONE_TAP)}
                    data-testid="routine-open-card"
                    onClick={() => {
                      const first = props.wait!.requests.find((request) => request.live) ?? props.wait!.requests[0]!;
                      props.onOpenChange(false);
                      props.onJump(first.requestId);
                    }}
                    size="xs"
                    variant="outline"
                  >
                    Open the card
                  </Button>
                ) : null}
              </div>
            ) : null}
            {shift ? (
              <ShiftNotice mismatch={shift.mismatch} />
            ) : editable ? (
              <>
                <Field error={errors.title} htmlFor={ids.name} label="Name">
                  <Input
                    autoFocus={routine === null}
                    className={PHONE_INPUT}
                    data-testid="routine-title"
                    id={ids.name}
                    onChange={(event) => set({ title: event.target.value })}
                    placeholder="Morning scan"
                    value={draft.title}
                  />
                </Field>
                <Field error={errors.prompt} htmlFor={ids.prompt} hint="Gather and draft; leave sends for you to approve." label="What it does each time">
                  <Textarea
                    className="max-md:text-base"
                    data-testid="routine-prompt"
                    id={ids.prompt}
                    onChange={(event) => set({ prompt: event.target.value })}
                    placeholder="Check my inbox and calendar. Draft replies to anything urgent; send nothing."
                    rows={4}
                    value={draft.prompt}
                  />
                </Field>
                <div className="grid gap-2">
                  <span className="text-12.5 font-medium text-strong max-md:text-sm">When</span>
                  <ToggleGroup
                    aria-label="Schedule kind"
                    data-testid="routine-cadence"
                    onValueChange={(value) => {
                      const next = value[0];
                      if (next === "event") setMode("event");
                      else if (next === "daily" || next === "interval" || next === "once") {
                        setMode("time");
                        set({ cadence: next });
                      }
                    }}
                    className="flex-wrap"
                    value={[mode === "event" ? "event" : draft.cadence]}
                  >
                    <Toggle className="touch:h-11 max-md:px-4" value="daily">
                      At a time
                    </Toggle>
                    <Toggle className="touch:h-11 max-md:px-4" value="interval">
                      Repeating
                    </Toggle>
                    {clockInfo !== null ? (
                      <Toggle className="touch:h-11 max-md:px-4" data-testid="routine-cadence-once" value="once">
                        Once
                      </Toggle>
                    ) : null}
                    {eventsOffered ? (
                      <Toggle className="touch:h-11 max-md:px-4" data-testid="routine-cadence-event" value="event">
                        When something happens
                      </Toggle>
                    ) : null}
                  </ToggleGroup>
                  {mode === "event" ? (
                    <RoutineEventFields
                      draft={eventDraft}
                      missingApp={eventTrigger !== null && !sources.some((source) => source.appId === eventTrigger.appId) ? eventTrigger.appName : null}
                      onChange={(patch) => setEventDraft((current) => ({ ...current, ...patch }))}
                      sources={sources}
                      submitted={submitted}
                    />
                  ) : draft.cadence === "daily" ? (
                    <>
                      <div className="flex flex-wrap items-center gap-2">
                        <Input
                          aria-label="Time of day"
                          // 16px type on a phone: 128px clipped "AM" under the clock icon (QA d-12).
                          className={cn("w-32 max-md:w-38", PHONE_INPUT)}
                          data-testid="routine-time"
                          id={ids.time}
                          onChange={(event) => set({ time: event.target.value })}
                          step={60}
                          type="time"
                          value={draft.time}
                        />
                        {clockInfo !== null ? (
                          <span className="text-12.5 text-muted-foreground" data-testid="routine-zone">
                            {ownZone ?? "Your time"}
                          </span>
                        ) : (
                          <span className="text-12.5 text-muted-foreground" data-testid="routine-zone" title={props.clock.note}>
                            {props.clock.label}
                            {props.clock.basis === "assumed" ? " (assumed)" : ""}
                            {serverTime ? ` · ${serverTime} your time` : ""}
                          </span>
                        )}
                      </div>
                      <ToggleGroup
                        aria-label="Days"
                        className="flex-wrap"
                        data-testid="routine-days"
                        multiple
                        onValueChange={(value) => {
                          if (value.length === 0) return; // at least one day
                          set({ weekdays: value.length === 7 ? [] : value.map(Number).toSorted((a, b) => a - b) });
                        }}
                        value={days}
                        variant="default"
                      >
                        {WEEK.map(([value, letter, name]) => (
                          <Toggle aria-label={name} className="size-8 rounded-full p-0 data-pressed:bg-primary data-pressed:text-primary-foreground hover:data-pressed:bg-primary/90 touch:size-11" key={value} title={name} value={String(value)}>
                            {letter}
                          </Toggle>
                        ))}
                      </ToggleGroup>
                      <div className="flex gap-3 text-xs text-muted-foreground max-md:text-13">
                        {(
                          [
                            ["Every day", []],
                            ["Weekdays", [1, 2, 3, 4, 5]],
                            ["Weekends", [0, 6]],
                          ] as const
                        ).map(([label, value]) => (
                          <button className="underline decoration-border underline-offset-2 hover:text-foreground touch:min-h-11" key={label} onClick={() => set({ weekdays: [...value] })} type="button">
                            {label}
                          </button>
                        ))}
                      </div>
                      {errors.time || errors.weekdays ? (
                        <p className="text-xs text-error-foreground" role="alert">
                          {errors.time ?? errors.weekdays}
                        </p>
                      ) : (
                        <div className="grid gap-0.5">
                          <p aria-live="polite" className="text-13 text-strong max-md:text-sm" data-testid="routine-sentence">
                            {sentence}
                            {clockInfo !== null ? (ownZone ? ` (${ownZone})` : "") : props.clock.basis === "server" ? ` ${props.clock.label}` : ""}
                            {serverTime ? ` (${serverTime} your time)` : ""}
                          </p>
                          {clockInfo === null ? <p className="text-xs text-muted-foreground max-md:text-13">{props.clock.note}</p> : null}
                        </div>
                      )}
                    </>
                  ) : draft.cadence === "once" ? (
                    <div className="grid gap-1.5">
                      <Input
                        aria-label="Day and time"
                        className={cn("w-56", PHONE_INPUT)}
                        data-testid="routine-at"
                        id={ids.at}
                        onChange={(event) => set({ at: event.target.value })}
                        step={60}
                        type="datetime-local"
                        value={draft.at}
                      />
                      {errors.at ? (
                        <p className="text-xs text-error-foreground" role="alert">
                          {errors.at}
                        </p>
                      ) : check.ok && check.when.kind === "once" ? (
                        <p aria-live="polite" className="text-13 text-strong max-md:text-sm" data-testid="routine-sentence">
                          {whenText(check.when, routineZone, { viewerZone }).sentence}
                          {ownZone ? ` (${ownZone})` : ""}, and never again
                        </p>
                      ) : null}
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-2">
                        <span className="text-13 text-muted-foreground">Every</span>
                        <Input
                          aria-label="Interval"
                          className={cn("w-20", PHONE_INPUT)}
                          data-testid="routine-every"
                          id={ids.every}
                          inputMode="numeric"
                          min={draft.everyUnit === "minutes" ? 15 : 1}
                          onChange={(event) => set({ every: Number(event.target.value) })}
                          type="number"
                          value={Number.isFinite(draft.every) ? draft.every : ""}
                        />
                        <Select onValueChange={(value) => set({ everyUnit: value === "minutes" ? "minutes" : "hours" })} value={draft.everyUnit}>
                          <SelectTrigger aria-label="Unit" className="w-28 touch:min-h-11" size="sm">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectPopup>
                            <SelectItem value="minutes">minutes</SelectItem>
                            <SelectItem value="hours">hours</SelectItem>
                          </SelectPopup>
                        </Select>
                      </div>
                      <p className={cn("text-xs max-md:text-13", errors.every ? "text-error-foreground" : "text-muted-foreground")} role={errors.every ? "alert" : undefined}>
                        {errors.every ?? intervalHint(draft, props.capLimit) ?? "Counted from when it last ran."}
                      </p>
                    </>
                  )}
                </div>
                {clockInfo !== null && draft.cadence !== "interval" && mode !== "event" ? (
                  <Field
                    error={zoneValid ? undefined : "Use a time zone like Europe/Berlin."}
                    hint={routineZone === viewerZone ? "This browser's zone." : `Times are in ${routineZone}, not this browser's zone (${viewerZone}).`}
                    htmlFor={ids.zone}
                    label="Time zone"
                  >
                    <Input
                      className={PHONE_INPUT}
                      data-testid="routine-zone-input"
                      id={ids.zone}
                      list={ids.zones}
                      onBlur={() => {
                        if (typedZone !== null && typedZone !== zoneText) setZoneText(typedZone);
                      }}
                      onChange={(event) => setZoneText(event.target.value.trim())}
                      spellCheck={false}
                      value={zoneText}
                    />
                    <datalist id={ids.zones}>
                      {zones.map((name) => (
                        <option key={name} value={name} />
                      ))}
                    </datalist>
                  </Field>
                ) : null}
                {clockInfo !== null && draft.cadence === "daily" && mode !== "event" ? (
                  <label className="flex items-center justify-between gap-3 touch:min-h-11">
                    <span className="grid gap-0.5">
                      <span className="text-13 text-strong max-md:text-sm">Catch up on start</span>
                      <span className="text-xs text-muted-foreground max-md:text-13" data-testid="routine-catch-up-hint">
                        {catchUp ? "If the computer was off at its time, it runs once when OpenBots starts. Counts toward the day's automatic runs." : `If the computer is off at its time, that run is skipped, unless OpenBots is back within ${MISSED_GRACE_MINUTES} minutes: then it runs late.`}
                      </span>
                    </span>
                    <Switch className={PHONE_HIT} checked={catchUp} data-testid="routine-catch-up" onCheckedChange={setCatchUp} />
                  </label>
                ) : null}
                <label className="flex items-center justify-between gap-3 touch:min-h-11">
                  <span className="grid gap-0.5">
                    <span className="text-13 text-strong max-md:text-sm">Run in a fresh chat each time</span>
                    <span className="text-xs text-muted-foreground max-md:text-13">
                      {draft.runsIn === "fresh-chat" ? "Each run starts its own chat, with a link in the home chat. Costs less than a long chat." : "Runs in the home chat, with everything said there so far."}
                    </span>
                  </span>
                  <Switch className={PHONE_HIT} checked={draft.runsIn === "fresh-chat"} data-testid="routine-fresh-chat" onCheckedChange={(checked) => set({ runsIn: checked ? "fresh-chat" : "home" })} />
                </label>
                {routine === null ? (
                  <label className="flex items-center justify-between gap-3 touch:min-h-11">
                    <span className="grid gap-0.5">
                      <span className="text-13 text-strong max-md:text-sm">Active from the start</span>
                      <span className="text-xs text-muted-foreground max-md:text-13">Off creates it paused</span>
                    </span>
                    <Switch className={PHONE_HIT} checked={draft.enabled} data-testid="routine-enabled" onCheckedChange={(checked) => set({ enabled: checked })} />
                  </label>
                ) : null}
              </>
            ) : (
              <p className="text-13 text-muted-foreground">This routine runs when something outside OpenBots calls it. You can still run, pause or delete it here.</p>
            )}
            {target === null ? (
              <p className="text-xs text-warning-foreground" role="alert">
                {homeThreadId === null ? "This Bot has no home chat yet, so it can't have routines." : "This Bot has no model set, so routines can't run."}
              </p>
            ) : null}
            {error ? (
              <p className="text-xs text-error-foreground" data-testid="routine-error" role="alert">
                {error}
              </p>
            ) : null}
          </DialogPanel>
          <DialogFooter className="sm:justify-between">
            {shift ? (
              <>
                <Button className={PHONE_TAP} data-testid="routine-shift-keep" disabled={busy !== null} onClick={keepShift} size="sm" variant="outline">
                  Keep {shift.mismatch.runs}
                </Button>
                <Button className={PHONE_TAP} data-testid="routine-shift" disabled={busy !== null || target === null} onClick={() => void shiftToYourTime()} size="sm">
                  {busy === "save" ? "Shifting…" : `Run at ${shift.mismatch.meant} your time`}
                </Button>
              </>
            ) : routine ? (
              <div className="grid grid-cols-3 gap-2 sm:flex sm:flex-row [&>*]:max-sm:px-2">
                <Button className={PHONE_TAP} data-testid="routine-delete" disabled={busy !== null} onClick={() => setConfirmDelete(true)} size="sm" variant="destructive-outline">
                  Delete
                </Button>
                <Button
                  className={cn(PHONE_TAP, onceOver !== null && "hidden")}
                  busy={busy === "pause"}
                  data-testid="routine-pause"
                  disabled={busy !== null || onceOver !== null}
                  onClick={() =>
                    void act(
                      "pause",
                      // Resume refuses while its own model can't run here (QA-2 B3 review: the launcher paused it; Claude would quietly use Opus).
                      () =>
                        !routine.enabled && modelUnavailableHere(routine.model, BOTS_PROVIDER_INSTANCE_ID, hostModels)
                          ? Promise.resolve({ ok: false, error: `${routine.model.model} isn't available on this computer: save the routine to put it on ${bot.name}'s model, then resume it.` })
                          : runCommand(t3.routines.setEnabled, { environmentId: bot.environmentId, id: routine.id, enabled: !routine.enabled }),
                      routine.enabled ? `Paused ${routineTitle(routine.title)}` : `Resumed ${routineTitle(routine.title)}`,
                    )
                  }
                  size="sm"
                  variant="outline"
                >
                  {routine.enabled ? "Pause" : "Resume"}
                </Button>
                <Button
                  className={PHONE_TAP}
                  busy={busy === "run"}
                  data-testid="routine-run"
                  disabled={busy !== null}
                  onClick={() => void act("run", () => runRoutineNowChecked({ environmentId: bot.environmentId, id: routine.id, model: routine.model, slug: bot.slug, models: hostModels }), `Sent ${routineTitle(routine.title)} to the chat`)}
                  size="sm"
                  title="Send its prompt to the chat now"
                  variant="outline"
                >
                  {busy === "run" ? "Running…" : "Run now"}
                </Button>
              </div>
            ) : (
              <span className="max-sm:hidden" />
            )}
            {!shift && editable ? (
              <Button className={PHONE_TAP} busy={busy === "save"} data-testid="routine-save" disabled={busy !== null || target === null || !dirty} onClick={() => void save()} size="sm">
                {busy === "save" ? "Saving…" : routine ? "Save" : "Create routine"}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogPopup>
      </Dialog>
      {received && routine !== null && eventTrigger !== null ? <EventsReceived onClose={() => setReceived(false)} routineId={routine.id} slug={bot.slug} title={routine.title} trigger={eventTrigger} /> : null}
      <AlertDialog onOpenChange={setConfirmDelete} open={confirmDelete}>
        <AlertDialogPopup data-testid="routine-delete-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {routineTitle(routine?.title)}?</AlertDialogTitle>
            <AlertDialogDescription>It won't run again. What it already did stays in the chat.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button className={PHONE_TAP} variant="ghost" />}>Keep it</AlertDialogClose>
            <Button className={PHONE_TAP} busy={busy === "delete"} data-testid="routine-delete-confirmed" onClick={() => void remove()} variant="destructive">
              Delete routine
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
