import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { useRef } from "react";

import { StatusGlyph } from "../connection/ui";
import { setupRowWords } from "../onboarding/readinessText";
import { useReadiness } from "../onboarding/useReadiness";
import { useWakeAt } from "../../lib/wakeAt";

/**
 * How long a reason that may only be an old answer waits before the row says it. After a stop and a
 * start the chats connect a moment before the launcher is read again, so what the page still held
 * ("not answering") told a connected browser to connect again (0.1 to 0.3 s, measured).
 */
export const DOUBT_HOLD_MS = 2_000;

/**
 * Whether Bots can run here yet, atop the roster: the setup wizard's next step, to /welcome; with
 * Bots too. Nothing while all is well. On a phone atop its home (phones show the roster at "/";
 * QA v0.4 B9: a red sandbox showed nothing there); on a computer atop the sidebar's Bots, because
 * with any Bot "/" opens its chat and Home's own row reaches no one (H12, as H1's safety line).
 */
export function RosterReadiness(props: { readonly phone?: boolean }) {
  const { environment, health, report, probe } = useReadiness();
  const says = environment !== null && health.state === "connected" && !report.ready;
  // Nothing failed yet (only unread), or the launcher itself not answering: true only once it lasts.
  // A key it refused is an answer.
  const doubtful = says && (report.blocked.length === 0 || (report.blocked.some((check) => check.id === "control") && probe.state !== "unauthorized"));
  const since = useRef<number | null>(null);
  since.current = doubtful ? (since.current ?? performance.now()) : null;
  const sayAt = since.current === null ? null : since.current + DOUBT_HOLD_MS;
  useWakeAt(sayAt);
  if (!says || (sayAt !== null && performance.now() < sayAt)) return null;
  const words = setupRowWords(report);
  return (
    // A quiet row, not a card (design review 13). 44px under a finger: a phone on its side and a
    // touch tablet show the sidebar's row.
    <Link
      className={cn(
        "flex min-w-0 items-center text-muted-foreground",
        props.phone ? "min-h-11 gap-2.5 rounded-xl px-2 text-sm active:bg-row-hover" : "mx-1 mb-2 min-h-8 gap-2 rounded-lg px-2.5 py-1.5 text-12.5 hover:bg-row-hover hover:text-foreground touch:min-h-11",
      )}
      data-testid="roster-readiness"
      data-variant={props.phone ? "phone" : "sidebar"}
      to="/welcome"
    >
      <StatusGlyph status={report.blocked.some((item) => item.status === "error") ? "error" : "todo"} />
      <span className="min-w-0 flex-1 truncate">
        <span className="font-medium text-foreground">{words.lead}</span> · {words.next}
      </span>
      <ChevronRightIcon className={cn("shrink-0 text-faint", props.phone ? "size-4" : "size-3.5")} />
    </Link>
  );
}
