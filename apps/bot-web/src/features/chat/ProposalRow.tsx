/**
 * A routine proposal card in a Bot's home chat (docs/hld/routine-proposals.md). The block is
 * checked here, on the owner's clock (bot-kit `parseProposal`: a "once" time may have passed);
 * Create routine saves it through the dialog's own path (`~/lib/routineClock` saveRoutine), with
 * the card as its source, so each card creates one routine and then says so. A proposal that
 * alone runs more often than the Bot's cap on automatic work can't be created here. An offer
 * (PrimaryOffer.tsx) whose routine exists but is off turns that routine back on instead.
 */
import { useAtomValue } from "@effect/atom-react";
import { lookAheadCapBlock } from "@open-bots/bot-kit/bots";
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import {
  botRoutines,
  checkDraft,
  nextRuns,
  parseProposal,
  proposalDraft,
  runsPerDay,
  whenText,
  type RoutineClockEntry,
  type RoutineTarget,
  type RoutineWhen,
} from "@open-bots/bot-kit/routines";
import { RoutineProposalCard, type RoutineProposalState, type RoutineProposalView } from "@open-bots/bot-ui/chat/ProposalCard";
import type { EnvironmentId, RoutineView } from "@open-bots/t3-adapter";
import { useMemo, useState } from "react";

import { useShell } from "../../app/shell/ShellContext";
import { t3 } from "../../connection/client";
import { useBotLimits } from "../../lib/limits";
import { runCommand } from "../../lib/commands";
import { browserTimeZone, clockReadiness, createFromCard, installZone, useRoutineClock } from "../../lib/routineClock";
import { requestRoutineDialog } from "../details/intents";
import { useIsPhoneCredential } from "../../connection/control";

/** What a Bot's home chat knows for its proposal cards; null in a chat that is no Bot's own. */
export interface ProposalContext {
  readonly slug: string;
  readonly botName: string;
  readonly projectId: string;
  /** Where its routines run; null when the Bot has no home chat or model yet. */
  readonly target: RoutineTarget | null;
  /**
   * Why no routine may be made on the Bot's model now (lib/bots `botModelProblem`: this host lacks
   * it, and the routine would quietly run on Claude's default; QA-2 B3 review), or null.
   */
  readonly modelProblem?: string | null;
}

/** The cap's default when the launcher's limits can't be read (bot-kit limits DEFAULT). */
const DEFAULT_CAP = 48;

/** A routine's runs a day for the cap: on its own clock when the launcher keeps one (a once reminder is a T3 interval, but runs once). */
function runsOf(routine: RoutineView, entry: RoutineClockEntry | null): number {
  if (!routine.enabled) return 0;
  if (entry !== null) return entry.when.kind === "once" ? (entry.state === "pending" ? 1 : 0) : runsPerDay(entry.when);
  if (routine.schedule.type === "interval") return Math.max(1, Math.floor((24 * 60) / Math.max(1, routine.schedule.everyMs / 60_000)));
  return routine.schedule.type === "daily" ? 1 : 0;
}

/**
 * `summary`: an offer of OpenBots' own says what it does in plain words, its prompt folded, and no runs line (the cap speaks only past it, in the warning).
 * A once reminder that ran (`state` "done") has no runs line either: its When already says "Ran once", and the cap no longer applies to it.
 */
export function viewOf(title: string, prompt: string, when: RoutineWhen, zone: string, botName: string, cap: number, nowMs: number, summary: string | null = null, state: RoutineClockEntry["state"] = null): RoutineProposalView {
  const text = whenText(when, zone, { viewerZone: browserTimeZone(), state });
  const format = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: zone });
  const perDay = runsPerDay(when);
  return {
    title,
    prompt,
    summary,
    when: text.sentence,
    zone: text.zone,
    nextRuns: when.kind === "once" ? [] : nextRuns(when, zone, nowMs).map((at) => format.format(at)),
    perDay: summary !== null || state === "done" ? null : `${when.kind === "once" ? "Runs once" : perDay === 1 ? "1 run a day" : `${perDay} runs a day`} · this Bot's cap is ${cap} a day`,
    where: `In ${botName}'s chat, at its permission level`,
    once: when.kind === "once",
  };
}

/** An offer OpenBots makes with this card (features/chat/PrimaryOffer.tsx): its own source, what it does in plain words, and Not now. */
export interface ProposalOffer {
  /** The card's id with the launcher (`proposal:…`), instead of the reply item's. */
  readonly source: string;
  /** What the routine does, shown in place of its prompt (bot-kit PRIMARY_OFFER_COPY.summary). */
  readonly summary: string;
  readonly onNotNow: () => void;
}

