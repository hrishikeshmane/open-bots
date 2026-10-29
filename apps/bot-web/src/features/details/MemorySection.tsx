/**
 * Memory in the pane (mockup: three facts, each with its file, "learned today" with an amber
 * dot; "View all" opens the Memory page with every file, search and editing).
 */
import { useAtomValue } from "@effect/atom-react";
import { featuredEntries, memoryWritesFromItems } from "@open-bots/bot-kit/memory";
import { Link } from "@tanstack/react-router";
import { useMemo } from "react";

import type { DetailsSectionProps } from "../../app/registry/types";
import { useShell } from "../../app/shell/ShellContext";
import { t3 } from "../../connection/client";
import { useMemory, type MemoryTarget } from "./memoryStore";
import type { DetailsBot } from "./useDetailsBot";
import { useSelectedBot } from "./useSelectedBot";
import { browserZone, PaneNote, PaneSection, useMinuteNow } from "./ui";

/** The home chat's latest memory writes per path (dates "learned today" by the Bot's write). */
export function useMemoryWrites(bot: DetailsBot): ReadonlyMap<string, string> {
  const chat = useAtomValue(t3.thread.chatOutlineAtom(bot.environmentId, bot.homeThread?.id ?? null));
  return useMemo(() => memoryWritesFromItems((chat?.items ?? []) as never, bot.workspaceRoot), [chat?.items, bot.workspaceRoot]);
}

export function useMemoryTarget(bot: DetailsBot): MemoryTarget {
  return useMemo(() => ({ environmentId: bot.environmentId, slug: bot.slug, workspaceRoot: bot.workspaceRoot }), [bot.environmentId, bot.slug, bot.workspaceRoot]);
}

function Memory(props: { readonly bot: DetailsBot }) {
  const { bot } = props;
  const shell = useShell();
  const nowMs = useMinuteNow();
  const writes = useMemoryWrites(bot);
  const memory = useMemory(useMemoryTarget(bot), writes);
  const entries = useMemo(() => memory.files.flatMap((file) => file.entries), [memory.files]);
  const featured = featuredEntries(entries, memory.ledger, { nowMs, timeZone: browserZone() });
  return (
    <PaneSection
      data-testid="details-memory"
      headerAction={
        <Link
          className="text-xs text-muted-foreground hover:text-foreground max-md:-my-2 max-md:inline-flex max-md:min-h-11 max-md:items-center"
          data-testid="memory-view-all"
          onClick={() => {
            if (shell.mode !== "desktop") shell.setDetailsOpen(false);
          }}
          params={{ slug: bot.slug }}
          to="/bots/$slug/memory"
        >
          View all
        </Link>
      }
      title="Memory"
    >
      {memory.status === "loading" && memory.files.length === 0 ? (
        <PaneNote>Reading memory…</PaneNote>
      ) : memory.status === "error" && memory.files.length === 0 ? (
        <PaneNote className="text-error-foreground">Couldn't read memory: {memory.error}</PaneNote>
      ) : featured.length === 0 ? (
        <PaneNote data-testid="memory-empty">Nothing remembered yet.</PaneNote>
      ) : (
        <ul className="grid [&>*+*]:border-t [&>*+*]:border-border/50" data-testid="memory-featured">
          {featured.map((entry) => (
            <li className="space-y-1 px-3 py-3 sm:px-4" data-learned={entry.learnedToday || undefined} data-testid="memory-entry" key={`${entry.path}:${entry.line}`}>
              <div className="line-clamp-3 text-sm text-foreground">{entry.text}</div>
              <small className="flex items-center gap-1.5 text-xs text-muted-foreground">
                {entry.learnedToday ? <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-warning" /> : null}
                <span className="truncate font-mono">{entry.path}</span>
                {entry.learnedToday ? <span className="shrink-0">· learned today</span> : null}
              </small>
            </li>
          ))}
        </ul>
      )}
    </PaneSection>
  );
}

export function MemorySection(props: DetailsSectionProps) {
  const state = useSelectedBot(props.selection);
  if (state.status !== "ready") return null;
  return <Memory bot={state.bot} />;
}
