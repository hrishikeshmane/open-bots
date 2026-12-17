import { chatIdOfSegment, type BotChat } from "@open-bots/bot-kit/bots";
import { Button } from "@open-bots/bot-ui/components/button";
import { EmptyState } from "@open-bots/bot-ui/components/empty-state";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import type { EnvironmentId, ThreadId } from "@open-bots/t3-adapter";
import { Link, Navigate } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useInBackground } from "../../app/shell/BackgroundChat";
import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { useShell } from "../../app/shell/ShellContext";
import { readBotChatArchive, refreshBotChatArchive, useBotChats, useBotRecord } from "../../lib/bots";
import { knownName } from "../../lib/bots/knownNames";
import { useRooms } from "../../lib/rooms";
import { useActiveServer } from "../connection/health";
import { CodeText, CONNECT_THIS_BROWSER, launcherCli } from "../connection/ui";
import { UNREADABLE_LINE } from "../details/useDetailsBot";
import { RetryBotRead } from "../details/useSelectedBot";
import { ChatView } from "./ChatView";
import { SIDE_CHAT_GRACE_MS, SIDE_CHAT_RETRY_MS, sideChatLookup, type SideChatLookup } from "./sideChatHold";
import { useBotBySlug, useThreadIdentity } from "./useBot";

/**
 * A chat that can't load yet. Offline, or with the computer not answering, it says when it will
 * open instead of spinning (QA pass 2, shot 85); the reach banner above says why.
 */
function ChatLoading() {
  const { health } = useActiveServer();
  const away = health.state === "offline" ? "This chat opens when you're back online." : health.state === "server-down" ? "This chat opens once your computer answers." : null;
  if (away !== null) {
    // In the middle of the pane: the reach banner floats over the top of it.
    return (
      <div className="grid min-h-[60vh] place-items-center">
        <p className="text-center text-sm text-muted-foreground max-md:text-15" data-state={health.state} data-testid="chat-away">
          {away}
        </p>
      </div>
    );
  }
  return (
    <p className="inline-flex items-center gap-2 text-sm text-muted-foreground" data-testid="chat-loading">
      <Spinner className="size-4" /> Loading
    </p>
  );
}

/**
 * No Bot by that name: the not-found page's centred line and Go home (app/shell/NotFound), with no
 * header: there is no Bot whose panel a toggle could open.
 */
function BotMissing(props: { readonly slug: string }) {
  return (
    <EmptyState
      action={
        <Button className="rounded-full px-4" render={<Link to="/" />} size="sm">
          Go home
        </Button>
      }
      data-testid="chat-missing"
      line={`There's no Bot called “${props.slug}”.`}
    />
  );
}

/**
 * A Bot that is there but whose bot.json keeps failing to read (not "no such Bot": qa-fresh
 * L-01). One sentence and Retry; it is also read again by itself, and the chat opens when it reads.
 */
function BotUnreadable() {
  return <EmptyState action={<RetryBotRead className="rounded-full px-4" />} data-testid="chat-unreadable" line={UNREADABLE_LINE} />;
}

/**
 * A Bot whose bot.json changed outside OpenBots and no longer reads: one sentence and Repair (Bot
 * settings' repair, which also offers Delete), what is wrong only under Details. Centred, with no
 * header on a computer (the sidebar is the way out); a phone keeps its page header's Back.
 */
function BotInvalid(props: { readonly slug: string; readonly problem: string }) {
  const phone = useShell().mode === "phone";
  return (
    <>
      {phone ? <PageHeader noDetailsToggle title={props.slug} /> : null}
      <EmptyState
        action={
          <>
            <Button className="rounded-full px-4" data-testid="chat-invalid-repair" render={<Link params={{ slug: props.slug }} to="/bots/$slug/edit" />} size="sm">
              Repair
            </Button>
            {/* What is wrong hangs below, out of the centring: opening it moves nothing above. */}
            <details className="group relative grid w-full justify-items-center" data-testid="chat-invalid-details">
              <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-md px-1 text-13 text-muted-foreground outline-none select-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring touch:min-h-11 max-md:text-14 [&::-webkit-details-marker]:hidden">
                Details
                <ChevronRightIcon aria-hidden="true" className="size-3.5 transition-transform duration-(--duration-reveal) ease-(--ease-out) group-open:rotate-90 motion-reduce:transition-none" />
              </summary>
              <p className="absolute top-full left-1/2 mt-2 w-[min(24rem,calc(100vw-3rem))] -translate-x-1/2 font-mono text-12 break-words text-muted-foreground max-md:text-13" data-testid="chat-invalid-problem">
                {props.problem.replace(/^bot\.json is invalid: /, "")}
              </p>
            </details>
          </>
        }
        data-testid="chat-invalid"
        line="This Bot's settings file has a mistake. Repair fixes it and keeps its chats and memory."
      />
    </>
  );
}

