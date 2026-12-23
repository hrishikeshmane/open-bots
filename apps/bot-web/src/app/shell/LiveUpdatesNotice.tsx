import { cn } from "@open-bots/bot-ui/lib/utils";
import { HourglassIcon } from "lucide-react";
import { useLayoutEffect } from "react";

import { useCatchingUp, useStreamTrouble, type StreamTrouble } from "../../connection/launcherEvents";
import { useReachCause } from "../../lib/reach";

/** What a person reads while this tab isn't live, and what makes it live again. */
export const LIVE_WORDS: Readonly<Record<StreamTrouble, string>> = Object.freeze({
  tabs: "Some updates come late in this tab: too many OpenBots tabs are in view. Close or hide one, and this one catches up by itself.",
  stuck: "Some updates can't reach this tab. OpenBots tabs that were open before the last update may be in the way: close or reload them.",
});

/**
 * Why a tab in view isn't live (connection/launcherPlaces.ts), in one line above the page. The chat under it
 * has a connection of its own and stays live. `phone`: atop a narrow window's home, the roster.
 */
export function LiveUpdatesNotice(props: { readonly phone?: boolean }) {
  const trouble = useStreamTrouble();
  // One reason at a time: a page that reaches less than that says so itself (pwa/ReachBanner).
  const elsewhere = useReachCause() !== null;
  if (trouble === null || elsewhere) return null;
  return (
    <div
      className={cn("flex min-w-0 items-center text-muted-foreground", props.phone ? "min-h-11 gap-2.5 px-2 py-1.5 text-sm" : "gap-2 border-b border-border-soft px-4 py-2 text-xs")}
      data-testid="live-updates-notice"
      data-trouble={trouble}
      role="status"
    >
      <HourglassIcon aria-hidden="true" className={cn("shrink-0", props.phone ? "size-4" : "size-3.5")} />
      <span className="min-w-0 flex-1">{LIVE_WORDS[trouble]}</span>
    </div>
  );
}

/**
 * Marks the page while what the launcher told it may be old (styles/index.css, `data-launcher-fed`): set while the
 * tab is hidden, so its first frame when it is shown again already has it, and gone with the news it waited for.
 */
export function CatchingUpMark() {
  const catchingUp = useCatchingUp();
  useLayoutEffect(() => {
    if (catchingUp === null) return;
    document.documentElement.dataset.catchingUp = catchingUp;
    return () => void delete document.documentElement.dataset.catchingUp;
  }, [catchingUp]);
  return null;
}
