/**
 * The sidebar's top row and its search (shell design §2, T3's SidebarThreadHeader): at rest three
 * round controls on the right, This computer, Search and New Bot; Search opens the field in their
 * place, with the "+" (New Bot) on its right. While a query is typed, the roster gives way to a
 * listbox: Bots (their roster rows), Group chats (their sidebar rows), Messages (up to 5 Bot-chat hits, then up to 3 in group
 * chats), See all results (/bots/search?q=). Rows never move as late hits arrive: they join below the ones on
 * screen (useSearchOverview), and "Searching…" sits in the list's footer (T3 #24343). ↑/↓ move the
 * highlight (aria-activedescendant), ↵ opens it, Esc clears, a second Esc leaves the field. ⌘K
 * stays the command palette.
 */
import type { RosterRow } from "@open-bots/bot-kit/roster";
import { SidebarSearchHeader } from "@open-bots/bot-ui/components/SidebarSearchHeader";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { ChevronRightIcon, PlusIcon, SearchIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";

import { formatChord } from "../../app/shell/shortcuts";
import { useShell } from "../../app/shell/ShellContext";
import { useIsPhoneCredential } from "../../connection/control";
import { useBotDirectory } from "../../lib/bots";
import type { RoomView } from "../../lib/rooms";
import { ComputerMenu } from "../connection/ComputerMenu";
import { botPath } from "../roster/model";
import { ROW_GAP, ROW_GRID, ROW_IDLE, ROW_LINE, ROW_NAME, RowBody } from "../roster/RowBody";
import { useRowMotion } from "../roster/RosterSection";
import { useRoster } from "../roster/useRoster";
import { RoomFaces } from "../rooms/RoomFaces";
import { roomRowView } from "../rooms/roomRow";
import { roomLook } from "../rooms/RoomsSection";
import { openMessageResult, ResultAvatar, resultTime, resultTitle, Snippet, useResultTexts } from "./results";
import { openRoomHit, roomHitTime, useRoomHitLook } from "./roomResults";
import type { RoomSearchHit } from "./useRoomSearch";
import { activeIndexOf, SIDEBAR_RESULTS_ID, searchFieldKey, sidebarOptions, sidebarSearch, useSidebarQuery, useSidebarSearch, type SidebarOption } from "./sidebarSearchState";
import { useSearchOverview } from "./useSearchOverview";

/**
 * The sidebar's top row (desktop and tablet; the phone home has its own): at rest three 36px circles
 * on the right, 8px apart, This computer, Search and "+" (New Bot), the row's empty start the
 * window's drag area in the desktop app. Search opens the field in their place, the caret in it; it folds back to the
 * buttons when it loses focus with nothing typed, or on Esc with nothing typed (focus back on
 * Search). While a query is typed it stays.
 */
export function SidebarSearchField() {
  const { mode } = useShell();
  const navigate = useNavigate();
  const phoneCredential = useIsPhoneCredential();
  const search = useSidebarSearch();
  const inputRef = useRef<HTMLInputElement>(null);
  const openRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [refocus, setRefocus] = useState(false);
  const shown = open || search.query !== "";
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);
  useEffect(() => {
    if (!shown && refocus) {
      openRef.current?.focus();
      setRefocus(false);
    }
  }, [shown, refocus]);
  if (mode === "phone") return null;
  // Bots are made on the computer: with a phone's token there is no "+" (as in the rail).
  const onNew = phoneCredential ? undefined : () => void navigate({ to: "/bots/new" });
  if (!shown) {
    return (
      <div className="flex h-10 shrink-0 items-center justify-end gap-2 pe-0.5" data-state="closed" data-testid="sidebar-search">
        <ComputerMenu className={ROUND} />
        <RoundButton label="Search Bots and messages" onClick={() => setOpen(true)} ref={openRef} testId="sidebar-search-open" title="Search Bots and messages">
          <SearchIcon />
        </RoundButton>
        {onNew ? (
          <RoundButton label="New Bot" onClick={onNew} testId="toolbar-new-bot" title={`New Bot (${formatChord("mod+n")})`}>
            <PlusIcon />
          </RoundButton>
        ) : null}
      </div>
    );
  }
  const searching = search.query.trim() !== "";
  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const action = searchFieldKey(event.key, search);
    if (action === null) return;
    event.preventDefault();
    event.stopPropagation();
    if (action.kind === "clear") sidebarSearch.clear();
    else if (action.kind === "blur") {
      setOpen(false);
      setRefocus(true);
    } else if (action.kind === "highlight") sidebarSearch.setHighlight(action.key);
    else sidebarSearch.open(action.key);
  };
  return (
    // A click anywhere on the Search row (its icon, the padding) puts the caret in the field; "+" stays a button.
    <div
      className="enter-fade flex min-h-9 shrink-0 flex-col justify-center px-0.5"
      // Opened from the keyboard (Enter on Search), the field is there at once (theme.css modality rule).
      data-pointer-motion=""
      data-state="open"
      data-testid="sidebar-search"
      onBlur={(event) => {
        // Focus left the row with nothing typed: back to the buttons (the results keep focus in the field).
        if (!event.currentTarget.contains(event.relatedTarget as Node | null) && sidebarSearch.get().query.trim() === "") setOpen(false);
      }}
      onClick={(event) => {
        if ((event.target as HTMLElement).closest("button, a, input") === null) inputRef.current?.focus();
      }}
    >
      <SidebarSearchHeader
        activeSearchResultIndex={activeIndexOf(search.keys, search.highlight)}
        isSearching={searching}
        newShortcutLabel={formatChord("mod+n")}
        newTestId="toolbar-new-bot"
        onClearSearch={sidebarSearch.clear}
        onNew={onNew}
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

/** A 36px round top control (an 18px glyph) on `--pill`; it dips on press. */
const ROUND =
  "press grid size-9 shrink-0 place-items-center rounded-full bg-pill text-muted-foreground outline-none hover:bg-pill-hover hover:text-strong focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-[18px]";

/** A round top control that is a button (Search, New Bot). */
function RoundButton(props: {
  readonly label: string;
  readonly title: string;
  readonly testId: string;
  readonly onClick: () => void;
  readonly ref?: React.Ref<HTMLButtonElement>;
  readonly children: ReactNode;
}) {
  return (
    <button
      aria-label={props.label}
      className={ROUND}
      data-testid={props.testId}
      onClick={props.onClick}
      ref={props.ref}
      title={props.title}
      type="button"
    >
      {props.children}
    </button>
  );
}

type Option = SidebarOption<RosterRow, ReturnType<typeof useSearchOverview>["messages"][number], RoomView, RoomSearchHit>;

/** The listbox in the roster's place while a query is typed (desktop and tablet). */
export function SidebarSearchResults() {
  const { mode, sidebarForm } = useShell();
  const query = useSidebarQuery();
  if (mode === "phone" || sidebarForm === "rail" || query === "") return null;
  return <Results />;
}

function Results() {
  const navigate = useNavigate();
  const router = useRouter();
  const { query, highlight } = useSidebarSearch();
  // The roster's rows, so a Bot found reads as it does in the roster (hidden Bots stay out).
  const roster = useRoster({ previews: true });
  const search = useSearchOverview(query, { includeHidden: false });
  const directory = useBotDirectory();
  const textOf = useResultTexts(search.messages);
  const hitLook = useRoomHitLook();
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
      else if (option.kind === "room") void navigate({ to: "/rooms/$slug", params: { slug: option.room.slug } });
      else if (option.kind === "message") openMessageResult((to) => void navigate({ to }), search.environmentId, option.result, messageQuery);
      else if (option.kind === "room-message") openRoomHit((path) => router.history.push(path), option.hit);
      else void navigate({ to: option.target.to, search: option.target.search });
    },
    [options, navigate, router, search.messageQuery, search.environmentId],
  );
  // The field's keys read these: the options in order and how one opens.
  useEffect(() => sidebarSearch.setKeys(keys), [keys]);
  useEffect(() => sidebarSearch.setOpener(open), [open]);
  useEffect(() => () => sidebarSearch.setKeys([]), []);

  const now = Date.now();
  const bots = options.flatMap((option, index) => (option.kind === "bot" ? [{ option, index }] : []));
  const rooms = options.flatMap((option, index) => (option.kind === "room" ? [{ option, index }] : []));
  const look = roomLook(search.rooms, directory.records, now);
  const messages = options.flatMap((option, index) => (option.kind === "message" ? [{ option, index }] : []));
  const roomHits = options.flatMap((option, index) => (option.kind === "room-message" ? [{ option, index }] : []));
  const seeAll = options.findIndex((option) => option.kind === "see-all");
  const nothing = bots.length === 0 && rooms.length === 0 && messages.length === 0 && roomHits.length === 0 && search.status !== "loading";
  const optionProps = (option: Option, index: number) => ({
    "aria-selected": index === active,
    "data-active": index === active || undefined,
    "data-testid": `sidebar-search-${option.kind}`,
    id: `${SIDEBAR_RESULTS_ID}-${index}`,
    // The field keeps focus (and the caret) while a pointer picks a row.
    onMouseDown: (event: React.MouseEvent) => event.preventDefault(),
    onClick: () => open(option.key),
    onPointerMove: () => {
      if (index !== active) sidebarSearch.setHighlight(option.key);
    },
    role: "option" as const,
  });
  const optionClass = (index: number) => cn("cursor-pointer outline-none", index === active ? "bg-row-hover [--row-surface:var(--row-hover)]" : ROW_IDLE);

  return (
    <div className="grid gap-1" data-testid="sidebar-search-results-pane">
      <div aria-label="Search results" className="grid gap-2" id={SIDEBAR_RESULTS_ID} role="listbox">
        {bots.length > 0 ? (
          <Group label="Bots">
            <div className={cn("relative grid", ROW_GAP)} ref={botsMotion}>
              {bots.map(({ option, index }) =>
                option.kind === "bot" ? (
                  <div key={option.key} {...optionProps(option, index)} className={cn(ROW_GRID, optionClass(index))} data-slug={option.row.slug}>
                    <RowBody row={option.row} />
                  </div>
                ) : null,
              )}
            </div>
          </Group>
        ) : null}
        {rooms.length > 0 ? (
          <Group label="Group chats">
            {rooms.map(({ option, index }) => {
              if (option.kind !== "room") return null;
              const view = roomRowView(option.room, look.nameOf, look.timeOf(option.room));
              return (
                <div key={option.key} {...optionProps(option, index)} aria-label={view.label} className={cn(ROW_GRID, optionClass(index))} data-slug={option.room.slug}>
                  <RoomFaces badge={view.badge} faces={look.facesOf(option.room)} size={36} />
                  <span className="min-w-0">
                    <span className={cn("block min-w-0 truncate font-medium text-strong", ROW_NAME)} dir="auto">
                      {option.room.name}
                    </span>
                    <span className={cn("block min-w-0 truncate text-muted-foreground", ROW_LINE)} dir="auto">
                      {view.line}
                    </span>
                  </span>
                </div>
              );
            })}
          </Group>
        ) : null}
        {messages.length > 0 || roomHits.length > 0 ? (
          <Group label="Messages">
            {messages.map(({ option, index }) => {
              if (option.kind !== "message") return null;
              const { result } = option;
              const text = textOf(result);
              return (
                <div key={option.key} {...optionProps(option, index)} className={cn(ROW_GRID, optionClass(index))}>
                  <ResultAvatar result={result} size={36} />
                  <span className="min-w-0">
                    <span className={cn("flex min-w-0 items-baseline gap-2", ROW_NAME)}>
                      <span className="min-w-0 flex-1 truncate font-medium text-strong" dir="auto">
                        {resultTitle(result)}
                      </span>
                      <span className="shrink-0 text-[12px] text-faint tabular-nums">{resultTime(result, now)}</span>
                    </span>
                    <span className={cn("block truncate text-muted-foreground", ROW_LINE)} dir="auto">
                      {text.speaker}
                      <Snippet lead={16} query={search.messageQuery} text={text.text} />
                    </span>
                  </span>
                </div>
              );
            })}
            {/* A group chat's messages, after the Bot chats': the group chat's faces and name, then who wrote it. */}
            {roomHits.map(({ option, index }) => {
              if (option.kind !== "room-message") return null;
              const { hit } = option;
              return (
                <div key={option.key} {...optionProps(option, index)} className={cn(ROW_GRID, optionClass(index))} data-room={hit.room}>
                  <RoomFaces faces={hitLook.facesOf(hit)} size={36} />
                  <span className="min-w-0">
                    <span className={cn("flex min-w-0 items-baseline gap-2", ROW_NAME)}>
                      <span className="min-w-0 flex-1 truncate font-medium text-strong" dir="auto">
                        {hit.roomName}
                      </span>
                      <span className="shrink-0 text-[12px] text-faint tabular-nums">{roomHitTime(hit, now)}</span>
                    </span>
                    <span className={cn("block truncate text-muted-foreground", ROW_LINE)} dir="auto">
                      {hitLook.speakerOf(hit)}
                      <Snippet lead={16} query={search.roomMessageQuery} text={hit.snippet} />
                    </span>
                  </span>
                </div>
              );
            })}
          </Group>
        ) : null}
        {seeAll !== -1 && !nothing ? (
          <div {...optionProps(options[seeAll]!, seeAll)} className={cn("flex h-9 items-center gap-2 rounded-row px-3 text-[13px] text-muted-foreground", optionClass(seeAll))}>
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
  const id = `${SIDEBAR_RESULTS_ID}-${props.label.toLowerCase().replace(/\s+/g, "-")}`;
  return (
    <div aria-labelledby={id} role="group">
      <div className="px-3 pt-2 pb-2 text-[12px] leading-4 font-medium text-faint" id={id} role="presentation">
        {props.label}
      </div>
      {props.children}
    </div>
  );
}
