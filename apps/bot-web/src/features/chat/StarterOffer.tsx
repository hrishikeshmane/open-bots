/**
 * A template Bot's starter routine offer in its home chat (bot-kit `bots/starter.ts`): one row of
 * OpenBots' own words, never model output and never a model turn. "Morning brief is ready ·
 * Weekdays at 7:30 AM" with Turn on and Not now. Turn on saves the existing paused routine through
 * the dialog's path (`~/lib/starterRoutine`, `saveRoutine`), after the checks a routine card makes;
 * the row then says it is on, with Open, until the chat closes. Not now goes in the Bot's offer
 * ledger (BotState.offers) for good. It shows after the chat's rows.
 */
import { useAtomValue } from "@effect/atom-react";
import { STARTER_OFFER_COPY, starterOffer, starterOfferId, starterTurnOnBlock, type BotRecord, type StarterOffer } from "@open-bots/bot-kit/bots";
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { runsPerDay, whenText } from "@open-bots/bot-kit/routines";
import { Button } from "@open-bots/bot-ui/components/button";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { useCallback, useEffect, useMemo, useState } from "react";

import { useShell } from "../../app/shell/ShellContext";
import { t3 } from "../../connection/client";
import { useIsPhoneCredential } from "../../connection/control";
import { markOffer } from "../../lib/bots";
import { useBotLimits } from "../../lib/limits";
import { browserTimeZone, clockReadiness, installZone, useRoutineClock } from "../../lib/routineClock";
import { turnOnStarter } from "../../lib/starterRoutine";
import { toast } from "~/lib/toast";
import { PHONE_TAP } from "../connection/ui";
import { requestRoutineDialog } from "../details/intents";
import type { ProposalContext } from "./ProposalRow";

export interface StarterOfferContext {
  readonly slug: string;
  readonly offer: StarterOffer;
  /** Turned on from this row: it says so (with Open) instead of offering. */
  readonly on: boolean;
  readonly turnedOn: () => void;
  readonly notNow: () => void;
}

const NO_ROWS: ReadonlyArray<BotFeedRow> = [];

/** The offer's row and what it needs, for the Bot's home chat (null record: not one). */
export function useStarterOffer(input: { readonly record: BotRecord | null; readonly threadId: string; readonly environmentId: EnvironmentId }) {
  const { record, threadId, environmentId } = input;
  const list = useAtomValue(t3.routines.listAtom(environmentId));
  const onHome = record !== null && record.state !== null && record.spec !== null && record.homeThread?.id === threadId;
  const slug = record?.slug ?? null;
  const [answered, setAnswered] = useState(false);
  // Once turned on here, the row stays while this chat is open (it says "is on", with Open).
  const [kept, setKept] = useState<StarterOffer | null>(null);
  const fresh = useMemo(
    () => (!onHome || list.status !== "ready" || record?.spec == null || record.state == null ? null : starterOffer({ spec: record.spec, state: record.state, tasks: list.routines })),
    [onHome, list.status, list.routines, record?.spec, record?.state],
  );
  // Another Bot: what this chat said starts over.
  useEffect(() => {
    setAnswered(false);
    setKept(null);
  }, [slug]);
  const offer = kept ?? (answered ? null : fresh);
  const turnedOn = useCallback(() => setKept(fresh), [fresh]);
  const notNow = useCallback(() => {
    if (slug === null || fresh === null) return;
    setAnswered(true);
    void markOffer(slug, starterOfferId(fresh.routineId), "dismissed").then((result) => {
      if (result.ok) return;
      setAnswered(false);
      toast({ type: "error", title: "Couldn't save that", description: result.error });
    });
  }, [slug, fresh]);
  const context = useMemo((): StarterOfferContext | null => (slug === null || offer === null ? null : { slug, offer, on: kept !== null, turnedOn, notNow }), [slug, offer, kept, turnedOn, notNow]);
  const rows = useMemo((): ReadonlyArray<BotFeedRow> => (context === null ? NO_ROWS : [{ kind: "offer", key: `offer:${starterOfferId(context.offer.routineId)}`, offer: "starter", header: null, continues: false }]), [context]);
  return { rows, context };
}

