/**
 * The seam for the first-run flow (unit install-ux owns where it shows): one card that offers to
 * bring in what the owner built in Claude Code and Codex, previews it as counts, brings it in on a
 * tap, and hands back the "here's what came over" message for the first Bot's chat.
 *
 *   <BringInOffer onSummary={(markdown, outcome) => postAsFirstBot(markdown)} onDismiss={…} />
 *
 * It reads nothing until the owner taps Look. On a phone (a device token) it renders nothing: the
 * launcher only reads the agent homes for the computer itself. `onSummary` is called once per
 * bring-in, after everything was written; the same text is `bringInSummary(outcome)`.
 */
import { bringInSummary, plannedOutcome, summaryLines, type BringInOutcome } from "@open-bots/bot-kit/importer";
import { Button } from "@open-bots/bot-ui/components/button";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { useIsPhoneCredential } from "../../connection/control";
import { PILL, SECONDARY } from "../settings/rows";
import { OutcomeLines } from "./parts";
import { useBringIn } from "./useBringIn";

export interface BringInOfferProps {
  /** Called once when a bring-in finished: the keeper's message (Markdown) and the counts behind it. */
  readonly onSummary?: (markdown: string, outcome: BringInOutcome) => void;
  /** "Not now": the caller hides the card (and remembers it). */
  readonly onDismiss?: () => void;
}

export function BringInOffer(props: BringInOfferProps) {
  const phone = useIsPhoneCredential();
  const flow = useBringIn();
  const { state } = flow;
  const told = useRef<string | null>(null);
  const { onSummary } = props;
  useEffect(() => {
    if (state.step !== "done" || told.current === state.run.id) return;
    told.current = state.run.id;
    onSummary?.(bringInSummary(state.outcome), state.outcome);
  }, [onSummary, state]);
  if (phone) return null;

  const card = "grid gap-3 rounded-2xl border border-border-soft bg-surface p-4 text-[14px] dark:border-transparent";
  if (state.step === "preview" || state.step === "bringing") {
    const lines = summaryLines(plannedOutcome(state.plan));
    // Text that needs a look is reviewed on the page, with its findings beside the tick.
    const needsPage = state.plan.needsLook > 0;
    return (
      <div className={card} data-step={state.step} data-testid="bring-in-offer">
        <p className="text-foreground">{state.plan.empty ? "Nothing new to bring in from Claude Code or Codex." : "This is what I'd bring in:"}</p>
        {lines.length > 0 ? (
          <ul className="grid gap-1 text-muted-foreground">
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {needsPage ? (
            <Button className={PILL} data-testid="bring-in-offer-review" render={<Link to="/bring-in" />}>
              Review it first
            </Button>
          ) : (
            <Button className={PILL} data-testid="bring-in-offer-go" disabled={state.plan.empty || state.step === "bringing"} onClick={() => void flow.bring(state.plan)}>
              {state.step === "bringing" ? <Spinner className="size-4" /> : null}
              Bring it in
            </Button>
          )}
          <Button className={SECONDARY} data-testid="bring-in-offer-not-now" disabled={state.step === "bringing"} onClick={props.onDismiss} variant="ghost">
            Not now
          </Button>
        </div>
      </div>
    );
  }
  if (state.step === "done") {
    return (
      <div className={card} data-step="done" data-testid="bring-in-offer">
        <OutcomeLines outcome={state.outcome} />
      </div>
    );
  }
  return (
    <div className={card} data-step={state.step} data-testid="bring-in-offer">
      <p className="text-foreground">Used Claude Code or Codex? I can bring in your agents as Bots, and your instructions and memories into my notes.</p>
      {state.step === "error" ? (
        <p className="text-[13px] text-destructive-foreground" role="alert">
          {state.error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {/* An offer, not a decision: its yes is the quiet pill too, so a card waiting on the owner stays the one filled button (taste-3). */}
        <Button className={SECONDARY} data-testid="bring-in-offer-look" disabled={!flow.ready || state.step === "looking"} onClick={() => void flow.look()} variant="ghost">
          {state.step === "looking" ? <Spinner className="size-4" /> : null}
          {state.step === "looking" ? "Looking…" : "See what's there"}
        </Button>
        <Button className={cn(PILL, "text-muted-foreground")} data-testid="bring-in-offer-not-now" onClick={props.onDismiss} variant="ghost">
          Not now
        </Button>
      </div>
    </div>
  );
}
