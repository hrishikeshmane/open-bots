import { chatPathSegment } from "@open-bots/bot-kit/bots";
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { Repeat2Icon } from "lucide-react";

import { appLocale } from "@open-bots/bot-kit/locale";
type ChatLinkFeedRow = Extract<BotFeedRow, { kind: "chat-link" }>;

const timeOf = (iso: string) => {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? null : at.toLocaleTimeString(appLocale(), { hour: "numeric", minute: "2-digit" });
};

/**
 * A routine run in a fresh chat, in the home chat where it would have been (docs/hld/side-chats.md):
 * "⟳ Morning brief ran in its own chat 7:30 AM · Open"; back-to-back runs as one: "Morning brief
 * ran 3 times, each in its own chat · Open latest". Without the Bot's slug (a raw thread) it only says so.
 */
export function ChatLinkRow(props: { readonly row: ChatLinkFeedRow; readonly slug: string | null }) {
  const { row } = props;
  const time = timeOf(row.at);
  const several = row.count > 1;
  const state = several
    ? `ran ${row.count} times, each in its own chat${row.status === "failed" ? "; the latest failed" : row.status === "waiting" ? "; the latest waits for you" : row.status === "running" ? "; the latest is running" : ""}`
    : row.status === "waiting"
      ? "waits for you in its own chat"
      : row.status === "running"
      ? "is running in its own chat"
      : row.status === "failed"
        ? "failed in its own chat"
        : "ran in its own chat";
  const className = cn(
    "flex flex-wrap items-center justify-center gap-[7px] self-center text-center text-[12.5px] text-muted-foreground max-md:text-[13px]",
    row.status === "failed" && "text-destructive-foreground",
  );
  const content = (
    <>
      <Repeat2Icon aria-hidden="true" className={cn("size-3.5", row.status === "failed" ? "" : "text-faint")} strokeWidth={1.75} />
      <span>
        <span className="font-medium text-foreground [overflow-wrap:anywhere]">{row.title}</span> {state}
      </span>
      {time ? <span className="text-faint">{time}</span> : null}
    </>
  );
  if (props.slug === null) {
    return (
      <div className={className} data-status={row.status} data-testid="chat-link">
        {content}
      </div>
    );
  }
  return (
    <Link
      className={cn(className, "group/chip press rounded-md hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none max-md:min-h-11")}
      data-count={row.count}
      data-status={row.status}
      data-testid="chat-link"
      params={{ slug: props.slug, threadId: chatPathSegment(row.threadId) }}
      to="/bots/$slug/chats/$threadId"
    >
      {content}
      <span className="text-faint underline decoration-border underline-offset-2 group-hover/chip:text-muted-foreground">{several ? "Open latest" : "Open"}</span>
    </Link>
  );
}