/** `/bots/:slug`: the Bot's home thread. */
export function BotChatPage(props: { readonly slug: string }) {
  const { slug } = props;
  const resolution = useBotBySlug(slug);
  if (resolution.status === "ready" && resolution.bot.homeThread) {
    return (
      <ChatView
        bot={resolution.bot.identity}
        botSlug={slug}
        environmentId={resolution.bot.environmentId}
        isBot
        key={resolution.bot.homeThread.id}
        threadId={resolution.bot.homeThread.id}
      />
    );
  }
  if (resolution.status === "invalid") return <BotInvalid problem={resolution.problem} slug={slug} />;
  if (resolution.status === "missing") return <BotMissing slug={slug} />;
  if (resolution.status === "unreadable") return <BotUnreadable />;
  const message =
    resolution.status === "no-server"
      ? `${CONNECT_THIS_BROWSER} to talk to your Bots.`
      : resolution.status === "loading"
        ? null
        : resolution.status === "unpaired"
          ? `Connect this browser again to open this Bot: open a new link from \`${launcherCli().pairCommand}\`. Until then this browser can't tell which folders are Bots.`
          : "This Bot has no home chat yet.";
  return (
    <>
      <PageHeader title={resolution.status === "ready" ? resolution.bot.identity.name : (knownName(slug) ?? "Bot")} />
      <PageBody narrow>
        {message === null ? (
          <ChatLoading />
        ) : (
          // The one empty state (bot-ui EmptyState): a centred sentence and one pill.
          <EmptyState
            action={
              <Button className="rounded-full" render={<Link to={resolution.status === "no-server" ? "/connect" : "/"} />} size="sm">
                {resolution.status === "no-server" ? "Connect" : "Go home"}
              </Button>
            }
            className="min-h-[60vh]"
            data-testid="chat-missing"
            line={<CodeText text={message} />}
          />
        )}
      </PageBody>
    </>
  );
}

/**
 * `/bots/:slug/chats/:threadId`: one of the Bot's side chats (docs/hld/side-chats.md), only a
 * thread of the Bot's own project (archived ones included); its home chat's id opens the home chat.
 */
export function BotSideChatPage(props: { readonly slug: string; readonly threadId: string }) {
  const { slug, threadId: segment } = props;
  // Under the Settings modal a redirect would navigate away from it (T3: `background ? null : redirect`).
  const background = useInBackground();
  // The URL spells the server's ids cleanly (bot-kit chatPathSegment); an old link's raw id reads too.
  const threadId = chatIdOfSegment(segment);
  const resolution = useBotBySlug(slug);
  const { record } = useBotRecord(slug);
  const chats = useBotChats(resolution.status === "ready" ? slug : null, { archived: true });
  // A room seat's chat (a push for one of its cards opens it here): its room.
  const seatRoom = useRooms().rooms.find((room) => room.members.some((member) => member.threadId === threadId)) ?? null;
  const found = chats.chats.find((entry) => entry.threadId === threadId) ?? chats.archived.find((entry) => entry.threadId === threadId) ?? null;
  // Ready, but not one of its chats (deleted, another Bot's), or no launcher token to tell.
  const settled = resolution.status === "ready" ? (record === null || chats.loaded) : resolution.status !== "loading";
  const lookup = useSideChatHold({ threadId, found, settled, holds: resolution.status === "ready" && record !== null, environmentId: chats.environmentId });
  if (seatRoom !== null) return background ? null : <Navigate params={{ slug: seatRoom.slug }} replace to="/rooms/$slug" />;
  if (resolution.status === "ready" && resolution.bot.homeThread?.id === threadId) return background ? null : <Navigate params={{ slug }} replace to="/bots/$slug" />;
  const chat = lookup.kind === "chat" ? lookup.chat : null;
  if (resolution.status === "ready" && chat !== null) {
    return (
      <ChatView
        bot={resolution.bot.identity}
        botSlug={slug}
        environmentId={resolution.bot.environmentId}
        isBot
        key={chat.threadId}
        sideChat={{ title: chat.title, archived: chat.archived, routine: chat.routineId !== null, handoff: chat.handoffId !== null || (chat.channel ?? null) !== null }}
        threadId={chat.threadId as ThreadId}
      />
    );
  }
  if (!settled || lookup.kind === "waiting") {
    return (
      <>
        <PageHeader title={knownName(slug) ?? "Bot"} />
        <PageBody narrow>
          <ChatLoading />
        </PageBody>
      </>
    );
  }
  if (resolution.status === "invalid") return <BotInvalid problem={resolution.problem} slug={slug} />;
  if (resolution.status === "missing") return <BotMissing slug={slug} />;
  if (resolution.status === "unreadable") return <BotUnreadable />;
  const name = resolution.status === "ready" ? resolution.bot.identity.name : slug;
  const message =
    resolution.status === "ready"
      ? record === null
        ? `Connect this browser again to open ${name}'s other chats: open a new link from \`${launcherCli().pairCommand}\`.`
        : `This chat isn't one of ${name}'s. It may have been deleted.`
      : `There is no Bot called “${slug}” here, or this browser can't open it yet.`;
  return (
    <>
      <PageHeader title={name} />
      <PageBody narrow>
        <div className="grid justify-items-start gap-3" data-testid="chat-missing">
          <p className="text-sm text-muted-foreground">
            <CodeText text={message} />
          </p>
          <Button render={resolution.status === "ready" ? <Link params={{ slug }} to="/bots/$slug" /> : <Link to="/" />} size="sm" variant="outline">
            {resolution.status === "ready" ? "Open the home chat" : "Back home"}
          </Button>
        </div>
      </PageBody>
    </>
  );
}

