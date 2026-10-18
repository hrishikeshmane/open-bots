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
import { BlockHeading, browserZone, useMinuteNow } from "./ui";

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
    <div data-testid="details-memory">
      <BlockHeading title="Memory">
        <Link
          className="text-xs hover:text-foreground max-md:inline-flex max-md:min-h-11 max-md:items-center max-md:text-[13px]"
          data-testid="memory-view-all"
          onClick={() => {
            if (shell.mode !== "desktop") shell.setDetailsOpen(false);
          }}
          params={{ slug: bot.slug }}
          to="/bots/$slug/memory"
        >
          View all
        </Link>
      </BlockHeading>
      {memory.status === "loading" && memory.files.length === 0 ? (
        <p className="text-[13px] text-faint">Reading memory…</p>
      ) : memory.status === "error" && memory.files.length === 0 ? (
        <p className="text-xs text-error-foreground">Couldn't read memory: {memory.error}</p>
      ) : featured.length === 0 ? (
        <p className="text-[13px] text-muted-foreground max-md:text-[15px]" data-testid="memory-empty">
          Nothing remembered yet. {bot.name} keeps durable facts in <span className="font-mono text-[11.5px]">MEMORY.md</span>.
        </p>
      ) : (
        <ul className="grid gap-3" data-testid="memory-featured">
          {featured.map((entry) => (
            <li data-learned={entry.learnedToday || undefined} data-testid="memory-entry" key={`${entry.path}:${entry.line}`}>
              <div className="line-clamp-3 text-[13px] leading-[1.45] text-foreground max-md:text-[15px]">{entry.text}</div>
              <small className="mt-[3px] flex items-center gap-1.5 text-[11.5px] text-faint max-md:text-[12.5px]">
                {entry.learnedToday ? <span aria-hidden="true" className="size-[5px] shrink-0 rounded-full bg-warning" /> : null}
                <span className="truncate font-mono">{entry.path}</span>
                {entry.learnedToday ? <span className="shrink-0">· learned today</span> : null}
              </small>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function MemorySection(props: DetailsSectionProps) {
  const state = useSelectedBot(props.selection);
  if (state.status !== "ready") return null;
  return <Memory bot={state.bot} />;
}
