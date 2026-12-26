/**
 * The Library's Pages: what a Bot rendered with html_render (reports, dashboards), the latest page
 * per title, newest first. A Page opens in a new tab through the launcher's view link
 * (control/pages.mjs), which serves it with no network; never from T3's file URL.
 */
import type { PageEntry } from "@open-bots/bot-kit/control";
import { relativeAt } from "@open-bots/bot-kit/routines";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { LayoutDashboardIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { launcherControlClient } from "../../connection/control";
import { useLauncherBack } from "../../connection/launcherGate";
import { toast } from "../../lib/toast";
import { browserZone, useMinuteNow } from "../details/ui";

export type PagesList = { readonly status: "loading" } | { readonly status: "ready"; readonly pages: ReadonlyArray<PageEntry> } | { readonly status: "error"; readonly error: string };

/**
 * Why the Pages can't be listed, in a person's words (no "launcher"): `null` when this
 * browser holds no key for the computer; a launcher's router "not found" is one older than Pages.
 */
export function pagesListError(result: { readonly status: number; readonly error: string } | null): string {
  if (result === null) return "Connect this browser again to see Pages.";
  if (result.status === 404 && result.error === "not found") return "OpenBots on your computer can't show Pages yet: update it, then reload this page.";
  return result.error;
}

/** The Bot's Pages from the launcher; `refresh` reads them again. */
export function useBotPages(slug: string, options: { readonly enabled?: boolean } = {}): { readonly list: PagesList; readonly refresh: () => void } {
  const enabled = options.enabled !== false;
  const [list, setList] = useState<PagesList>({ status: "loading" });
  const [version, setVersion] = useState(0);
  const back = useLauncherBack(list.status === "error");
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const control = launcherControlClient();
    if (control === null) {
      setList({ status: "error", error: pagesListError(null) });
      return;
    }
    void control.pages.list(slug).then((result) => {
      if (!live) return;
      if (result.ok) setList({ status: "ready", pages: result.value.pages });
      else setList({ status: "error", error: pagesListError(result) });
    });
    return () => {
      live = false;
    };
  }, [enabled, slug, version, back]);
  const refresh = useCallback(() => setVersion((value) => value + 1), []);
  return { list, refresh };
}

/** Opens a Page in a new tab. The tab opens on the click, so no popup blocker stops it, then goes to the link. */
async function openPage(slug: string, page: PageEntry): Promise<void> {
  const tab = window.open("", "_blank");
  if (tab) tab.opener = null;
  const control = launcherControlClient();
  const result = control === null ? null : await control.pages.viewUrl(slug, page.id);
  if (result?.ok) {
    if (tab && !tab.closed) tab.location.replace(result.value);
    else window.open(result.value, "_blank", "noopener,noreferrer");
    return;
  }
  tab?.close();
  toast({ type: "error", title: `${page.title}: ${result === null ? "connect this browser again to open Pages." : result.status === 404 ? "this Page isn't there anymore." : result.error}` });
}

function PageRow(props: { readonly slug: string; readonly page: PageEntry; readonly now: number }) {
  const { page } = props;
  const updated = page.updatedAt ? `Updated ${relativeAt(page.updatedAt, { nowMs: props.now, timeZone: browserZone() })}` : null;
  const meta = [updated, page.versions > 1 ? `${page.versions} versions` : null].filter(Boolean).join(" · ");
  return (
    <div className="grid grid-cols-[20px_minmax(0,1fr)] items-center gap-3 rounded-lg px-2 py-[6px] hover:bg-row-hover touch:min-h-11" data-page-id={page.id} data-testid="page-row" role="listitem">
      <span aria-hidden="true" className="grid place-items-center text-muted-foreground [&_svg]:size-3.5 max-md:[&_svg]:size-4">
        <LayoutDashboardIcon />
      </span>
      <button className="min-w-0 text-start outline-none focus-visible:ring-1 focus-visible:ring-ring touch:flex touch:min-h-11 touch:flex-col touch:justify-center" data-testid="page-row-open" onClick={() => void openPage(props.slug, page)} title={`Open ${page.title}`} type="button">
        <span className="block truncate text-sm font-medium text-foreground max-md:text-15" dir="auto">
          {page.title}
        </span>
        {meta ? <span className="block truncate text-xs text-muted-foreground max-md:text-13">{meta}</span> : null}
      </button>
    </div>
  );
}

/** The Pages that match `query` (by title). */
export const filterPagesByTitle = (pages: ReadonlyArray<PageEntry>, query: string) => {
  const needle = query.trim().toLocaleLowerCase();
  return needle === "" ? pages : pages.filter((page) => page.title.toLocaleLowerCase().includes(needle));
};

/** `heading`: the list's name ("Pages" in the Library; Bot settings › Pages, whose title says that, names it "Its Pages"). */
export function PagesSection(props: { readonly slug: string; readonly botName: string; readonly list: PagesList; readonly query: string; readonly heading?: string }) {
  const now = useMinuteNow();
  const { list } = props;
  const pages = list.status === "ready" ? filterPagesByTitle(list.pages, props.query) : [];
  const searching = props.query.trim() !== "";
  if (searching && pages.length === 0) return null;
  return (
    <section aria-labelledby="files-pages" className="grid gap-2" data-testid="files-pages">
      <div className="flex items-baseline gap-2">
        <h2 className="text-13 font-semibold text-strong max-md:text-15" id="files-pages">
          {props.heading ?? "Pages"}
        </h2>
        {list.status === "ready" && list.pages.length > 0 ? <span className="ms-auto text-xs text-faint">{searching ? `${pages.length} of ${list.pages.length}` : list.pages.length === 1 ? "1 page" : `${list.pages.length} pages`}</span> : null}
      </div>
      {list.status === "loading" ? (
        <p className="inline-flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner className="size-4" /> Loading
        </p>
      ) : list.status === "error" ? (
        <p className="text-sm text-error-foreground">{list.error}</p>
      ) : list.pages.length === 0 ? (
        <p className="text-14 text-muted-foreground max-md:text-15" data-testid="pages-empty">
          Nothing yet. Reports and dashboards {props.botName} makes for you show here.
        </p>
      ) : (
        <div aria-label="Pages" className="-mx-2 grid gap-0.5" data-testid="page-rows" role="list">
          {pages.map((page) => (
            <PageRow key={page.id} now={now} page={page} slug={props.slug} />
          ))}
        </div>
      )}
    </section>
  );
}
