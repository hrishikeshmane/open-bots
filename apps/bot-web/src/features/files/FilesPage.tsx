/**
 * `/bots/:slug/files`: every file the Bot made for you (its out/ folder, three folders deep) and
 * every file you sent it (its inbox/), newest first, each with a preview and a download; uploads
 * can be removed here. Files come from the launcher only, never from a URL a file controls.
 */
import { Button } from "@open-bots/bot-ui/components/button";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { Link, useParams } from "@tanstack/react-router";
import { ChevronLeftIcon, RefreshCwIcon } from "lucide-react";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { useShell } from "../../app/shell/ShellContext";
import { useBotFiles, type FilesList } from "../../lib/files";
import { useDetailsBot, type DetailsBot } from "../details/useDetailsBot";
import { FileRows } from "./FileRows";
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

function Area(props: { readonly slug: string; readonly area: "inbox" | "out"; readonly title: string; readonly hint: string; readonly list: FilesList; readonly empty: string }) {
  const { list } = props;
  return (
    <section aria-labelledby={`files-${props.area}`} className="grid gap-2" data-testid={`files-${props.area}`}>
      <div className="flex items-baseline gap-2">
        <h2 className="text-[13px] font-semibold text-strong max-md:text-[15px]" id={`files-${props.area}`}>
          {props.title}
        </h2>
        <span className="font-mono text-[11.5px] text-faint">{props.hint}</span>
        {list.status === "ready" ? <span className="ms-auto text-xs text-faint">{list.truncated ? `${list.files.length}+ files` : list.files.length === 1 ? "1 file" : `${list.files.length} files`}</span> : null}
      </div>
      {list.status === "loading" ? (
        <p className="inline-flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner className="size-4" /> Loading
        </p>
      ) : list.status === "error" ? (
        <p className="text-sm text-error-foreground">{list.error}</p>
      ) : list.files.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border-soft px-3 py-4 text-[13px] text-muted-foreground max-md:text-[15px]">{props.empty}</p>
      ) : (
        <>
          <FileRows area={props.area} files={list.files} label={props.title} slug={props.slug} />
          {list.truncated ? (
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
  return (
    <>
      <Header
        bot={bot}
        onRefresh={() => {
          out.refresh();
          inbox.refresh();
        }}
        slug={slug}
      />
      <PageBody className="max-w-3xl">
        {bot ? (
          <div className="grid gap-8" data-testid="files-page">
            <Area area="out" empty={`Nothing yet. When ${bot.name} makes a file for you, it lands in out/ and shows here.`} hint="out/" list={out.list} slug={slug} title={`From ${bot.name}`} />
            {phone ? (
              <section className="grid gap-2" data-testid="files-inbox-computer">
                <h2 className="text-[13px] font-semibold text-strong max-md:text-[15px]">You sent</h2>
                <LocalOnlyNote />
              </section>
            ) : (
              <Area area="inbox" empty="Nothing yet. Files you attach in the chat land in inbox/." hint="inbox/" list={inbox.list} slug={slug} title="You sent" />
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
