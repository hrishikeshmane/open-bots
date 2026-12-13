/**
 * The primary Bot's offer in its home chat (bot-kit `bots/primary.ts`; research 25 §6.4 M1):
 * OpenBots' own scripted bubble, never model output and never a model turn, carrying the existing
 * routine proposal card for a "Look ahead" routine (weekdays 08:30, in this chat). Create routine
 * saves it through the card's own path (ProposalRow, `createFromCard`) with the Bot's look-ahead
 * source, so it is found again (Remove primary turns it off) and never made twice. Not now and
 * Don't offer again go to the Bot's offer ledger (BotState.offers): the offer doesn't come back
 * (Not now: until the Bot is made primary again). It shows once in the chat's flow (offerPlace.ts) while the Bot is
 * primary, its look-ahead routine isn't on, and OpenBot's first run (if any) is over. Starred again
 * after a Remove primary, its routine is off: the offer shows again and Create turns it back on.
 *
 * The Bot the first run made (its state has `firstRun`) is offered the morning brief here instead
 * (`kind: "brief"`, unit onboarding-2): the brief does Look ahead's job (docs/design/proactive.md),
 * and a newcomer met the same idea twice, the brief beside the card of jobs and Look ahead under
 * the first reply. Now the first screen is only the hello and the jobs, and the one offer waits
 * for the first reply. Its Not now goes to the same ledger entry as Look ahead's.
 */
import { useAtomValue } from "@effect/atom-react";
import { LOOK_AHEAD_OFFER, lookAheadProposalJson, lookAheadSource, PRIMARY_OFFER_COPY, type BotRecord, type LookAheadRoutine } from "@open-bots/bot-kit/bots";
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import type { BotOfferMark } from "@open-bots/bot-kit/domain";
import { displayName } from "@open-bots/bot-kit/roster";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { XIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { t3 } from "../../connection/client";
import { useIsPhoneCredential } from "../../connection/control";
import { lookAheadRoutineId, markOffer, primarySlugOf, useBotDirectory } from "../../lib/bots";
import { useRoutineClock } from "../../lib/routineClock";
import { useProactive } from "../../lib/proactive";
import { toast } from "~/lib/toast";
import { BriefOffer } from "../proactive/BriefOffer";
import { primaryOfferPlan, type PrimaryOfferKind } from "./primaryOfferPlan";
import { ProposalRow, type ProposalContext } from "./ProposalRow";
import { leaveRow } from "./StarterOffer";

export interface PrimaryOfferContext {
  readonly slug: string;
  /** The look-ahead card's block (bot-kit `lookAheadProposalJson`) and its source with the launcher. */
  readonly json: string;
  readonly source: string;
  readonly answer: (outcome: BotOfferMark["outcome"]) => void;
  /** Its routine is on now (made or turned back on from this card): nothing more to turn down. */
  readonly created: boolean;
  /** What is offered: the Look ahead routine card, or (the first run's Bot) the morning brief. */
  readonly kind: PrimaryOfferKind;
}

const NO_ROWS: ReadonlyArray<BotFeedRow> = [];


/** The offer's row and what it needs, for the Bot's home chat (null record: not one). */
export function usePrimaryOffer(input: { readonly record: BotRecord | null; readonly threadId: string; readonly environmentId: EnvironmentId }) {
  const { record, threadId, environmentId } = input;
  const directory = useBotDirectory();
  const clock = useRoutineClock();
  const routines = useAtomValue(t3.routines.listAtom(environmentId));
  const onHome = record !== null && record.state !== null && record.homeThread?.id === threadId;
  const slug = record?.slug ?? null;
  const primary = onHome && primarySlugOf(directory.records) === slug;
  // Said here, until the stored state catches up (or the write fails).
  const [answered, setAnswered] = useState(false);
  const info = "value" in clock ? clock.value : null;
  // The morning brief does Look ahead's job (docs/design/proactive.md): while it is on, no Look ahead offer.
  const proactive = useProactive();
  const briefOn = proactive.status === "ready" && proactive.view.settings.brief;
  const known = clock.status === "ready" && routines.status === "ready" && proactive.status !== "loading";
  const routineId = slug === null ? null : lookAheadRoutineId(info, slug);
  const existing = routineId === null ? null : (routines.routines.find((routine) => routine.id === routineId) ?? null);
  const routine: LookAheadRoutine = existing === null ? "none" : existing.enabled ? "on" : "off";
  const hasRoutine = routine === "on";
  const phone = useIsPhoneCredential();
  const { kind, eligible, fresh } = primaryOfferPlan({ primary, state: record?.state ?? null, answered, proactiveReady: proactive.status === "ready", briefOn, phone, known, routine });
  // Once shown, it stays while this chat is open: Create routine turns it into "Created", not gone.
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (fresh) setShown(true);
  }, [fresh]);
  // Another Bot, or the star gone: what this chat said or showed starts over.
  useEffect(() => {
    if (primary) return;
    setShown(false);
    setAnswered(false);
  }, [slug, primary]);
  const visible = eligible && (fresh || shown);

  // The other Bots, named in the prompt, so a handoff card has someone to go to.
  const team = useMemo(
    () => directory.records.filter((other) => other.slug !== slug && other.state?.placement.hidden !== true).map((other) => ({ slug: other.slug, name: displayName(other.spec?.name ?? "") || other.slug })),
    [directory.records, slug],
  );
  const json = useMemo(() => lookAheadProposalJson(team), [team]);
  const answer = useCallback(
    (outcome: BotOfferMark["outcome"]) => {
      if (slug === null) return;
      setAnswered(true);
      void markOffer(slug, LOOK_AHEAD_OFFER, outcome).then((result) => {
        if (result.ok) return;
        setAnswered(false);
        toast({ type: "error", title: "Couldn't save that", description: result.error });
      });
    },
    [slug],
  );
  const context = useMemo((): PrimaryOfferContext | null => (slug === null || !visible ? null : { slug, json, source: lookAheadSource(slug), answer, created: hasRoutine, kind }), [slug, visible, json, answer, hasRoutine, kind]);
  const rows = useMemo((): ReadonlyArray<BotFeedRow> => (visible ? [{ kind: "offer", key: "offer:look-ahead", offer: "look-ahead", header: null, continues: false }] : NO_ROWS), [visible]);
  return { rows, context };
}

