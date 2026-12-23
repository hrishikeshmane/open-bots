import type { CheckStatus, ConnectionHealthState } from "@open-bots/bot-kit/readiness";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { CheckIcon, CircleCheckIcon, CircleHelpIcon, CircleDashedIcon, CircleMinusIcon, CopyIcon, OctagonAlertIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { SwapIcon } from "@open-bots/bot-ui/components/SwapIcon";


/**
 * The way in by hand: /connect, where a link (or code) from `openbots pair` is pasted. Said the same
 * wherever a signed-out page offers it; the sidebar's own way in reads as the page's title
 * ("Connect this browser"), one name for one thing.
 */
export const PASTE_A_LINK = "Paste a link instead";

/**
 * What a browser that isn't connected yet does to get in: the signed-out page's title and the
 * sidebar's second line. Every line a signed-out page says starts from it ("Connect this browser to
 * see plan usage."), never "a server": the person is looking at this browser, not choosing a server.
 */
export const CONNECT_THIS_BROWSER = "Connect this browser";

/** Why a pairing code alone isn't sent from a browser on the computer itself (connection/serverPort.ts). */
export const CODE_NEEDS_LINK = "A pairing code alone can't connect a browser on this computer. Use one of these instead:";

/** Small buttons (`size="xs"`) grow to a 44px tap target on phones. */
export const PHONE_TAP = "touch:h-11 touch:min-w-11 max-md:px-4 max-md:text-15";

/** bot-ui's Input puts `className` on its wrapper; this sizes the input element itself to 44px on phones. */
export const PHONE_INPUT = "touch:[&_[data-slot=input]]:h-11 touch:[&_[data-slot=input]]:leading-11";

/** Select triggers are 36px; 44px on phones. */
export const PHONE_SELECT = "touch:min-h-11";

/**
 * Switches and checkboxes keep their look; on phones an invisible ::after grows what a finger
 * hits to ≥44px (as the details pane's notification switch does).
 */
export const PHONE_HIT = "relative touch:after:absolute touch:after:-inset-3.5";

/**
 * A short pill (a 28px Stop) keeps its look; under a finger an invisible ::after, centred on it,
 * makes what a finger hits 44px tall (QA d-08). Gated on the pointer, so a mouse's row stays light.
 */
export const COARSE_TAP =
  "relative pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:top-1/2 pointer-coarse:after:h-full pointer-coarse:after:min-h-11 pointer-coarse:after:-translate-y-1/2";

/**
 * On a DialogPopup: its corner close button (36px) becomes 44px on phones, and as a bottom sheet
 * (under 640px) its footer clears the home indicator (the viewport is `viewport-fit=cover`).
 */
export const PHONE_DIALOG =
  "touch:[&>button[aria-label=Close]]:size-11 max-sm:[&>[data-slot=dialog-footer]]:pb-[calc(1rem+env(safe-area-inset-bottom,0px))]";

/**
 * Copy text whose commands are in backticks ("Start it with `openbots start`."), with each command
 * set as code instead of showing the backticks (QA pass 2, shot 39).
 */
export function CodeText(props: { readonly text: string; readonly nowrap?: boolean }) {
  return props.text.split(/(`[^`\n]+`)/).map((part, index) =>
    part.length > 2 && part.startsWith("`") && part.endsWith("`") ? (
      // `nowrap`: a command in a centred sentence breaks before it, never inside it.
      <code className={`rounded bg-control px-1 py-px font-mono text-[0.92em] text-foreground${props.nowrap ? " whitespace-nowrap" : ""}`} key={index}>
        {part.slice(1, -1)}
      </code>
    ) : (
      part
    ),
  );
}

/** A copyable shell command (fix-it hints). Copies without the leading "$ ". */
export function CommandLine(props: { readonly command: string; readonly className?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1400);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <div
      className={cn("group flex min-w-0 items-center gap-2 rounded-lg bg-control py-1 ps-2.5 pe-1 font-mono text-11.5 text-foreground max-md:text-13", props.className)}
      data-testid="command-line"
    >
      <span aria-hidden="true" className="select-none text-faint">
        $
      </span>
      {/* A phone wraps it (QA MVP: "npm run openbots -- tool…" at 390); a wide screen keeps one line. */}
      <code className="min-w-0 flex-1 truncate select-all max-md:overflow-visible max-md:py-2 max-md:whitespace-normal max-md:[overflow-wrap:break-word]" title={props.command}>
        {/* A line breaks between words, not at a short word's hyphen (`--` split across two lines); a long path still wraps. */}
        {props.command.split(" ").map((word, index) => (
          <span key={index}>
            {index > 0 ? " " : null}
            <span className={word.includes("-") && word.length <= 30 ? "whitespace-nowrap" : undefined}>{word}</span>
          </span>
        ))}
      </code>
      <button
        aria-label={copied ? "Copied" : `Copy ${props.command}`}
        className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-row-hover hover:text-foreground touch:size-11"
        onClick={() => {
          void navigator.clipboard?.writeText(props.command).then(() => setCopied(true));
        }}
        type="button"
      >
        <SwapIcon first={<CopyIcon className="size-3.5" />} second={<CheckIcon className="size-3.5 text-success" />} shown={copied ? "second" : "first"} />
      </button>
    </div>
  );
}

/** The checklist's status mark. */
export function StatusGlyph(props: { readonly status: CheckStatus; readonly className?: string }) {
  const className = cn("size-4 shrink-0", props.className);
  switch (props.status) {
    case "ok":
      return <CircleCheckIcon aria-label="Ready" className={cn(className, "text-success")} />;
    case "warning":
      return <TriangleAlertIcon aria-label="Warning" className={cn(className, "text-warning")} />;
    case "error":
      return <OctagonAlertIcon aria-label="Needs fixing" className={cn(className, "text-destructive")} />;
    case "todo":
      return <CircleDashedIcon aria-label="To do" className={cn(className, "text-muted-foreground")} />;
    case "pending":
      return <Spinner aria-label="Checking" className={cn(className, "text-faint")} />;
    case "unknown":
      return <CircleHelpIcon aria-label="Unverified" className={cn(className, "text-warning")} />;
    case "off":
      return <CircleMinusIcon aria-label="Off" className={cn(className, "text-faint")} />;
  }
}

const HEALTH_DOT: Record<ConnectionHealthState, string> = {
  none: "bg-faint",
  // T3's stepped pulse (a few frames per cycle, not every vsync); a still dot under reduced motion.
  connecting: "bg-warning motion-safe:animate-status-pulse",
  syncing: "bg-warning motion-safe:animate-status-pulse",
  connected: "bg-success",
  "server-down": "bg-destructive",
  unauthorized: "bg-destructive",
  blocked: "bg-destructive",
  offline: "bg-faint",
};

export function HealthDot(props: { readonly state: ConnectionHealthState; readonly className?: string }) {
  return <span aria-hidden="true" className={cn("inline-block size-2 shrink-0 rounded-full", HEALTH_DOT[props.state], props.className)} />;
}

/** The launcher CLI for hints (`openbots`, or the dev scripts in a dev build): connection/launcherCli. */
export { launcherCli } from "../../connection/launcherCli";
