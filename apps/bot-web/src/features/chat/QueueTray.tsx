/**
 * Messages waiting for the running turn, above the composer. A long queue collapses to the
 * newest few behind "+N more queued", and the list never grows past 40% of the screen (it
 * scrolls instead), so the composer and the newest queued message always stay in reach. A routine's
 * fire queued behind the work (T3 queues scheduled prompts) reads as that routine, not as a
 * message you wrote, and offers no Send now (it would push the routine's prompt into the run). Behind
 * a card it says it waits for your answer, not "after the current reply": no reply is working then
 * (qa-fresh Q-04, a template Bot's opening questions). In a paused queue (after Stop, a failed reply
 * or a restart) nothing is working either: it runs once you resume.
 * Another agent's queued message reads as theirs ("Another agent · <its first line>", never a raw
 * `<handoff-…>` envelope: bot-kit foldSummary) and offers no Send now either: it would push
 * someone else's words into your run (research 29 arena E).
 */
import { foldSummary, messageSender, senderAuthor, withoutQuote } from "@open-bots/bot-kit/chat";
import { splitFileTrailers } from "@open-bots/bot-kit/files";
import { stripBudgetLine } from "@open-bots/bot-kit/limits";
import { routineTitle } from "@open-bots/bot-kit/routines";
import { Button } from "@open-bots/bot-ui/components/button";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { ThreadChatView } from "@open-bots/t3-adapter";
import { Repeat2Icon, XIcon } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent } from "react";

import { queueWindow } from "./queueWindow";

/** What held the queue: the last run that ran failed (T3 holds the queue after a provider failure), a restart, else a Stop. */
export function queueHeldAfter(runs: ReadonlyArray<{ readonly status: string; readonly requestedAt?: string | null }>, serverStartedAt: string | null = null): "stop" | "error" | "restart" {
  const last = runs.findLast((run) => run.status !== "queued")?.status;
  // A Stop ends a run `interrupted`; the server's recovery after a restart ends it `cancelled`.
  if (last === "failed") return "error";
  if (last === "cancelled") return "restart";
  if (last === "interrupted") return "stop";
  // No run was cut (a message sent as OpenBots stopped): held by the restart when it was sent before the server started.
  const started = serverStartedAt === null ? Number.NaN : Date.parse(serverStartedAt);
  return runs.some((run) => run.status === "queued" && typeof run.requestedAt === "string" && Date.parse(run.requestedAt) < started) ? "restart" : "stop";
}