export function PrimaryOfferRow(props: { readonly context: PrimaryOfferContext | null; readonly proposals: ProposalContext | null; readonly environmentId: EnvironmentId }) {
  const { context } = props;
  // Dismiss or Not now: the row steps out of the layout and fades while the rows under it glide up (StarterOffer's leaveRow).
  const [leaving, setLeaving] = useState<BotOfferMark["outcome"] | null>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const answer = context?.answer;
  useEffect(() => {
    if (leaving === null || answer === undefined) return;
    return leaveRow(rowRef.current, () => answer(leaving));
  }, [leaving, answer]);
  if (context === null) return null;
  if (context.kind === "brief") {
    return (
      <div
        className={cn("w-full max-w-[min(100%,34rem)]", leaving !== null && "opacity-0 transition-opacity duration-(--duration-exit) ease-(--ease-out)")}
        data-offer="brief"
        data-state={leaving !== null ? "leaving" : undefined}
        data-testid="primary-offer"
        inert={leaving !== null}
        ref={rowRef}
      >
        <BriefOffer onDismiss={() => setLeaving("not-now")} />
      </div>
    );
  }
  return (
    <div
      className={cn("grid w-full max-w-[min(100%,34rem)] gap-2", leaving !== null && "opacity-0 transition-opacity duration-(--duration-exit) ease-(--ease-out)")}
      data-offer="look-ahead"
      data-state={leaving !== null ? "leaving" : undefined}
      data-testid="primary-offer"
      inert={leaving !== null}
      ref={rowRef}
    >
      {/* Grok's bot bubble, as OpenBot's first run draws it: OpenBots' own words on the surface colour. */}
      <div className="flex w-fit max-w-full items-start gap-2 rounded-2xl border border-border-soft bg-surface py-3 ps-4 pe-2 text-[14.5px] leading-relaxed text-foreground max-md:text-[15px]" data-testid="primary-offer-bubble">
        <p className="min-w-0 flex-1" dir="auto">
          {PRIMARY_OFFER_COPY.bubble}
        </p>
        {context.created ? null : (
          <button
            aria-label={PRIMARY_OFFER_COPY.dismiss}
            className="press -my-1 grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-row-hover hover:text-strong max-md:size-11"
            data-testid="primary-offer-dismiss"
            onClick={() => setLeaving("dismissed")}
            title={PRIMARY_OFFER_COPY.dismiss}
            type="button"
          >
            <XIcon className="size-3.5" />
          </button>
        )}
      </div>
      <ProposalRow
        context={props.proposals}
        environmentId={props.environmentId}
        offer={{ source: context.source, summary: PRIMARY_OFFER_COPY.summary, onNotNow: () => setLeaving("not-now") }}
        row={{ itemId: "primary-offer", index: 0, json: context.json, refused: null }}
      />
    </div>
  );
}
