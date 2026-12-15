/**
 * `/bots/search?q=`: search on a page, the phone's way in (the roster's search field) and the
 * desktop's when there is more than ⌘K holds. Bots by name, group chats by name, then messages across every Bot's
 * chats (T3 returns each chat's best match; the chat's find shows the rest), then every message in the
 * group chats that holds the words (the launcher's room log, newest first). A quoted query
 * searches messages only, like the palette.
 */
import { BotAvatar } from "@open-bots/bot-ui/chat/BotAvatar";
import { Input } from "@open-bots/bot-ui/components/input";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { SearchIcon } from "lucide-react";
import { useState } from "react";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { useShell } from "../../app/shell/ShellContext";
import { useBotDirectory } from "../../lib/bots";
import { PHONE_INPUT } from "../connection/ui";
import { RoomFaces } from "../rooms/RoomFaces";
import { roomRowView } from "../rooms/roomRow";
import { roomLook } from "../rooms/RoomsSection";
import { openMessageResult, resultTime, resultTitle, ResultAvatar, Snippet, useResultTexts } from "./results";
import { openRoomHit, roomHitTime, useRoomHitLook } from "./roomResults";
import { roomHitKey } from "./useRoomSearch";
import { useSearchOverview } from "./useSearchOverview";

const BOT_LIMIT = 8;

