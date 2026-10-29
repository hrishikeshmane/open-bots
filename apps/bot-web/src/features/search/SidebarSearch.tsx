/**
 * The sidebar's Search field and its results (shell design §1, T3's SidebarThreadHeader): the field
 * with the "+" (New Bot) on its right sits above the roster on desktop and tablet; while a query is
 * typed, the roster gives way to a listbox: Bots (their roster rows), Messages (up to 5 hits), See
 * all results (/bots/search?q=). Rows never move as late hits arrive: they join below the ones on
 * screen (useSearchOverview), and "Searching…" sits in the list's footer (T3 #24343). ↑/↓ move the
 * highlight (aria-activedescendant), ↵ opens it, Esc clears, a second Esc leaves the field. ⌘K
 * stays the command palette.
 */
import { rowTime, type RosterRow } from "@open-bots/bot-kit/roster";
import { SidebarSearchHeader } from "@open-bots/bot-ui/components/SidebarSearchHeader";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useNavigate } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";

import { formatChord } from "../../app/shell/shortcuts";
import { useShell } from "../../app/shell/ShellContext";
import { useIsPhoneCredential } from "../../connection/control";
import { botPath } from "../roster/model";
import { ROW_GRID, RowBody } from "../roster/RowBody";
import { useRowMotion } from "../roster/RosterSection";
import { useRoster } from "../roster/useRoster";
import { openMessageResult, ResultAvatar, resultTime, resultTitle, Snippet, useResultTexts } from "./results";
import { activeIndexOf, SIDEBAR_RESULTS_ID, searchFieldKey, sidebarOptions, sidebarSearch, useSidebarQuery, useSidebarSearch, type SidebarOption } from "./sidebarSearch";
import { useSearchOverview } from "./useSearchOverview";

/** The field and "+", above the roster (desktop and tablet; the phone home has its own row). */
export function SidebarSearchField() {
  const { mode } = useShell();
  const navigate = useNavigate();
  const phoneCredential = useIsPhoneCredential();
  const search = useSidebarSearch();
  const inputRef = useRef<HTMLInputElement>(null);
  if (mode === "phone") return null;
  const searching = search.query.trim() !== "";
  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const action = searchFieldKey(event.key, search);
    if (action === null) return;
    event.preventDefault();
    event.stopPropagation();
    if (action.kind === "clear") sidebarSearch.clear();
    else if (action.kind === "blur") event.currentTarget.blur();
    else if (action.kind === "highlight") sidebarSearch.setHighlight(action.key);
    else sidebarSearch.open(action.key);
  };
  return (
    <div className="shrink-0 px-0.5" data-testid="sidebar-search">
      <SidebarSearchHeader
        activeSearchResultIndex={activeIndexOf(search.keys, search.highlight)}
        isSearching={searching}
        newShortcutLabel={formatChord("mod+n")}
        newTestId="toolbar-new-bot"
        onClearSearch={sidebarSearch.clear}
        // Bots are made on the computer: with a phone's token there is no "+" (as in the rail).
        onNew={phoneCredential ? undefined : () => void navigate({ to: "/bots/new" })}
        onSearchKeyDown={onKeyDown}
        onSearchQueryChange={sidebarSearch.setQuery}
        resultsId={SIDEBAR_RESULTS_ID}
        searchInputRef={inputRef}
        searchQuery={search.query}
        searchResultCount={searching ? search.keys.length : 0}
      />
    </div>
  );
}

type Option = SidebarOption<RosterRow, ReturnType<typeof useSearchOverview>["messages"][number]>;

/** The listbox in the roster's place while a query is typed (desktop and tablet). */
export function SidebarSearchResults() {
  const { mode, sidebarForm } = useShell();
  const query = useSidebarQuery();
  if (mode === "phone" || sidebarForm === "rail" || query === "") return null;
  return <Results />;
}