export function StarterOfferRow(props: { readonly context: StarterOfferContext | null; readonly proposals: ProposalContext | null; readonly environmentId: EnvironmentId }) {
  const { context, proposals } = props;
  const shell = useShell();
  const phone = useIsPhoneCredential();
  const clock = useRoutineClock();
  const info = "value" in clock ? clock.value : null;
  const limits = useBotLimits(context?.slug ?? null);
  const list = useAtomValue(t3.routines.listAtom(props.environmentId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (context === null) return null;
  const { offer } = context;
  const zone = offer.zone ?? installZone(info);
  const when = whenText(offer.when, zone, { viewerZone: browserTimeZone() }).sentence;
  const task = list.routines.find((routine) => routine.id === offer.taskId) ?? null;
  const block = starterTurnOnBlock({
    phone,
    hasTarget: proposals?.target != null,
    modelProblem: proposals?.modelProblem ?? null,
    clockProblem: clockReadiness(clock),
    limits: limits.status === "ready" ? { cap: limits.value.limits.runsPerDay, paused: limits.value.pause !== null } : null,
    perDay: runsPerDay(offer.when),
  });
  // Still reading: the button waits, nothing is said.
  const reading = block !== null && block.endsWith("…");

  const turnOn = async () => {
    if (block !== null || busy || task === null || proposals?.target == null) return;
    setBusy(true);
    setError(null);
    const result = await turnOnStarter({ slug: context.slug, target: proposals.target, offer, task, zone: installZone(info) });
    setBusy(false);
    if (!result.ok) setError(result.error);
    else context.turnedOn();
  };
  const open = () => {
    requestRoutineDialog({ slug: context.slug, routineId: offer.taskId });
    shell.setDetailsOpen(true);
  };

  return (
    <div className="grid w-full max-w-[min(100%,34rem)] gap-1.5" data-routine={offer.routineId} data-state={context.on ? "on" : "offered"} data-testid="starter-offer">
      {/* OpenBot's bubble, as its first run draws it: OpenBots' own words on the surface colour. */}
      <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-border-soft bg-surface py-2 ps-4 pe-2 text-[14.5px] leading-relaxed text-foreground max-md:text-[15px]">
        {/* A phone gives the words their own line, the buttons under them. */}
        <p className="min-w-0 flex-1 max-md:basis-full max-md:pe-2 max-md:pt-1" dir="auto">
          {context.on ? STARTER_OFFER_COPY.on(offer.title) : STARTER_OFFER_COPY.ready(offer.title)}
          <span className="text-muted-foreground"> · {when}</span>
        </p>
        <div className="ms-auto flex shrink-0 items-center gap-1.5">
          {context.on ? (
            <Button className={PHONE_TAP} data-testid="starter-offer-open" onClick={open} size="sm" variant="outline">
              {STARTER_OFFER_COPY.open}
            </Button>
          ) : (
            <>
              <Button className={PHONE_TAP} data-testid="starter-offer-not-now" disabled={busy} onClick={context.notNow} size="sm" variant="ghost">
                {STARTER_OFFER_COPY.notNow}
              </Button>
              <Button className={PHONE_TAP} data-testid="starter-offer-on" disabled={block !== null || busy || task === null} onClick={() => void turnOn()} size="sm">
                {busy ? STARTER_OFFER_COPY.turningOn : STARTER_OFFER_COPY.turnOn}
              </Button>
            </>
          )}
        </div>
      </div>
      {!context.on && (error ?? (reading ? null : block)) ? (
        <p className="px-4 text-xs text-muted-foreground" data-testid="starter-offer-note" role={error ? "alert" : undefined}>
          {error ?? block}
        </p>
      ) : null}
    </div>
  );
}