export function SearchPage() {
  const shell = useShell();
  const phone = shell.mode === "phone";
  const navigate = useNavigate();
  const initial = (useSearch({ strict: false }) as { q?: string }).q ?? "";
  const [query, setQuery] = useState(initial);
  const search = useSearchOverview(query, { messageLimit: Number.MAX_SAFE_INTEGER, botLimit: BOT_LIMIT, roomMessageLimit: Number.MAX_SAFE_INTEGER });
  const textOf = useResultTexts(search.messages);
  const hitLook = useRoomHitLook();
  const router = useRouter();
  const anyMessages = search.messages.length > 0 || search.roomMessages.length > 0;
  const directory = useBotDirectory();
  const update = (next: string) => {
    setQuery(next);
    void navigate({ to: "/bots/search", search: next === "" ? {} : { q: next }, replace: true });
  };
  const now = Date.now();
  const look = roomLook(search.rooms, directory.records, now);
  const row = cn("flex w-full min-w-0 items-start gap-3 rounded-lg px-2.5 py-2 text-start transition-colors hover:bg-row-hover", phone && "min-h-11 py-2.5");

  return (
    <>
      <PageHeader noDetailsToggle title="Search" />
      <PageBody narrow>
        <div className={cn("relative", PHONE_INPUT)}>
          <SearchIcon aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 z-10 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search Bots and messages"
            autoFocus
            className={cn("[&_[data-slot=input]]:ps-8", phone && "[&_[data-slot=input]]:text-base")}
            data-testid="search-page-input"
            enterKeyHint="search"
            onChange={(event) => update(event.target.value)}
            placeholder="Search Bots and messages"
            type="search"
            value={query}
          />
        </div>

        {search.text === "" ? (
          <p className="mt-6 px-1 text-sm text-muted-foreground" data-testid="search-page-hint">
            Find a Bot or a group chat by name, or a message in any chat. Put the words in quotes to search messages only.
          </p>
        ) : null}

        {search.bots.length > 0 ? (
          <section aria-label="Bots" className="mt-5" data-testid="search-page-bots">
            <h2 className="px-2.5 pb-1 text-xs font-medium text-faint">Bots</h2>
            {search.bots.map((bot) => (
              <Link className={row} key={bot.slug} params={{ slug: bot.slug }} to="/bots/$slug">
                <BotAvatar color={bot.record.spec?.avatar.color ?? null} shape={bot.record.spec?.avatar.shape ?? null} size={28} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-strong max-md:text-[15px]">{bot.name}</span>
                  {bot.record.spec?.description ? <span className="block truncate text-xs text-muted-foreground max-md:text-[13px]">{bot.record.spec.description}</span> : null}
                </span>
              </Link>
            ))}
          </section>
        ) : null}

        {search.rooms.length > 0 ? (
          <section aria-label="Group chats" className="mt-5" data-testid="search-page-rooms">
            <h2 className="px-2.5 pb-1 text-xs font-medium text-faint">Group chats</h2>
            {search.rooms.map((room) => (
              <Link className={row} key={room.slug} params={{ slug: room.slug }} to="/rooms/$slug">
                <RoomFaces badge={null} faces={look.facesOf(room)} size={28} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-strong max-md:text-[15px]">{room.name}</span>
                  <span className="block truncate text-xs text-muted-foreground max-md:text-[13px]">{roomRowView(room, look.nameOf, null).line}</span>
                </span>
              </Link>
            ))}
          </section>
        ) : null}

        {search.text !== "" ? (
          <section aria-label="Messages" className="mt-5" data-testid="search-page-messages">
            <h2 className="flex items-center gap-2 px-2.5 pb-1 text-xs font-medium text-faint">
              Messages
              {/* Beside the heading, never instead of the list: the rows on screen stay while a refining query is out (T3 #24343). */}
              {search.status === "loading" ? (
                <span className="inline-flex items-center gap-1.5 font-normal text-muted-foreground" data-testid="search-page-searching">
                  <Spinner className="size-3" /> Searching messages…
                </span>
              ) : null}
            </h2>
            {anyMessages || search.status === "loading" ? null : search.status === "error" ? (
              <p className="px-2.5 py-2 text-sm text-error-foreground">Couldn't search messages: {search.error}</p>
            ) : search.status === "idle" ? (
              <p className="px-2.5 py-2 text-sm text-muted-foreground">Type a word of 3 or more letters to search messages.</p>
            ) : (
              <p className="px-2.5 py-2 text-sm text-muted-foreground" data-testid="search-page-none">
                No messages match “{search.text}”.
              </p>
            )}
            {search.messages.length > 0 ? (
              <>
                {search.messages.map((result) => (
                  <button className={row} data-testid="search-result" key={result.key} onClick={() => openMessageResult((to) => void navigate({ to }), search.environmentId, result, search.messageQuery)} type="button">
                    <span className="mt-0.5">
                      <ResultAvatar result={result} size={28} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2">
                        <span className="min-w-0 flex-1 truncate text-sm font-medium text-strong max-md:text-[15px]">{resultTitle(result)}</span>
                        <span className="shrink-0 text-xs text-faint tabular-nums">{resultTime(result, now)}</span>
                      </span>
                      <span className="mt-0.5 line-clamp-2 block text-[13px] leading-snug text-muted-foreground max-md:text-sm">
                        {textOf(result).speaker}
                        <Snippet query={search.messageQuery} text={textOf(result).text} />
                      </span>
                    </span>
                  </button>
                ))}
              </>
            ) : null}
            {search.roomMessages.map((hit) => (
              <button className={row} data-room={hit.room} data-testid="search-room-result" key={roomHitKey(hit)} onClick={() => openRoomHit((path) => router.history.push(path), hit)} type="button">
                <span className="mt-0.5">
                  <RoomFaces faces={hitLook.facesOf(hit)} size={28} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-strong max-md:text-[15px]" dir="auto">
                      {hit.roomName}
                    </span>
                    <span className="shrink-0 text-xs text-faint tabular-nums">{roomHitTime(hit, now)}</span>
                  </span>
                  <span className="mt-0.5 line-clamp-2 block text-[13px] leading-snug text-muted-foreground max-md:text-sm" dir="auto">
                    {hitLook.speakerOf(hit)}
                    <Snippet query={search.roomMessageQuery} text={hit.snippet} />
                  </span>
                </span>
              </button>
            ))}
            {search.messages.length > 0 ? <p className="mt-3 px-2.5 text-xs text-faint">Each Bot chat shows its best match. Open it to find the others there.</p> : null}
          </section>
        ) : null}
        {/* The last result scrolls clear of a phone's home indicator (0 elsewhere). */}
        <div aria-hidden="true" className="h-[env(safe-area-inset-bottom,0px)] shrink-0" data-testid="search-page-end" />
      </PageBody>
    </>
  );
}