export function ProposalRow(props: {
  readonly row: Pick<Extract<BotFeedRow, { kind: "proposal" }>, "itemId" | "index" | "json" | "refused">;
  readonly context: ProposalContext | null;
  readonly environmentId: EnvironmentId;
  readonly offer?: ProposalOffer | undefined;
}) {
  const { row, context } = props;
  const shell = useShell();
  const phone = useIsPhoneCredential();
  const clock = useRoutineClock();
  const info = "value" in clock ? clock.value : null;
  const zone = installZone(info);
  const list = useAtomValue(t3.routines.listAtom(props.environmentId));
  const limits = useBotLimits(context?.slug ?? null);
  const cap = limits.status === "ready" ? limits.value.limits.runsPerDay : DEFAULT_CAP;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<{ readonly id: string; readonly warning: string | null } | null>(null);
  const offer = props.offer ?? null;
  const source = offer?.source ?? `proposal:${row.itemId}:${row.index}`;
  // Parsed once per block and zone: "now" moves only for a once proposal's own check.
  const [nowMs] = useState(() => Date.now());
  const parsed = useMemo(() => parseProposal(row.json, { timeZone: zone, nowMs }), [row.json, zone, nowMs]);

  // Already created from this card (here, in another tab, before a reload): the routine it made.
  // A once reminder that ran is gone from the server (it removes a one-time task once its turn
  // completed); the launcher's record of it, done, is what the card remembers.
  const routines = list.routines;
  const ranOnce = (entry: RoutineClockEntry) => entry.when.kind === "once" && entry.state === "done";
  const createdId =
    made?.id ??
    (info === null ? null : (Object.entries(info.routines).find(([id, entry]) => entry.source === source && (routines.some((routine) => routine.id === id) || ranOnce(entry)))?.[0] ?? null));
  const created = createdId === null ? null : (routines.find((routine) => routine.id === createdId) ?? null);
  const entry = createdId === null || info === null ? null : (info.routines[createdId] ?? null);
  const ran = created === null && entry !== null && ranOnce(entry) ? entry : null;

  const open = (routineId: string) => {
    if (!context) return;
    requestRoutineDialog({ slug: context.slug, routineId });
    shell.setDetailsOpen(true);
  };

  const others = useMemo(
    () => (context === null ? 0 : botRoutines(routines, context.projectId).reduce((sum, routine) => sum + (routine.id === createdId ? 0 : runsOf(routine, info?.routines[routine.id] ?? null)), 0)),
    [routines, context, createdId, info],
  );

  // An offer whose routine exists but is off (the Bot starred again after a Remove primary): its
  // Create turns that routine back on (no second task), never past the cap's pause.
  const reviving = offer !== null && created !== null && !created.enabled && made === null;

  let view: RoutineProposalView | null = null;
  let state: RoutineProposalState;
  if (ran !== null) {
    // Its time has passed, so the block is read as it was when the routine was made.
    const then = parseProposal(row.json, { timeZone: ran.timeZone, nowMs: Date.parse(ran.savedAt) });
    view = then.ok ? viewOf(then.proposal.title, then.proposal.prompt, ran.when, ran.timeZone, context?.botName ?? "this Bot", cap, nowMs, offer?.summary ?? null, "done") : null;
    state = { kind: "created", note: null };
  } else if (reviving && created !== null) {
    const when = entry?.when ?? (parsed.ok ? parsed.proposal.when : null);
    view = when === null ? null : viewOf(created.title, created.prompt, when, entry?.timeZone ?? zone, context?.botName ?? "this Bot", cap, nowMs, offer?.summary ?? null);
    const capBlock = limits.status === "ready" ? lookAheadCapBlock(limits.value.pause) : null;
    if (phone) state = { kind: "blocked", reason: "Turn it on on your computer: a phone can't change routines." };
    else if (context === null || context.target === null) state = { kind: "blocked", reason: "This Bot has no home chat or model yet, so it can't have routines." };
    else if (context.modelProblem) state = { kind: "blocked", reason: context.modelProblem };
    else if (limits.status !== "ready") state = { kind: "blocked", reason: "Reading this Bot's cap on automatic work…" };
    else if (capBlock !== null) state = { kind: "blocked", reason: capBlock };
    else if (busy) state = { kind: "creating" };
    else {
      const total = others + (when === null ? 1 : runsPerDay(when));
      state = { kind: "ready", warning: total > cap ? `With its other routines that's ${total} runs a day: the cap pauses them at ${cap}.` : null };
    }
  } else if (created !== null) {
    const when = entry?.when ?? (parsed.ok ? parsed.proposal.when : null);
    view = when === null ? null : viewOf(created.title, created.prompt, when, entry?.timeZone ?? zone, context?.botName ?? "this Bot", cap, nowMs, offer?.summary ?? null);
    state = { kind: "created", note: made?.warning ?? null };
  } else if (row.refused) {
    // A handoff's run (or one nobody can attribute) can't set up automatic work: nothing to create or edit.
    state = { kind: "invalid", reason: row.refused };
  } else if (!parsed.ok) {
    state = { kind: "invalid", reason: parsed.reason };
  } else {
    const { proposal } = parsed;
    view = viewOf(proposal.title, proposal.prompt, proposal.when, zone, context?.botName ?? "this Bot", cap, nowMs, offer?.summary ?? null);
    const perDay = runsPerDay(proposal.when);
    const notReady = clockReadiness(clock);
    if (phone) {
      // Making a routine binds automatic work to a Bot: the computer's (the phone's token can't).
      state = { kind: "blocked", reason: "Create it on your computer: a phone can't add routines." };
    } else if (context === null || context.target === null) {
      state = { kind: "blocked", reason: context === null ? "Open its home chat to create it." : "This Bot has no home chat or model yet, so it can't have routines." };
    } else if (context.modelProblem) {
      state = { kind: "blocked", reason: context.modelProblem };
    } else if (notReady !== null) {
      // Without the launcher's clock a once reminder would repeat: nothing is created until it's read.
      state = { kind: "blocked", reason: notReady };
    } else if (proposal.when.kind === "every" && perDay > cap) {
      state = { kind: "blocked", reason: `It would run ${perDay} times a day, more than this Bot's cap of ${cap}. Ask for a longer interval, or raise the cap in its details.` };
    } else if (busy) {
      state = { kind: "creating" };
    } else {
      const total = others + (proposal.when.kind === "once" ? 1 : perDay);
      state = { kind: "ready", warning: total > cap ? `With its other routines that's ${total} runs a day: the cap pauses them at ${cap}.` : null };
    }
  }

  const turnOn = async (id: string) => {
    if (context?.target == null || context.modelProblem || busy || limits.status !== "ready" || lookAheadCapBlock(limits.value.pause) !== null) return;
    setBusy(true);
    setError(null);
    const result = await runCommand(t3.routines.setEnabled, { environmentId: props.environmentId, id, enabled: true });
    setBusy(false);
    if (!result.ok) setError(result.error);
    else setMade({ id, warning: null });
  };

  const create = async () => {
    if (reviving && createdId !== null) return turnOn(createdId);
    if (!parsed.ok || context?.target == null || context.modelProblem || busy) return;
    setBusy(true);
    setError(null);
    const draft = proposalDraft(parsed.proposal);
    // The same check as the form, at the moment of the tap (a once time may have passed since).
    const check = checkDraft(draft, { timeZone: zone, nowMs: Date.now() });
    if (!check.ok) {
      setBusy(false);
      setError(Object.values(check.errors)[0] ?? "It can't be saved as it is.");
      return;
    }
    // Claimed with the launcher first: two tabs never create one card twice.
    const result = await createFromCard({ slug: context.slug, target: context.target, draft, when: check.when, zone, source });
    setBusy(false);
    if (!result.ok) {
      if ("code" in result && result.code === "created" && result.existingId !== null) setMade({ id: result.existingId, warning: null });
      else setError(result.error);
      return;
    }
    setMade({ id: result.value.id, warning: result.warning });
  };

  return (
    <RoutineProposalCard
      error={error}
      onCreate={() => void create()}
      onEdit={
        parsed.ok && context?.target != null && created === null && !phone
          ? () => {
              requestRoutineDialog({ slug: context.slug, routineId: "new", draft: proposalDraft(parsed.proposal), source, zone });
              shell.setDetailsOpen(true);
            }
          : undefined
      }
      onNotNow={offer !== null && (created === null || reviving) ? offer.onNotNow : undefined}
      onOpen={createdId === null || ran !== null ? undefined : () => open(createdId)}
      state={state}
      view={view}
    />
  );
}
