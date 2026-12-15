/**
 * A template Bot's starter routine offer in its home chat (bot-kit `bots/starter.ts`): one row of
 * OpenBots' own words, never model output and never a model turn. "Morning brief is ready ·
 * Weekdays at 7:30 AM" with Turn on and Not now. Turn on saves the existing paused routine through
 * the dialog's path (`~/lib/starterRoutine`, `saveRoutine`), after the checks a routine card makes;
 * the row then says it is on, with Open, until the chat closes. Not now goes in the Bot's offer
 * ledger (BotState.offers) for good. It shows once in the chat's flow (offerPlace.ts), never pinned under new replies.
 */
import { useAtomValue } from "@effect/atom-react";
import { STARTER_OFFER_COPY, starterOffer, starterOfferId, starterTurnOnBlock, type BotRecord, type StarterOffer } from "@open-bots/bot-kit/bots";
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { runsPerDay, whenText } from "@open-bots/bot-kit/routines";
import { ChatCardButton } from "@open-bots/bot-ui/chat/ChatCard";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { CheckIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { useShell } from "../../app/shell/ShellContext";
import { t3 } from "../../connection/client";
import { useIsPhoneCredential } from "../../connection/control";
import { markOffer } from "../../lib/bots";
import { useBotLimits } from "../../lib/limits";
import { readCssDuration } from "../../lib/cssTime";
import { browserTimeZone, clockReadiness, installZone, useRoutineClock } from "../../lib/routineClock";
import { turnOnStarter } from "../../lib/starterRoutine";
import { toast } from "~/lib/toast";
import { requestRoutineDialog } from "../details/intents";
import type { OfferState } from "./offerQueue";
import type { ProposalContext } from "./ProposalRow";
import { readRowMotion } from "./rowMotion";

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
  // For the home chat's one-offer rule (offerQueue.ts): the routines still being read may yet bring an offer.
  const state: OfferState = !onHome ? "none" : list.status !== "ready" ? "reading" : context === null ? "none" : context.on ? "answered" : "waiting";
  return { rows, context, state };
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
  // Not now: the row steps out of the layout and fades while the rows under it glide up (leaveRow).
  const [leaving, setLeaving] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const notNow = context?.notNow;
  useEffect(() => {
    if (!leaving || notNow === undefined) return;
    return leaveRow(rowRef.current, notNow);
  }, [leaving, notNow]);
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
    <div
      className={cn("grid w-full max-w-[min(100%,34rem)] gap-1.5", leaving && "opacity-0 transition-opacity duration-(--duration-exit) ease-(--ease-out)")}
      data-routine={offer.routineId}
      data-state={leaving ? "leaving" : context.on ? "on" : "offered"}
      data-testid="starter-offer"
      inert={leaving}
      ref={rowRef}
    >
      {/* OpenBot's bubble, as its first run draws it: OpenBots' own words on the surface colour.
          Keyed by its state: turned on, the new words cross in through a light blur and the check pops (rare, first time). */}
      <div
        className={cn(
          "flex w-full flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl surface-edge bg-surface py-2 ps-4 pe-2 text-[14.5px] leading-relaxed text-foreground max-md:text-[15px]",
          context.on && "transition-[opacity,filter] duration-(--duration-enter) ease-(--ease-out) starting:opacity-0 motion-safe:starting:blur-[2px]",
        )}
        key={context.on ? "on" : "offered"}
      >
        {/* A phone gives the words their own line, the buttons under them. */}
        <p className="min-w-0 flex-1 max-md:basis-full max-md:pe-2 max-md:pt-1" dir="auto">
          {context.on ? <CheckIcon aria-hidden="true" className="me-1.5 -mt-0.5 inline size-4 text-success enter-pop" data-testid="starter-offer-check" strokeWidth={2.5} /> : null}
          {context.on ? STARTER_OFFER_COPY.on(offer.title) : STARTER_OFFER_COPY.ready(offer.title)}
          <span className="text-muted-foreground"> · {when}</span>
        </p>
        {/* A phone: the row of buttons takes the width and shares it, as a card's footer does (a squeezed "Not now" wrapped). */}
        <div className="ms-auto flex shrink-0 items-center gap-1.5 max-md:w-full">
          {context.on ? (
            <ChatCardButton data-testid="starter-offer-open" onClick={open} tone="secondary">
              {STARTER_OFFER_COPY.open}
            </ChatCardButton>
          ) : (
            <>
              {/* An offer, not a decision: both buttons are the chat cards' quiet pills, so a card that waits on the owner stays the one filled button on screen (taste-3). */}
              <ChatCardButton data-testid="starter-offer-not-now" disabled={busy || leaving} onClick={() => setLeaving(true)} tone="ghost">
                {STARTER_OFFER_COPY.notNow}
              </ChatCardButton>
              <ChatCardButton data-testid="starter-offer-on" disabled={block !== null || busy || task === null} onClick={() => void turnOn()} tone="secondary">
                {busy ? STARTER_OFFER_COPY.turningOn : STARTER_OFFER_COPY.turnOn}
              </ChatCardButton>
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

/**
 * The row leaves (choreography: what leaves stops taking space at once): it steps out of the
 * layout where it is drawn, fading (its own `leaving` style), while the rows under it glide up
 * into its place; then `remove` takes it out after --duration-exit. Where they land is read on
 * the next frame, after any glide the feed itself starts (an anchored chat), so they move by what
 * is left; nothing past the screen animates. Reduced motion: they just move up.
 */
export function leaveRow(row: HTMLElement | null, remove: () => void): () => void {
  const wrapper = row?.closest<HTMLElement>("[data-row-key]") ?? null;
  const exitMs = readCssDuration("--duration-exit", 150);
  if (row === null || wrapper === null) {
    const timer = window.setTimeout(remove, exitMs);
    return () => window.clearTimeout(timer);
  }
  const below: Array<{ readonly element: HTMLElement; readonly top: number }> = [];
  for (let next = wrapper.nextElementSibling; next instanceof HTMLElement; next = next.nextElementSibling) {
    const top = next.getBoundingClientRect().top;
    if (top > window.innerHeight) break;
    below.push({ element: next, top });
  }
  const margin = Number.parseFloat(getComputedStyle(wrapper).marginTop) || 0;
  Object.assign(wrapper.style, { height: "0px", marginTop: "0px", overflow: "visible" });
  row.style.translate = `0 ${margin}px`;
  const frame = requestAnimationFrame(() => {
    const first = below[0]?.element;
    if (first === undefined || typeof first.animate !== "function") return;
    const motion = readRowMotion(first);
    if (motion.reduced) return;
    for (const { element, top } of below) {
      const offset = top - element.getBoundingClientRect().top;
      if (element.isConnected && Math.abs(offset) >= 0.5) element.animate([{ transform: `translateY(${offset}px)` }, { transform: "translateY(0)" }], { duration: motion.enterMs, easing: motion.easeOut });
    }
  });
  const timer = window.setTimeout(() => flushSync(remove), exitMs);
  return () => {
    cancelAnimationFrame(frame);
    window.clearTimeout(timer);
  };
}
