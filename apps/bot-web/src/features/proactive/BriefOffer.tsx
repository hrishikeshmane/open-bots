/**
 * The morning brief's offer, shown once under the first Bot's first reply (chat/PrimaryOffer.tsx,
 * unit onboarding-2; it sat under the first run's card of jobs before): one card that offers the
 * morning brief ("Want a short brief each morning?"), turns the brief and check-ins on with one
 * tap, and says so. Nothing runs before the tap; on a phone (a device token) it renders nothing:
 * turning automatic work on stays on the computer.
 *
 *   <BriefOffer onTurnedOn={() => …} onDismiss={() => …} />
 *
 * `onTurnedOn` is called once after the launcher made the routines; `onDismiss` is "Not now" (the
 * caller hides the card and remembers it). Off again is one tap in Settings › Notifications.
 */
import { PROACTIVE_COPY } from "@open-bots/bot-kit/proactive";
import { Button } from "@open-bots/bot-ui/components/button";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useState } from "react";

import { useIsPhoneCredential } from "../../connection/control";
import { saveProactive, useProactive } from "../../lib/proactive";
import { PILL, SECONDARY } from "../settings/rows";

export interface BriefOfferProps {
  /** Called once when the brief and check-ins are on. */
  readonly onTurnedOn?: () => void;
  /** "Not now": the caller hides the card (and remembers it). */
  readonly onDismiss?: () => void;
}

export function BriefOffer(props: BriefOfferProps) {
  const phone = useIsPhoneCredential();
  const proactive = useProactive();
  const [step, setStep] = useState<"offer" | "saving" | "on" | "error">("offer");
  const [error, setError] = useState<string | null>(null);
  if (phone) return null;
  const view = proactive.status === "ready" ? proactive.view : null;
  // The loop's day window (the notifications' quiet hours, kept whether or not they hold pushes).
  const dayWindow = view?.window ?? { start: "22:00", end: "07:00", quietHoursOn: false };
  const card = "grid gap-3 rounded-2xl border border-border-soft bg-surface p-4 text-[14px] dark:border-transparent";
  if (step === "on" || (step === "offer" && view?.settings.brief === true)) {
    return (
      <div className={card} data-step="on" data-testid="brief-offer">
        <p className="text-foreground">{PROACTIVE_COPY.offerOn(dayWindow)}</p>
      </div>
    );
  }
  const turnOn = async () => {
    setStep("saving");
    const result = await saveProactive({ brief: true, checkIns: true });
    if (!result.ok) {
      setError(result.error);
      setStep("error");
      return;
    }
    setStep("on");
    props.onTurnedOn?.();
  };
  return (
    <div className={card} data-step={step} data-testid="brief-offer">
      <p className="text-foreground">{PROACTIVE_COPY.offer}</p>
      <p className="text-muted-foreground">{view?.primary === null ? PROACTIVE_COPY.noPrimary : PROACTIVE_COPY.offerDetail(dayWindow)}</p>
      {error ? (
        <p className="text-[13px] text-destructive-foreground" role="alert">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {/* An offer, not a decision: its yes is the quiet pill too, so a card waiting on the owner stays the one filled button (taste-3). */}
        <Button className={SECONDARY} data-testid="brief-offer-yes" disabled={step === "saving" || view === null || view.primary === null} onClick={() => void turnOn()} variant="ghost">
          {step === "saving" ? <Spinner className="size-4" /> : null}
          {PROACTIVE_COPY.offerYes}
        </Button>
        <Button className={cn(PILL, "text-muted-foreground")} data-testid="brief-offer-not-now" disabled={step === "saving"} onClick={props.onDismiss} variant="ghost">
          {PROACTIVE_COPY.offerNo}
        </Button>
      </div>
    </div>
  );
}
