/**
 * `/bots/:slug/files`, the Library: the Pages the Bot rendered for you (PagesSection: the latest per
 * title, opened with no network), every file the Bot made for you (its out/ folder, three folders
 * deep) and every file you sent it (its inbox/), by day, newest first (the chat's day captions on
 * this browser's clock), each with a preview and a download; a made file links to the reply that
 * made it ("Open in chat"); one search filters both by name; uploads can be removed here. Files
 * come from the launcher only, never from a URL a file controls.
 */
import { filterFilesByName, groupFilesByDay, type FileEntry } from "@open-bots/bot-kit/files";
import { Button } from "@open-bots/bot-ui/components/button";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { Link, useParams } from "@tanstack/react-router";
import { ChevronLeftIcon, RefreshCwIcon } from "lucide-react";
import { useMemo, useState } from "react";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { SearchField } from "../../app/shell/SearchField";
import { useShell } from "../../app/shell/ShellContext";
import { useBotFiles, type FilesList } from "../../lib/files";
import { useMinuteNow } from "../details/ui";
import { useDetailsBot, type DetailsBot } from "../details/useDetailsBot";
import { FileRows, type FileMessageLink } from "./FileRows";
import { filterPagesByTitle, PagesSection, useBotPages } from "./PagesSection";
import { useFileMessages } from "./useFileMessages";
import { useIsPhoneCredential } from "../../connection/control";
import { LocalOnlyNote } from "../connection/LocalOnly";

function Header(props: { readonly bot: DetailsBot | null; readonly slug: string; readonly onRefresh: () => void }) {
  const shell = useShell();
  const refresh = (
    <Button aria-label="Refresh" data-testid="files-refresh" onClick={props.onRefresh} size={shell.mode === "phone" ? "icon-xl" : "icon-sm"} variant="ghost">
      <RefreshCwIcon />
    </Button>
  );
  if (shell.mode === "phone") {
    return (
      <header className="flex h-[calc(4rem+env(safe-area-inset-top))] shrink-0 items-center gap-2.5 px-4 pt-[env(safe-area-inset-top)]">
        <Button aria-label="Back to the chat" className="size-11! rounded-full bg-surface shadow-float" render={<Link params={{ slug: props.slug }} to="/bots/$slug" />} size="icon-xl" variant="ghost">
          <ChevronLeftIcon />
        </Button>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[17px] font-semibold text-strong">Files</h1>
          {props.bot ? <p className="truncate text-[13px] text-muted-foreground">{props.bot.name}</p> : null}
        </div>
        {refresh}
      </header>
    );
  }
  return (
    <PageHeader
      actions={refresh}
      leading={
        <Button aria-label="Back to the chat" render={<Link params={{ slug: props.slug }} to="/bots/$slug" />} size="icon-sm" variant="ghost">
          <ChevronLeftIcon />
        </Button>
      }
      subtitle={props.bot ? <span className="font-mono text-[11.5px]">{props.bot.workspaceRoot}</span> : undefined}
      title={props.bot ? `${props.bot.name} · Files` : "Files"}
    />
  );
}

/** The files that match the search, by day (newest first). */
function Days(props: { readonly slug: string; readonly area: "inbox" | "out"; readonly label: string; readonly files: ReadonlyArray<FileEntry>; readonly messages?: ReadonlyMap<string, FileMessageLink> }) {
  const now = useMinuteNow();
  const days = useMemo(() => groupFilesByDay(props.files, now), [props.files, now]);
  return (
    <div className="grid gap-4">
      {days.map((day) => (
        <div className="grid gap-1" data-day={day.key} data-testid="files-day" key={day.key}>
          <h3 className="text-xs font-medium text-muted-foreground max-md:text-[13px]" data-testid="files-day-caption">
            {day.caption}
          </h3>
          <FileRows area={props.area} files={day.files} label={`${props.label}, ${day.caption}`} slug={props.slug} time="clock" {...(props.messages ? { messages: props.messages } : {})} />
        </div>
      ))}
    </div>
  );
}

