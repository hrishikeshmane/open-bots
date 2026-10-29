import { chatIdOfSegment, type BotChat } from "@open-bots/bot-kit/bots";
import { Button } from "@open-bots/bot-ui/components/button";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import type { EnvironmentId, ThreadId } from "@open-bots/t3-adapter";
import { Link, Navigate } from "@tanstack/react-router";
import { FileWarningIcon, Trash2Icon, WrenchIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useInBackground } from "../../app/shell/BackgroundChat";
import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { refreshBotChatArchive, useBotChats, useBotRecord } from "../../lib/bots";
import { useRooms } from "../../lib/rooms";
import { useActiveServer } from "../connection/health";
import { CodeText, launcherCli, PHONE_TAP } from "../connection/ui";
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
        <p className="text-center text-sm text-muted-foreground max-md:text-[15px]" data-state={health.state} data-testid="chat-away">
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
  if (resolution.status === "invalid") {
    return (
      <>
        <PageHeader title={slug} />
        <PageBody narrow>
          <div className="grid justify-items-start gap-3 rounded-xl border border-border-soft bg-surface p-5 shadow-card max-md:p-4" data-testid="chat-invalid">
            <div className="flex items-center gap-2 text-[15px] font-semibold text-strong">
              <FileWarningIcon className="size-4.5 text-warning" /> This Bot's bot.json is invalid
            </div>
            <p className="font-mono text-[12px] break-words text-muted-foreground max-md:text-[13px]" data-testid="chat-invalid-problem">
              {resolution.problem.replace(/^bot\.json is invalid: /, "")}
            </p>
            <p className="text-[13px] text-muted-foreground max-md:text-[15px]">
              Something changed it outside OpenBots. Edit repairs what it can and shows you every field before saving; its chat, routines and memory stay as
              they are.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button className={PHONE_TAP} data-testid="chat-invalid-repair" render={<Link params={{ slug }} to="/bots/$slug/edit" />} size="sm">
                <WrenchIcon /> Repair in Edit
              </Button>
              <Button className={PHONE_TAP} data-testid="chat-invalid-delete" render={<Link params={{ slug }} to="/bots/$slug/delete" />} size="sm" variant="destructive-outline">
                <Trash2Icon /> Delete…
              </Button>
            </div>
          </div>
        </PageBody>
      </>
    );
  }
  const message =
    resolution.status === "no-server"
      ? "Connect a server to talk to your Bots."
      : resolution.status === "loading"
        ? null
        : resolution.status === "missing"
          ? `There is no Bot called “${slug}” on this server. A Bot is a project with a bot.json.`
          : resolution.status === "unpaired"
            ? `Pair with the launcher to open this Bot: open a fresh pairing link from \`${launcherCli().pairCommand}\`. Without the launcher's token this browser can't tell which folders are Bots.`
            : "This Bot has no home chat yet.";
  return (
    <>
      <PageHeader title={resolution.status === "ready" ? resolution.bot.identity.name : "Bot"} />
      <PageBody narrow>
        {message === null ? (
          <ChatLoading />
        ) : (
          <div className="grid justify-items-start gap-3" data-testid="chat-missing">
            <p className="text-sm text-muted-foreground">
              <CodeText text={message} />
            </p>
            <Button render={<Link to={resolution.status === "no-server" ? "/connect" : "/"} />} size="sm" variant="outline">
              {resolution.status === "no-server" ? "Connect a server" : "Back home"}
            </Button>
          </div>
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
        <PageHeader title={slug} />
        <PageBody narrow>
          <ChatLoading />
        </PageBody>
      </>
    );
  }
  const name = resolution.status === "ready" ? resolution.bot.identity.name : slug;
  const message =
    resolution.status === "ready"
      ? record === null
        ? `Pair with the launcher to open ${name}'s other chats: open a fresh pairing link from \`${launcherCli().pairCommand}\`.`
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
 * wait, while the archive is read again; "missing" only once the grace is over. `holds` false (no
 * Bot, no launcher token) answers at once, as before.
 */
function useSideChatHold(input: { readonly threadId: string; readonly found: BotChat | null; readonly settled: boolean; readonly holds: boolean; readonly environmentId: EnvironmentId | null }): SideChatLookup<BotChat> {
  const { threadId, found, settled, holds, environmentId } = input;
  const seen = useRef<{ readonly threadId: string; readonly chat: BotChat } | null>(null);
  if (found !== null) seen.current = { threadId, chat: found };
  const lastSeen = seen.current?.threadId === threadId ? seen.current.chat : null;
  const missing = holds && settled && found === null;
  const [missingSince, setMissingSince] = useState<{ readonly threadId: string; readonly at: number } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!missing) {
      setMissingSince(null);
      return;
    }
    const at = Date.now();
    setMissingSince({ threadId, at });
    setNowMs(at);
    // Read the archive again until the chat shows (the lists re-render) or the grace is over.
    if (environmentId !== null) refreshBotChatArchive(environmentId);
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
  return sideChatLookup({ found, lastSeen, settled, missingSinceMs: since, nowMs });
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
