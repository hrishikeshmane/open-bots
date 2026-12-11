/**
 * The seam for the first-run flow (unit install-ux owns where it shows): one card that offers the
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
  const end = view?.window.end ?? "07:00";
  const card = "grid gap-3 rounded-2xl border border-border-soft bg-surface p-4 text-[14px] dark:border-transparent";
  if (step === "on" || (step === "offer" && view?.settings.brief === true)) {
    return (
      <div className={card} data-step="on" data-testid="brief-offer">
        <p className="text-foreground">{PROACTIVE_COPY.offerOn}</p>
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
      <p className="text-muted-foreground">{view?.primary === null ? PROACTIVE_COPY.noPrimary : PROACTIVE_COPY.offerDetail(end)}</p>
      {error ? (
        <p className="text-[13px] text-destructive-foreground" role="alert">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button className={PILL} data-testid="brief-offer-yes" disabled={step === "saving" || view === null || view.primary === null} onClick={() => void turnOn()}>
          {step === "saving" ? <Spinner className="size-4" /> : null}
          {PROACTIVE_COPY.offerYes}
        </Button>
        <Button className={SECONDARY} data-testid="brief-offer-not-now" disabled={step === "saving"} onClick={props.onDismiss} variant="ghost">
          {PROACTIVE_COPY.offerNo}
        </Button>
      </div>
    </div>
  );
}

const FIRST_RUN_KEY = "openbots:first-run-brief:v1";
const dismissedHere = () => {
  try {
    return window.localStorage.getItem(FIRST_RUN_KEY) === "dismissed";
  } catch {
    return false;
  }
};

/**
 * The offer as OpenBot's first run shows it (FirstRun.tsx, under the card of jobs): gone for good
 * in this browser after Not now; after Yes it says so and stays as that one line.
 */
export function FirstRunBriefOffer() {
  const phone = useIsPhoneCredential();
  const [dismissed, setDismissed] = useState(dismissedHere);
  if (dismissed || phone) return null;
  return (
    <div className="w-full max-w-[min(80%,35rem)] max-md:max-w-full" data-testid="first-run-brief">
      <BriefOffer
        onDismiss={() => {
          try {
            window.localStorage.setItem(FIRST_RUN_KEY, "dismissed");
          } catch {
            // It shows again next time.
          }
          setDismissed(true);
        }}
      />
    </div>
  );
}