function Area(props: {
  readonly slug: string;
  readonly area: "inbox" | "out";
  readonly title: string;
  readonly hint: string;
  readonly list: FilesList;
  readonly empty: string;
  readonly query: string;
  readonly messages?: ReadonlyMap<string, FileMessageLink>;
}) {
  const { list } = props;
  const files = useMemo(() => (list.status === "ready" ? filterFilesByName(list.files, props.query) : []), [list, props.query]);
  const searching = props.query.trim() !== "";
  // While searching, an area with no match hides (the page says when nothing matches anywhere).
  if (searching && files.length === 0) return null;
  return (
    <section aria-labelledby={`files-${props.area}`} className="grid gap-2" data-testid={`files-${props.area}`}>
      <div className="flex items-baseline gap-2">
        <h2 className="text-[13px] font-semibold text-strong max-md:text-[15px]" id={`files-${props.area}`}>
          {props.title}
        </h2>
        <span className="font-mono text-[11.5px] text-faint">{props.hint}</span>
        {list.status === "ready" ? (
          <span className="ms-auto text-xs text-faint">{searching ? `${files.length} of ${list.files.length}` : list.truncated ? `${list.files.length}+ files` : list.files.length === 1 ? "1 file" : `${list.files.length} files`}</span>
        ) : null}
      </div>
      {list.status === "loading" ? (
        <p className="inline-flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner className="size-4" /> Loading
        </p>
      ) : list.status === "error" ? (
        <p className="text-sm text-error-foreground">{list.error}</p>
      ) : list.files.length === 0 ? (
        // An empty list is a sentence in its place, with the way to fill it (grok-visual-gap §11).
        <p className="text-[14px] text-muted-foreground max-md:text-[15px]" data-testid="files-empty">
          {props.empty}{" "}
          <Link className="font-medium text-foreground underline-offset-4 hover:underline" params={{ slug: props.slug }} to="/bots/$slug">
            Open the chat
          </Link>
        </p>
      ) : (
        <>
          <Days area={props.area} files={files} label={props.title} slug={props.slug} {...(props.messages ? { messages: props.messages } : {})} />
          {list.truncated && !searching ? (
            <p className="text-xs text-faint" data-testid={`files-${props.area}-truncated`}>
              Showing the newest {list.files.length}. There are more in {props.hint} than this page lists.
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}

export function FilesPage() {
  const { slug } = useParams({ strict: false }) as { slug: string };
  const state = useDetailsBot(slug);
  const bot = state.status === "ready" ? state.bot : null;
  const out = useBotFiles(slug, "out", { enabled: bot !== null });
  // What you sent (inbox/) is the computer's to list and open (files.mjs FILE_ROUTE_SCOPES): a phone sees out/.
  const phone = useIsPhoneCredential();
  const inbox = useBotFiles(slug, "inbox", { enabled: bot !== null && !phone });
  const pages = useBotPages(slug, { enabled: bot !== null });
  const [query, setQuery] = useState("");
  const searching = query.trim() !== "";
  const listed = (list: FilesList) => (list.status === "ready" ? list.files : []);
  const outFiles = listed(out.list);
  // Side chats are read for links only once there is a made file to link.
  const messages = useFileMessages(bot, { enabled: outFiles.length > 0 });
  const inboxFiles = phone ? [] : listed(inbox.list);
  const pageEntries = pages.list.status === "ready" ? pages.list.pages : [];
  // Quiet at rest: no search box until there is a file to search.
  const anyFiles = outFiles.length > 0 || inboxFiles.length > 0 || pageEntries.length > 0;
  const noMatch = searching && filterFilesByName(outFiles, query).length === 0 && filterFilesByName(inboxFiles, query).length === 0 && filterPagesByTitle(pageEntries, query).length === 0;
  return (
    <>
      <Header
        bot={bot}
        onRefresh={() => {
          out.refresh();
          inbox.refresh();
          pages.refresh();
        }}
        slug={slug}
      />
      <PageBody>
        {bot ? (
          <div className="grid gap-8" data-testid="files-page">
            {anyFiles || searching ? (
              // Connect apps' search (T3's InputGroup, a pill), as New Bot's: the shared SearchField.
              <SearchField label="Search files" onValueChange={setQuery} testId="files-search" value={query} />
            ) : null}
            {noMatch ? (
              <p className="rounded-lg border border-dashed border-border-soft px-3 py-4 text-[13px] text-muted-foreground max-md:text-[15px]" data-testid="files-none">
                No files match “{query.trim()}”.
              </p>
            ) : null}
            <PagesSection botName={bot.name} list={pages.list} query={query} slug={slug} />
            <Area area="out" empty={`Nothing yet. When ${bot.name} makes a file for you, it lands in out/ and shows here.`} hint="out/" list={out.list} messages={messages} query={query} slug={slug} title={`From ${bot.name}`} />
            {phone ? (
              searching ? null : (
                <section className="grid gap-2" data-testid="files-inbox-computer">
                  <h2 className="text-[13px] font-semibold text-strong max-md:text-[15px]">You sent</h2>
                  <LocalOnlyNote />
                </section>
              )
            ) : (
              <Area area="inbox" empty="Nothing yet. Files you attach in the chat land in inbox/." hint="inbox/" list={inbox.list} query={query} slug={slug} title="You sent" />
            )}
          </div>
        ) : state.status === "loading" ? (
          <p className="inline-flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner className="size-4" /> Loading
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">{state.status === "no-server" ? "Connect a server to see this Bot's files." : state.status === "unpaired" ? "Pair with this server's launcher to open this Bot's files." : `There is no Bot called “${slug}” on this server.`}</p>
        )}
      </PageBody>
    </>
  );
}