function Results() {
  const navigate = useNavigate();
  const { query, highlight } = useSidebarSearch();
  // The roster's rows, so a Bot found reads as it does in the roster (hidden Bots stay out).
  const roster = useRoster({ previews: true });
  const search = useSearchOverview(query, { includeHidden: false });
  const textOf = useResultTexts(search.messages);
  const rows = useMemo(() => new Map(roster.view.order.map((row) => [row.slug, row] as const)), [roster.view.order]);
  const options: ReadonlyArray<Option> = useMemo(() => sidebarOptions(search, (slug) => rows.get(slug)), [search, rows]);
  const keys = useMemo(() => options.map((option) => option.key), [options]);
  const active = activeIndexOf(keys, highlight);
  const botsMotion = useRowMotion(options.filter((option) => option.kind === "bot").map((option) => option.key).join("\0"));

  const open = useCallback(
    (key: string) => {
      const option = options.find((candidate) => candidate.key === key);
      if (option === undefined) return;
      const messageQuery = search.messageQuery;
      sidebarSearch.clear();
      if (option.kind === "bot") void navigate({ to: botPath(option.row.slug) });
      else if (option.kind === "message") openMessageResult((to) => void navigate({ to }), search.environmentId, option.result, messageQuery);
      else void navigate({ to: option.target.to, search: option.target.search });
    },
    [options, navigate, search.messageQuery, search.environmentId],
  );
  // The field's keys read these: the options in order and how one opens.
  useEffect(() => sidebarSearch.setKeys(keys), [keys]);
  useEffect(() => sidebarSearch.setOpener(open), [open]);
  useEffect(() => () => sidebarSearch.setKeys([]), []);

  const now = Date.now();
  const bots = options.flatMap((option, index) => (option.kind === "bot" ? [{ option, index }] : []));
  const messages = options.flatMap((option, index) => (option.kind === "message" ? [{ option, index }] : []));
  const seeAll = options.findIndex((option) => option.kind === "see-all");
  const nothing = bots.length === 0 && messages.length === 0 && search.status !== "loading";
  const optionProps = (option: Option, index: number) => ({
    "aria-selected": index === active,
    "data-active": index === active || undefined,
    "data-testid": `sidebar-search-${option.kind}`,
    id: `${SIDEBAR_RESULTS_ID}-${index}`,
    key: option.key,
    // The field keeps focus (and the caret) while a pointer picks a row.
    onMouseDown: (event: React.MouseEvent) => event.preventDefault(),
    onClick: () => open(option.key),
    onPointerMove: () => {
      if (index !== active) sidebarSearch.setHighlight(option.key);
    },
    role: "option" as const,
  });
  const optionClass = (index: number) => cn("cursor-pointer outline-none", index === active ? "bg-row-hover" : "hover:bg-row-hover");

  return (
    <div className="grid gap-1" data-testid="sidebar-search-results-pane">
      <div aria-label="Search results" className="grid gap-2" id={SIDEBAR_RESULTS_ID} role="listbox">
        {bots.length > 0 ? (
          <Group label="Bots">
            <div className="relative grid gap-0.5" ref={botsMotion}>
              {bots.map(({ option, index }) =>
                option.kind === "bot" ? (
                  <div {...optionProps(option, index)} className={cn(ROW_GRID, optionClass(index))} data-slug={option.row.slug}>
                    <RowBody row={option.row} time={rowTime(option.row.activityAt, now)} />
                  </div>
                ) : null,
              )}
            </div>
          </Group>
        ) : null}
        {messages.length > 0 ? (
          <Group label="Messages">
            {messages.map(({ option, index }) => {
              if (option.kind !== "message") return null;
              const { result } = option;
              const text = textOf(result);
              return (
                <div {...optionProps(option, index)} className={cn(ROW_GRID, "items-start", optionClass(index))}>
                  <ResultAvatar result={result} size={36} />
                  <span className="min-w-0">
                    <span className="flex min-w-0 items-baseline gap-2 text-[14px] leading-normal">
                      <span className="min-w-0 flex-1 truncate font-medium text-strong" dir="auto">
                        {resultTitle(result)}
                      </span>
                      <span className="shrink-0 text-[12px] text-faint tabular-nums">{resultTime(result, now)}</span>
                    </span>
                    <span className="block truncate text-[13px] leading-normal text-muted-foreground" dir="auto">
                      {text.speaker}
                      <Snippet lead={16} query={search.messageQuery} text={text.text} />
                    </span>
                  </span>
                </div>
              );
            })}
          </Group>
        ) : null}
        {seeAll !== -1 && !nothing ? (
          <div {...optionProps(options[seeAll]!, seeAll)} className={cn("flex h-9 items-center gap-2 rounded-xl px-2 text-[13px] text-muted-foreground", optionClass(seeAll))}>
            <span className="min-w-0 flex-1 truncate">See all results</span>
            <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 text-faint" />
          </div>
        ) : null}
      </div>
      {/* The footer, below the rows: they never move for it (T3 #24343). */}
      {search.status === "loading" ? (
        <p className="px-2 py-1.5 text-[12.5px] text-faint" data-testid="sidebar-search-status" role="status">
          Searching…
        </p>
      ) : nothing ? (
        <p className="px-2 py-1.5 text-[12.5px] text-muted-foreground" data-testid="sidebar-search-none" role="status">
          No Bots or messages match “{search.text || query}”.
        </p>
      ) : null}
    </div>
  );
}

function Group(props: { readonly label: string; readonly children: ReactNode }) {
  const id = `${SIDEBAR_RESULTS_ID}-${props.label.toLowerCase()}`;
  return (
    <div aria-labelledby={id} role="group">
      <div className="px-2 pb-1 text-[11.5px] font-medium text-faint" id={id} role="presentation">
        {props.label}
      </div>
      {props.children}
    </div>
  );
}
