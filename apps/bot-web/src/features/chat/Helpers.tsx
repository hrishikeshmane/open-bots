/**
 * A Bot's helpers in its chat (docs/design/t3-tools-for-bots.md B2 "Helper UI"): the `delegate_task` children it started in
 * its own folder. A chip above the composer says how they are doing and opens a sheet with each
 * one's status and Stop; Stop all is the parent's own Stop, which ends every helper too (adapter
 * `stopPlan`). A helper's cards dock in this chat (`HelperDock`), answered in the helper's own chat.
 */
import { HELPER_STATE_WORDS, helperDockNote, helperLive, helperRows, helpersChip, splitDecisions, type HelperRow, type HelperState } from "@open-bots/bot-kit/chat";
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import type { BotIdentity } from "@open-bots/bot-ui/chat/FeedRows";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { EnvironmentId, ThreadChatView, ThreadId } from "@open-bots/t3-adapter";
import { UsersIcon } from "lucide-react";
import { useMemo, useState } from "react";

import { t3 } from "../../connection/client";
import { useShellState } from "../../connection/hooks";
import { runCommand } from "../../lib/commands";
import { DecisionDock } from "./DecisionDock";
import type { DraftDestinationContext, FeedActions } from "./Feed";
import { useChat } from "./useChat";

/** The open chat's helpers (their own chats' shell rows say which wait on you) and the chip's words, or null for none. */
export function useHelpers(environmentId: EnvironmentId, chat: ThreadChatView | null, latestRunId: string | null): { readonly rows: ReadonlyArray<HelperRow>; readonly chip: string | null } {
  const threads = useShellState(environmentId)?.threads;
  const items = chat?.items;
  return useMemo(() => {
    const byId = new Map((threads ?? []).map((thread) => [thread.id as string, thread]));
    const rows = helperRows(items ?? [], (threadId) => byId.get(threadId));
    return { rows, chip: helpersChip(rows, latestRunId) };
  }, [threads, items, latestRunId]);
}

const STATE_TONE: Readonly<Record<HelperState, string>> = { working: "text-muted-foreground", "needs-you": "text-warning-foreground", done: "text-muted-foreground", stopped: "text-faint", failed: "text-destructive" };

export function HelpersChip(props: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId; readonly botName: string; readonly rows: ReadonlyArray<HelperRow>; readonly text: string }) {
  const [open, setOpen] = useState(false);
  const [stopping, setStopping] = useState<ReadonlySet<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const anyLive = props.rows.some((row) => helperLive(row.state));
  const stop = async (threadId: string) => {
    setError(null);
    setStopping((current) => new Set(current).add(threadId));
    const result = await runCommand(t3.thread.interrupt, { environmentId: props.environmentId, threadId: threadId as ThreadId });
    setStopping((current) => {
      const next = new Set(current);
      next.delete(threadId);
      return next;
    });
    if (!result.ok) setError(result.error);
  };
  return (
    <>
      <button
        className="flex items-center gap-2 self-start rounded-full bg-control px-2.5 py-1 text-[12.5px] text-muted-foreground hover:bg-row-hover hover:text-foreground max-md:min-h-11 max-md:text-sm in-data-[chat-ready]:enter-rise"
        data-testid="helpers-chip"
        onClick={() => setOpen(true)}
        type="button"
      >
        <UsersIcon aria-hidden="true" className="size-3.5" />
        {props.text}
      </button>
      <Dialog onOpenChange={setOpen} open={open}>
        <DialogPopup className="max-w-md" data-testid="helpers-sheet">
          <DialogHeader>
            <DialogTitle>Helpers</DialogTitle>
            <DialogDescription>
              Work {props.botName} handed off. Each helper works in {props.botName}'s folder. When one needs you, its card shows in this chat.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <ul className="flex flex-col gap-1">
              {props.rows.map((row) => (
                <li className="flex min-w-0 items-center gap-3 py-1" data-state={row.state} data-testid="helper-row" key={row.threadId}>
                  <span className="min-w-0 flex-1 truncate text-sm text-foreground" title={row.name}>
                    {row.name}
                  </span>
                  <span className={cn("shrink-0 text-xs", STATE_TONE[row.state])}>{HELPER_STATE_WORDS[row.state]}</span>
                  {helperLive(row.state) ? (
                    <Button className="max-md:h-11" data-testid="helper-stop" disabled={stopping.has(row.threadId)} onClick={() => void stop(row.threadId)} size="xs" variant="outline">
                      Stop
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
            {error !== null ? (
              <p className="text-xs text-destructive" role="alert">
                {error}
              </p>
            ) : null}
          </DialogPanel>
          {anyLive ? (
            <DialogFooter>
              <Button className="max-md:h-11" data-testid="helpers-stop-all" disabled={stopping.has(props.threadId)} onClick={() => void stop(props.threadId)} variant="destructive-outline">
                Stop all
              </Button>
            </DialogFooter>
          ) : null}
        </DialogPopup>
      </Dialog>
    </>
  );
}

const NO_HANDOFF = () => false;

/**
 * One helper's waiting cards in the parent chat's dock (bot-kit `helperInDock`): its own chat's
 * controller, so every answer (and its claims, rules and gates) goes to the helper's thread, under
 * "Helper: <name>".
 */
export function HelperDock(props: {
  readonly environmentId: EnvironmentId;
  readonly helper: HelperRow;
  readonly options: Parameters<typeof useChat>[2];
  readonly bot: BotIdentity;
  readonly actions: FeedActions;
  readonly drafts: DraftDestinationContext | null;
  readonly phone: boolean;
}) {
  const controller = useChat(props.environmentId, props.helper.threadId as ThreadId, props.options);
  const rows = controller.rows;
  const dock = useMemo(() => splitDecisions(rows, NO_HANDOFF).dock, [rows]);
  return (
    <DecisionDock
      actions={props.actions}
      bot={props.bot}
      controller={controller}
      drafts={props.drafts}
      environmentId={props.environmentId}
      note={helperDockNote(props.helper)}
      noteTestId="helper-dock-note"
      phone={props.phone}
      rows={dock}
      threadId={props.helper.threadId}
    />
  );
}