/**
 * A side chat while the server catches up (sideChatHold.ts): the chat this page showed, or a quiet
 * wait, while the archive is read again; "missing" once the grace is over, or, for a chat this page
 * never showed, once that read has answered without it. `holds` false (no Bot, no launcher token)
 * answers at once, as before.
 *
 * The fresh read is asked as soon as the page can't find the chat, not once the lists have loaded:
 * on a page opened at the address, it runs beside the first reads instead of after them (QA Q-11,
 * one round trip to the server fewer before the page says so).
 */
function useSideChatHold(input: { readonly threadId: string; readonly found: BotChat | null; readonly settled: boolean; readonly holds: boolean; readonly environmentId: EnvironmentId | null }): SideChatLookup<BotChat> {
  const { threadId, found, settled, holds, environmentId } = input;
  const seen = useRef<{ readonly threadId: string; readonly chat: BotChat } | null>(null);
  if (found !== null) seen.current = { threadId, chat: found };
  const lastSeen = seen.current?.threadId === threadId ? seen.current.chat : null;
  const missing = holds && settled && found === null;
  const notFound = holds && found === null;
  const [missingSince, setMissingSince] = useState<{ readonly threadId: string; readonly at: number } | null>(null);
  // The chat whose fresh read of the archive, asked since the page last found it, has answered.
  const [readFor, setReadFor] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  // Read the archive again as soon as the chat isn't in the lists (loaded or not), and say when that
  // read has answered: a chat this page never showed is missing once it has and the lists are loaded.
  useEffect(() => {
    if (!notFound || environmentId === null) return;
    const stopRead = readBotChatArchive(environmentId, () => setReadFor(threadId));
    return () => {
      stopRead();
      setReadFor(null);
    };
  }, [notFound, threadId, environmentId]);
  useEffect(() => {
    if (!missing) {
      setMissingSince(null);
      return;
    }
    const at = Date.now();
    setMissingSince({ threadId, at });
    setNowMs(at);
    // Then again until the chat shows or the grace is over.
    const retry = setInterval(() => {
      setNowMs(Date.now());
      if (environmentId !== null) refreshBotChatArchive(environmentId);
    }, SIDE_CHAT_RETRY_MS);
    const done = setTimeout(() => {
      clearInterval(retry);
      setNowMs(Date.now());
    }, SIDE_CHAT_GRACE_MS);
    return () => {
      clearInterval(retry);
      clearTimeout(done);
    };
  }, [missing, threadId, environmentId]);
  if (!holds) return found !== null ? { kind: "chat", chat: found, held: false } : settled ? { kind: "missing" } : { kind: "waiting" };
  // The first render of a miss, before the effect records it, counts as just now.
  const since = missingSince?.threadId === threadId ? missingSince.at : missing ? nowMs : null;
  const readSinceMiss = missing && readFor === threadId;
  return sideChatLookup({ found, lastSeen, settled, missingSinceMs: since, readSinceMiss, nowMs });
}

/**
 * `/threads/:environmentId/:threadId`: any T3 thread in the same chat view. A chat of a Bot the
 * directory knows opens on the Bot's own page instead (its home chat, or the side chat), where its
 * handoff ledger is read; a Bot's chat whose Bot isn't known here fails closed (useChat: every run
 * unattributed, so no card offers "Allow this session"). Security r1 HIGH-1.
 */
export function ThreadChatPage(props: { readonly environmentId: string; readonly threadId: string }) {
  const environmentId = props.environmentId as EnvironmentId;
  const threadId = props.threadId as ThreadId;
  const identity = useThreadIdentity(environmentId, threadId);
  const background = useInBackground();
  // A room seat's chat is its room's (rooms phase 1): its cards are answered there, Allow once and Deny only.
  const seatRoom = useRooms().rooms.find((room) => room.members.some((member) => member.threadId === threadId)) ?? null;
  if (seatRoom !== null) return background ? null : <Navigate params={{ slug: seatRoom.slug }} replace to="/rooms/$slug" />;
  if (identity.isBot && identity.slug !== null) return background ? null : <Navigate params={{ slug: identity.slug, threadId }} replace to="/bots/$slug/chats/$threadId" />;
  if (identity.found === false) {
    return (
      <>
        <PageHeader title="Chat" />
        <PageBody narrow>
          <div className="grid justify-items-start gap-3" data-testid="chat-missing">
            <p className="text-sm text-muted-foreground">This chat wasn't found. It may have been deleted, or it's on another server.</p>
            <Button render={<Link to="/" />} size="sm" variant="outline">
              Back home
            </Button>
          </div>
        </PageBody>
      </>
    );
  }
  return <ChatView bot={identity} environmentId={environmentId} isBot={identity.isBot} key={threadId} threadId={threadId} />;
}
