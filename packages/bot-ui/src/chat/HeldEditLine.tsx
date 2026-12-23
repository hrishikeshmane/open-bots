/**
 * On an edit's card, once it was allowed and didn't go through at once (t3-adapter heldEdits.ts):
 * that it waits for a command to end, which one, and Stop; or why nothing was allowed. Props only.
 */
import { shownApprovalTarget } from "@open-bots/bot-kit/chat";
import type { HeldEdit } from "@open-bots/t3-adapter/types";
import { useState } from "react";

import { cn } from "../lib/utils";

export interface HeldOnCard {
  readonly note: HeldEdit;
  /** The note in words (the adapter's `heldEditText`). */
  readonly text: string;
  /** Takes the Allow back (only the person's own, and only while it waits). */
  readonly takeBack?: (() => void) | undefined;
  /** Stops the chat the command runs in, when that is known: null once done, else why not. */
  readonly stop?: (() => Promise<string | null>) | undefined;
}

export function HeldEditLine(props: { readonly held: HeldOnCard; readonly className?: string }) {
  const { note, stop } = props.held;
  const [stopping, setStopping] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  if (note.kind !== "waiting")
    return (
      <p className={cn(props.className, "text-warning-foreground")} data-held={note.kind} data-testid="held-edit" role="alert">
        {props.held.text}
      </p>
    );
  const press = async () => {
    if (stop === undefined) return;
    setStopping(true);
    setFailed(null);
    setFailed(await stop());
    setStopping(false);
  };
  return (
    <div className={cn("grid gap-1", props.className)} data-held="waiting" data-testid="held-edit" role="status">
      <p>{props.held.text}</p>
      {note.command !== null ? (
        <code className="block max-h-20 overflow-auto font-mono text-xs whitespace-pre-wrap text-foreground wrap-anywhere [scrollbar-width:thin]" data-testid="held-edit-command" dir="auto" tabIndex={0}>
          {shownApprovalTarget(note.command).text}
        </code>
      ) : null}
      {stop !== undefined ? (
        <button className="justify-self-start font-medium text-foreground underline underline-offset-2 disabled:opacity-40 touch:min-h-11" data-testid="held-edit-stop" disabled={stopping} onClick={() => void press()} type="button">
          {stopping ? "Stopping…" : "Stop the Bot's work"}
        </button>
      ) : null}
      {failed !== null ? <p role="alert">{failed}</p> : null}
    </div>
  );
}
