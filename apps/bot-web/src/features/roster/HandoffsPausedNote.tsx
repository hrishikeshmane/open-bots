/**
 * While handoffs are paused (a Stop, or Settings › Handoffs), a quiet line atop the roster says so
 * for as long as they are, for all Bots, with Turn back on on a computer (QA v0.2 H5: a Stop's pause
 * showed only in a 5.5 s toast). A phone reads it: turning them on is the computer's.
 */
import { HANDOFFS_PAUSED_FOR_ALL } from "@open-bots/bot-kit/handoffs";
import { Button } from "@open-bots/bot-ui/components/button";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { PauseIcon } from "lucide-react";
import { useState } from "react";

import { useIsPhoneCredential } from "../../connection/control";
import { saveHandoffSettings, useHandoffSettings } from "../../lib/handoffs";
import { toast } from "~/lib/toast";

export function HandoffsPausedNote(props: { readonly phone?: boolean }) {
  const settings = useHandoffSettings();
  const phoneCredential = useIsPhoneCredential();
  const [busy, setBusy] = useState(false);
  if (settings?.paused !== true) return null;
  const turnOn = () => {
    setBusy(true);
    void saveHandoffSettings({ paused: false }).then((result) => {
      setBusy(false);
      if (!result.ok) toast({ type: "error", title: `Couldn't turn handoffs back on: ${result.error}` });
    });
  };
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-control/60 text-muted-foreground",
        props.phone ? "mx-4 mt-3 px-3.5 py-2.5 text-[14px]" : "mx-1 mb-2 px-2.5 py-2 text-[12.5px]",
      )}
      data-paused-by={settings.pausedBy ?? undefined}
      data-testid="handoffs-paused-note"
      role="status"
    >
      <PauseIcon aria-hidden className="size-3.5 shrink-0" />
      {/* For all Bots, whichever was stopped (QA v0.2: one Bot's Stop pausing every handoff surprised). */}
      <span className="min-w-0 flex-1" data-testid="handoffs-paused-text">
        {HANDOFFS_PAUSED_FOR_ALL}
        {phoneCredential ? " from your computer" : ""}
      </span>
      {phoneCredential ? null : (
        // The sidebar is narrow: the button goes under the words there, beside them on the phone home.
        <span className={cn(!props.phone && "basis-full ps-5.5")}>
          <Button className={cn(props.phone && "h-11 px-3.5 text-[15px]")} data-testid="handoffs-paused-turn-on" disabled={busy} onClick={turnOn} size="xs" variant="outline">
            Turn back on
          </Button>
        </span>
      )}
    </div>
  );
}