export function QueueTray(props: {
  /** A card holds the turn (the decisions dock): no "Send now", which would close it with nobody's answer. */
  readonly steerBlocked?: boolean;
  readonly queue: ThreadChatView["queue"];
  readonly onResume: () => void;
  readonly onSteer: (runId: string) => void;
  readonly onCancel: (runId: string) => void;
  /** Routine titles by id, for a routine's queued fire. */
  readonly routineTitles?: ReadonlyMap<string, string>;
  /**
   * A handoff (or its answer) holds the chat while OpenBots starts it fresh: whose, so the queue
   * says what it waits for (docs/hld/handoffs-rooms.md "Phase 1 measurements").
   */
  readonly waitingFor?: { readonly name: string; readonly role: "handoff" | "answer" } | null;
  /** Why the queue is held: a Stop, or a reply that failed (T3 holds the queue after a provider failure too). */
  readonly heldAfter?: "stop" | "error" | "restart";
  /** The dock already says why your messages wait ("Sent. It reads this after you answer."): no "Queued" chip beside them, one explainer at a time. */
  readonly explained?: boolean;
  /** Where the focus goes when the row whose button had it leaves (the composer). */
  readonly onFocusLost?: () => void;
}) {
  const { messages, held, canPromoteToSteer } = props.queue;
  const [expanded, setExpanded] = useState(false);
  const view = queueWindow(messages.length, expanded);
  // The messages the tray mounted with arrive with it (one rise, the tray's): only later ones rise
  // in on their own (motion review 1, should-fix 4).
  const [arrivedWith] = useState<ReadonlySet<string>>(() => new Set(messages.map((message) => message.runId)));
  const listId = useId();
  const list = useRef<HTMLDivElement>(null);
  const newest = messages.at(-1)?.runId ?? null;

  // Send now or × pressed from the keyboard takes its row away, and its button with the focus:
  // the focus moves on (props.onFocusLost) instead of falling to the page, so Tab goes on from
  // there and not from the top.
  const pressed = useRef(false);
  const press = (event: MouseEvent, run: () => void) => {
    // A keyboard press is a click with no pointer count; a tap never pulls a phone's keyboard up.
    pressed.current = event.detail === 0;
    run();
  };
  const onFocusLost = useRef(props.onFocusLost);
  onFocusLost.current = props.onFocusLost;
  const rescue = () => {
    const active = document.activeElement;
    if (!pressed.current || (active !== null && active !== document.body && active.isConnected)) return;
    pressed.current = false;
    onFocusLost.current?.();
  };
  useLayoutEffect(rescue, [messages]);
  // The last row going takes the tray away too: look once it is gone.
  useEffect(() => () => queueMicrotask(rescue), []);

  // Short again: the next long queue starts collapsed.
  useEffect(() => {
    if (!view.collapsible) setExpanded(false);
  }, [view.collapsible]);

  // The newest stays in view: after Show more / Show fewer, and when another message is queued.
  useLayoutEffect(() => {
    const element = list.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [expanded, newest]);

  return (
    <div className="mx-auto flex w-full flex-col gap-1 rounded-2xl border border-border-soft bg-surface px-3 py-2 text-13 shadow-float in-data-[chat-ready]:enter-rise-lg" data-testid="queue-tray">
      {props.waitingFor ? (
        <div className="flex items-center gap-2 text-muted-foreground" data-testid="queue-handoff" role="status">
          <span className="size-1.5 shrink-0 rounded-full bg-faint" aria-hidden="true" />
          <span>
            {props.waitingFor.role === "answer" ? `Waiting for ${props.waitingFor.name}'s answer to come in.` : `Waiting for ${props.waitingFor.name}'s handoff to start.`} Yours goes right after.
          </span>
        </div>
      ) : null}
      {held ? (
        <div className="flex items-center gap-2 text-muted-foreground in-data-[chat-ready]:enter-rise">
          <span>
            {props.heldAfter === "error" ? "Paused after an error" : props.heldAfter === "restart" ? "Paused when OpenBots restarted" : "Paused after Stop"}
            {messages.length > 0 ? ` · ${messages.length} queued` : ""}
          </span>
          <Button className="ms-auto touch:h-11" onClick={props.onResume} size="xs" variant="outline">
            Resume queue
          </Button>
        </div>
      ) : null}
      {view.collapsible ? (
        <button
          aria-controls={listId}
          aria-expanded={expanded}
          className="self-start rounded-md text-12.5 text-muted-foreground hover:text-foreground touch:min-h-11 max-md:text-sm"
          data-testid="queue-more"
          onClick={() => setExpanded((value) => !value)}
          type="button"
        >
          {expanded ? "Show fewer" : `+${view.hidden} more queued`}
        </button>
      ) : null}
      {messages.length > 0 ? (
        // Its own scroll past 40% of the screen; a little inset so focus rings aren't clipped.
        <div
          aria-label="Queued messages"
          className="-mx-1 -my-0.5 flex max-h-[40dvh] flex-col gap-1 overflow-y-auto overscroll-contain px-1 py-0.5"
          data-testid="queue-list"
          id={listId}
          ref={list}
          role="list"
        >
          {messages.slice(view.hidden).map((message, index) => {
            const sender = message.scheduledTaskId ? null : messageSender(message);
            return (
              <div
                className={cn("flex min-w-0 items-center gap-2", view.hidden + index >= view.enterFrom && !arrivedWith.has(message.runId) && "in-data-[chat-ready]:enter-rise")}
                data-routine={message.scheduledTaskId ? "true" : undefined}
                data-sender={sender ?? undefined}
                key={message.runId}
                role="listitem"
              >
                {props.explained && !message.scheduledTaskId ? null : <span className="shrink-0 rounded-md bg-control px-1.5 py-px text-11.5 font-medium text-muted-foreground">Queued</span>}
                {message.scheduledTaskId ? (
                  <span className="flex min-w-0 flex-1 items-center gap-1.5 text-foreground" title={message.text}>
                    <Repeat2Icon aria-hidden="true" className="size-3.5 shrink-0 text-faint" />
                    <span className="truncate">
                      <span className="font-medium">{routineTitle(props.routineTitles?.get(message.scheduledTaskId) ?? "A routine")}</span>
                      <span className="text-muted-foreground">{props.steerBlocked ? " · waits for your answer, then runs" : held ? " · runs once you resume" : " · runs next, after the current reply"}</span>
                    </span>
                  </span>
                ) : sender !== null ? (
                  <span className="min-w-0 flex-1 truncate text-foreground" title={foldSummary(message.text)}>
                    <span className="font-medium">{senderAuthor(sender)}</span>
                    <span className="text-muted-foreground"> · {foldSummary(message.text)}</span>
                  </span>
                ) : (
                  <OwnQueued text={message.text} />
                )}
                {canPromoteToSteer && props.steerBlocked !== true && !message.scheduledTaskId && sender === null ? (
                  <Button className="touch:h-11" onClick={(event) => press(event, () => props.onSteer(message.runId))} size="xs" variant="ghost">
                    Send now
                  </Button>
                ) : null}
                <Button aria-label="Cancel queued message" className="touch:size-11" onClick={(event) => press(event, () => props.onCancel(message.runId))} size="icon-xs" variant="ghost-muted">
                  <XIcon />
                </Button>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Your own queued message: its words, then the files it carries by name, as the chat shows them on
 * a card, never the `[file] inbox/…` lines the Bot reads (it read "… [file] inbox/notes.txt · Text · 3.9 MB").
 */
function OwnQueued(props: { readonly text: string }) {
  const { text, files } = splitFileTrailers(withoutQuote(stripBudgetLine(props.text)));
  const named = files.length === 0 ? "" : files.length === 1 ? files[0]!.name : `${files.length} files`;
  const whole = [text, named].filter((part) => part !== "").join(" · ");
  return (
    <span className="min-w-0 flex-1 truncate text-foreground" title={whole}>
      {text}
      {named !== "" ? <span className="text-muted-foreground">{text !== "" ? " · " : ""}{named}</span> : null}
    </span>
  );
}
