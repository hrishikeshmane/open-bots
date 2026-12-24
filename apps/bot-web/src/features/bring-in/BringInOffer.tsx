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
import { ChevronRightIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useIsPhoneCredential } from "../../connection/control";
import { PILL, SECONDARY } from "../settings/rows";
import { OutcomeLines } from "./parts";
import { useBringIn } from "./useBringIn";

export interface BringInOfferProps {
  /** Called once when a bring-in finished: the keeper's message (Markdown) and the counts behind it. */
  readonly onSummary?: (markdown: string, outcome: BringInOutcome) => void;
  /** "Not now": the caller hides the card (and remembers it). */
  readonly onDismiss?: () => void;
  /** Past the chat's first reply: one quiet line that opens the card again, until it is answered. */
  readonly folded?: boolean;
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
  // Opened again by a tap: it stays a card in this view.
  const [opened, setOpened] = useState(false);
  const lookButton = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    // The line's button is gone: the keyboard goes on from the card's own.
    if (opened) lookButton.current?.focus({ preventScroll: true });
  }, [opened]);
  if (phone) return null;

  // Only a card nobody has touched folds: one that is reading, showing or bringing in stays as it is.
  if (props.folded === true && !opened && state.step === "idle") {
    return (
      <div className="flex min-w-0 items-center gap-0.5 text-13 text-muted-foreground" data-step="folded" data-testid="bring-in-offer">
        <Button aria-expanded={false} className={cn(PILL, "h-auto min-w-0 shrink justify-start py-1 text-start text-13 font-normal whitespace-normal text-muted-foreground touch:h-auto touch:min-h-11 max-md:text-14 sm:h-auto sm:text-13")} data-testid="bring-in-offer-open" onClick={() => setOpened(true)} variant="ghost">
          <span className="min-w-0">Bring in from Claude Code or Codex</span>
          <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 text-faint" />
        </Button>
        <Button aria-label="Not now" className="shrink-0 text-muted-foreground touch:size-11" data-testid="bring-in-offer-not-now" onClick={props.onDismiss} size="icon-sm" title="Not now" variant="ghost">
          <XIcon className="size-3.5" />
        </Button>
      </div>
    );
  }

  const card = "grid gap-3 rounded-2xl border border-border-soft bg-surface p-4 text-14 dark:border-transparent";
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
        <p className="text-13 text-destructive-foreground" role="alert">
          {state.error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {/* An offer, not a decision: its yes is the quiet pill too, so a card waiting on the owner stays the one filled button. */}
        <Button className={SECONDARY} data-testid="bring-in-offer-look" ref={lookButton} disabled={!flow.ready || state.step === "looking"} onClick={() => void flow.look()} variant="ghost">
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
