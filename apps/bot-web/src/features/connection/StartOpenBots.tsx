/** Start, in the OpenBots app's window while OpenBots is stopped (desktopStart.ts); nothing elsewhere. */
import { Button } from "@open-bots/bot-ui/components/button";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useState } from "react";

import { startFromDesktop } from "./desktopStart";
import { PHONE_TAP } from "./ui";

export function StartOpenBots(props: { readonly className?: string }) {
  const [starting, setStarting] = useState(false);
  if (startFromDesktop === null) return null;
  return (
    <Button
      className={cn("rounded-full px-4", PHONE_TAP, props.className)}
      data-testid="start-openbots"
      disabled={starting}
      onClick={() => {
        setStarting(true);
        // The app starts OpenBots and signs this window in again (the page reloads once it's up).
        startFromDesktop?.();
      }}
      size="sm"
    >
      {starting ? <Spinner className="size-4" /> : null} {starting ? "Starting OpenBots…" : "Start OpenBots"}
    </Button>
  );
}
