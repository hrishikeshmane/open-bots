/**
 * `/bots/search?q=`: search on a page, the phone's way in (the roster's search field) and the
 * desktop's when there is more than ⌘K holds. Bots by name, then messages across every Bot's
 * chats (T3 returns each chat's best match; the chat's find shows the rest). A quoted query
 * searches messages only, like the palette.
 */
import { fuzzyScore, parsePaletteQuery } from "@open-bots/bot-kit/search";
import { BotAvatar } from "@open-bots/bot-ui/chat/BotAvatar";
import { Input } from "@open-bots/bot-ui/components/input";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { SearchIcon } from "lucide-react";
import { useMemo, useState } from "react";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { useShell } from "../../app/shell/ShellContext";
import { PHONE_INPUT } from "../connection/ui";
import { openMessageResult, resultTime, resultTitle, ResultAvatar, Snippet, useResultTexts } from "./results";
import { useMessageSearch, useSearchBots } from "./useMessageSearch";

const BOT_LIMIT = 8;

export function SearchPage() {
  const shell = useShell();
  const phone = shell.mode === "phone";
  const navigate = useNavigate();
  const initial = (useSearch({ strict: false }) as { q?: string }).q ?? "";
  const [query, setQuery] = useState(initial);
  const parsed = parsePaletteQuery(query);
  const search = useMessageSearch(parsed.text);
  const textOf = useResultTexts(search.results);
  const bots = useSearchBots();
  const botMatches = useMemo(() => {
    if (parsed.messagesOnly || parsed.text === "") return [];
    return bots
      .map((bot) => ({ bot, score: fuzzyScore(parsed.text, [bot.name, bot.record.spec?.label ?? "", bot.record.spec?.description ?? ""]) }))
      .filter((entry) => entry.score !== null)
      .toSorted((a, b) => b.score! - a.score!)
      .slice(0, BOT_LIMIT)
      .map((entry) => entry.bot);
  }, [bots, parsed.text, parsed.messagesOnly]);
  const update = (next: string) => {
    setQuery(next);
    void navigate({ to: "/bots/search", search: next === "" ? {} : { q: next }, replace: true });
  };
  const now = Date.now();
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

        {parsed.text === "" ? (
          <p className="mt-6 px-1 text-sm text-muted-foreground" data-testid="search-page-hint">
            Find a Bot by name, or anything you or your Bots wrote. Put the words in quotes to search messages only.
          </p>
        ) : null}

        {botMatches.length > 0 ? (
          <section aria-label="Bots" className="mt-5" data-testid="search-page-bots">
            <h2 className="px-2.5 pb-1 text-xs font-medium text-faint">Bots</h2>
            {botMatches.map((bot) => (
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

        {parsed.text !== "" ? (
          <section aria-label="Messages" className="mt-5" data-testid="search-page-messages">
            <h2 className="px-2.5 pb-1 text-xs font-medium text-faint">Messages</h2>
            {search.status === "loading" ? (
              <p className="inline-flex items-center gap-2 px-2.5 py-2 text-sm text-muted-foreground">
                <Spinner className="size-3.5" /> Searching messages…
              </p>
            ) : search.status === "error" ? (
              <p className="px-2.5 py-2 text-sm text-error-foreground">Couldn't search messages: {search.error}</p>
            ) : search.status === "idle" ? (
              <p className="px-2.5 py-2 text-sm text-muted-foreground">Type at least 2 characters to search messages.</p>
            ) : search.results.length === 0 ? (
              <p className="px-2.5 py-2 text-sm text-muted-foreground" data-testid="search-page-none">
                No messages match “{parsed.text}”.
              </p>
            ) : (
              <>
                {search.results.map((result) => (
                  <button className={row} data-testid="search-result" key={result.key} onClick={() => openMessageResult((to) => void navigate({ to }), search.environmentId, result, search.query)} type="button">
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
                        <Snippet query={search.query} text={textOf(result).text} />
                      </span>
                    </span>
                  </button>
                ))}
                <p className="mt-3 px-2.5 text-xs text-faint">Each chat shows its best match. Open it to find the others there.</p>
              </>
            )}
          </section>
        ) : null}
      </PageBody>
    </>
  );
}
