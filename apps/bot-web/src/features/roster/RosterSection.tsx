/**
 * The roster in the sidebar's main slot (docs/hld/mockup.html):
 *   desktop/tablet  sections (Daily / Projects / …, then "Bots"; their labels once the user named
 *                   one, else one flat list), rows with a big face (its one
 *                   badge carries the state: rowView `avatarBadge`), the name and the last line,
 *                   the time only in the tooltip (Grok, grok-visual-gap §1.2); right-click or the
 *                   hover "…" for row actions, Pin and More at the name line's end. Each
 *                   row is one tab stop: ←/→ reach its Pin and More buttons, Shift+F10 or the
 *                   context-menu key opens the actions. On a touch screen (pointer: coarse) the
 *                   "…" always shows and a long-press opens the action sheet
 *   phone (home)    pinned Bots as big avatars with badges, then the same sections in the same
 *                   order as the desktop's, a face, the name and one line; long-press opens the
 *                   action sheet
 *
 * Motion (docs/design/motion/PLANS/005-roster-glide-and-press.md): rows glide to a new order with T3's own FLIP (bot-ui
 * `Sidebar.motion`, never on mount; skipped under reduced motion); while the pointer is in the
 * desktop roster the activity order it saw is held, so a row never moves out from under a click
 * (pins, sections and hides stay live). Dots and badges that appear after the roster first
 * showed its Bots fade and scale in; status lines that fill late fade in once; pins shrink
 * slowly while held (the long-press cue), the Pin button dips on press.
 *
 * Names, tags, section names and status lines are the user's (or a Bot's) text in any script:
 * each gets `dir="auto"` and the rows align with `text-start`, so a right-to-left line keeps its
 * start and puts the ellipsis at its end (B6).
 */
import { phoneSections, rowTime, showsSectionHeadings, type RosterPinsMore, type RosterRow, type RosterSectionView } from "@open-bots/bot-kit/roster";
import { BotAvatar } from "@open-bots/bot-ui/avatar/BotAvatar";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { ContextMenu, ContextMenuTrigger } from "@open-bots/bot-ui/components/context-menu";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@open-bots/bot-ui/components/menu";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { EmptyState } from "@open-bots/bot-ui/components/empty-state";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { ArrowDownIcon, ArrowUpIcon, ChevronRightIcon, EllipsisIcon, PinIcon, PinOffIcon } from "lucide-react";
import { useNowMinute } from "@open-bots/bot-ui/hooks/useNowMinute";
import { createSidebarListMotion } from "@open-bots/bot-ui/lib/Sidebar.motion";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";

import { ServerLinksBanner } from "../../app/shell/ServerLinksBanner";
import { SidebarSectionHeading } from "../../app/shell/SidebarSectionHeading";
import { useShell } from "../../app/shell/ShellContext";
import { LAUNCHER_UNREACHABLE } from "../../lib/bots";
import { useBotAccess } from "../../lib/connectors";
import { useLongPress } from "../../lib/hold";
import { useActiveServer } from "../connection/health";
import { StatusGlyph } from "../connection/ui";
import { setupNextLine } from "../onboarding/readinessText";
import { useReadiness } from "../onboarding/useReadiness";
import { moveSectionBy, setPinned } from "./actions";
import { HandoffsPausedNote } from "./HandoffsPausedNote";
import { rowPath, rowKey, STATUS_TEXT, WAITING_ON_YOU } from "./model";
import { BADGE, RosterAvatar, useDotMotion } from "./parts";
import { RowMenuPopup } from "./RowMenu";
import { NoBotsPage } from "../bots/FirstBotOffer";
import { useOpenBotStart } from "../bots/OpenBotStarter";
import { SidebarGroup } from "@open-bots/bot-ui/components/sidebar";
import { RailRoster } from "./RailRow";
import { RowBody, ROW_ACTIVE, ROW_GAP, ROW_GRID, ROW_HEIGHT, ROW_IDLE, rowLoading, SurfaceMark } from "./RowBody";
import { rowLabel, rowTooltip, sameRow } from "./rowView";
import { RowSheet } from "./RowSheet";
import { usePreviewRequest, usePreviewScope } from "./previews";
import { useRoster, type Roster } from "./useRoster";
import { useSidebarQuery } from "../search/sidebarSearchState";
import { useRooms } from "../../lib/rooms";

export function RosterSection() {
  const { mode, sidebarForm, selection } = useShell();
  const roster = useRoster({ previews: true });
  usePreviewScope();
  // "Ready" = it has shown its Bots once: dots, badges and lines that appear after that animate
  // in; the ones on that first render don't (on reload the roster first renders "loading").
  const [ready, setReady] = useState(false);
  const loaded = roster.status === "ready" && roster.view.order.length > 0;
  useEffect(() => {
    if (loaded) setReady(true);
  }, [loaded]);
  // While the sidebar's search has a query, its results take the roster's place (features/search).
  const searching = useSidebarQuery() !== "";
  if (roster.status === "no-server") return null;
  // The rail: avatars only, whatever is typed in the hidden field (shell design §4).
  if (sidebarForm === "rail") return <RailRoster current={selection.kind === "bot" ? selection.slug : null} environmentId={roster.environmentId} view={roster.view} />;
  if (searching && mode !== "phone") return null;
  return mode === "phone" ? <PhoneHome ready={ready} roster={roster} /> : <DesktopRoster ready={ready} roster={roster} />;
}

/** T3's row FLIP on a list whose direct children are rows; runs when `orderKey` changes, never on mount. */
export function useRowMotion(orderKey: string) {
  const motion = useRef<ReturnType<typeof createSidebarListMotion> | null>(null);
  const attach = useCallback((node: HTMLDivElement | null) => {
    motion.current?.dispose();
    // T3 types the parent as a <ul>; it only reads its children and their offsets.
    motion.current = node === null ? null : createSidebarListMotion(node as unknown as HTMLUListElement);
    motion.current?.update(false);
  }, []);
  useLayoutEffect(() => {
    void orderKey;
    motion.current?.update(true);
  }, [orderKey]);
  return attach;
}

const orderKeyOf = (rows: ReadonlyArray<RosterRow>) => rows.map((row) => row.slug).join("\0");

/**
 * What the roster says in place of rows: the launcher token missing (or refused) with the way back,
 * or the listing failing. Nothing while the server is out of reach (the connection notice says it:
 * Home's page, the phone home's card), nothing for no Bots (Home's page; PhoneEmpty on a phone), and
 * "Loading Bots…" only on the phone home, which has no other page to show meanwhile.
 */
function RosterNote(props: { readonly roster: Roster; readonly phone?: boolean }) {
  const { status, error } = props.roster;
  const { health } = useActiveServer();
  const reachable = health.state === "connected" || health.state === "syncing" || health.state === "connecting";
  const text = props.phone ? "text-[15px]" : "text-[12.5px]";
  if (status === "no-control") {
    return (
      <div className={cn("px-2.5 py-1", props.phone && "px-3 py-3")} data-testid="roster-note">
        <p className={cn("text-muted-foreground", text)}>This browser can't see your Bots right now.</p>
        <Link className={cn("mt-0.5 inline-block text-strong underline decoration-border underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring", text, props.phone && "min-h-11 py-2.5")} data-testid="roster-connect-again" to="/connect">
          Connect this browser again
        </Link>
      </div>
    );
  }
  const line = !reachable
    ? null
    : status === "loading"
      ? props.phone
        ? "Loading Bots…"
        : null
      : status === "error"
        ? // Unreachable: the directory reads it again by itself (backoff, at once when back online).
          error === LAUNCHER_UNREACHABLE
          ? `${LAUNCHER_UNREACHABLE} Trying again…`
          : `Couldn't list Bots: ${error ?? "unknown error"}`
        : null;
  if (line === null) return null;
  return (
    <div className={cn("px-2.5 py-1", props.phone && "px-3 py-3")} data-testid="roster-note">
      <p className={cn("text-muted-foreground", text)}>{line}</p>
    </div>
  );
}

// ---- desktop / tablet ------------------------------------------------------------------------

export function DesktopRoster({ roster, ready }: { readonly roster: Roster; readonly ready: boolean }) {
  const { selection } = useShell();
  const { view } = roster;
  const hasRooms = useRooms().rooms.length > 0;
  const now = useMinute();
  // The touch action sheet (long-press a row), as on the phone home.
  const [sheetFor, setSheetFor] = useState<string | null>(null);
  const sheetRow = sheetFor === null ? null : (view.order.find((row) => row.slug === sheetFor) ?? null);
  // While the pointer is in the roster, unpinned rows keep the activity order they had when it
  // arrived (a row must not jump out from under a click); pins, sections and hides stay live.
  // The held reorder glides in when the pointer leaves.
  const [held, setHeld] = useState<ReadonlyMap<string, number> | null>(null);
  const hold = () => setHeld(new Map(view.order.map((row, index) => [row.slug, index] as const)));
  const rowsOf = (section: RosterSectionView) => {
    if (held === null) return section.rows;
    const live = new Map(section.rows.map((row, index) => [row.slug, index] as const));
    const rank = (row: RosterRow) => (row.pinned ? live.get(row.slug)! : (held.get(row.slug) ?? Number.MAX_SAFE_INTEGER));
    return section.rows.toSorted((a, b) => (a.pinned === b.pinned ? rank(a) - rank(b) : a.pinned ? -1 : 1));
  };
  if (view.sections.length === 0) {
    return (
      <div data-testid="roster">
        <RosterNote roster={roster} />
      </div>
    );
  }
  const current = selection.kind === "bot" ? selection.slug : null;
  // Headings once the sidebar holds more than one group: a section of the user's, or Rooms below.
  const headings = showsSectionHeadings(view, { rooms: hasRooms });
  return (
    <div data-roster-ready={ready || undefined} data-testid="roster" onPointerEnter={hold} onPointerLeave={() => setHeld(null)}>
      <HandoffsPausedNote />
      {view.sections.map((section, index) => (
        // Sections are data (the user's, an import's, the default): one group each, T3's SidebarGroup.
        <SidebarGroup className="p-0" data-section={section.title} data-testid="roster-section" key={section.id}>
          {headings ? <SectionHeading first={index === 0} last={index === view.sectionNames.length - 1} section={section} /> : null}
          <SectionRows current={current} environmentId={roster.environmentId} now={now} onLongPress={setSheetFor} rows={rowsOf(section)} sections={view.sectionNames} />
        </SidebarGroup>
      ))}
      <RowSheet onClose={() => setSheetFor(null)} row={sheetRow} sections={view.sectionNames} />
    </div>
  );
}

/** One section's rows, gliding to a new order (T3's FLIP: `relative` gives every row the same offset origin). */
function SectionRows(props: {
  readonly rows: ReadonlyArray<RosterRow>;
  readonly current: string | null;
  readonly sections: ReadonlyArray<string>;
  readonly environmentId: EnvironmentId | null;
  readonly now: number;
  readonly onLongPress: (slug: string) => void;
}) {
  const attach = useRowMotion(orderKeyOf(props.rows));
  return (
    <div className={cn("relative grid", ROW_GAP)} ref={attach}>
      {props.rows.map((row) => (
        <DesktopRow active={row.slug === props.current} environmentId={props.environmentId} key={row.slug} now={props.now} onLongPress={props.onLongPress} row={row} sections={props.sections} />
      ))}
    </div>
  );
}

function SectionHeading(props: { readonly section: RosterSectionView; readonly first: boolean; readonly last: boolean; readonly phone?: boolean }) {
  const { section } = props;
  const heading = (
    <SidebarSectionHeading first={props.first} phone={props.phone === true}>
      <span dir="auto">{section.title}</span>
    </SidebarSectionHeading>
  );
  // On a phone a long press is the rows' action sheet: the section order is the computer's sidebar's.
  if (section.name === null || props.phone) return heading;
  const name = section.name;
  return (
    <ContextMenu>
      <ContextMenuTrigger>{heading}</ContextMenuTrigger>
      <MenuPopup align="start" sideOffset={2}>
        <MenuItem disabled={props.first} onClick={() => moveSectionBy(name, -1)}>
          <ArrowUpIcon />
          Move section up
        </MenuItem>
        <MenuItem disabled={props.last} onClick={() => moveSectionBy(name, 1)}>
          <ArrowDownIcon />
          Move section down
        </MenuItem>
      </MenuPopup>
    </ContextMenu>
  );
}

/** A row's box while off screen: its real height, so the scrollbar never jumps as rows render. */
const ROW_CELL = { containIntrinsicSize: `auto ${ROW_HEIGHT}px` } as const;

/** The row's controls in tab-and-arrow order: its link, then Pin and More. */
const ROW_CONTROLS = "[data-row-control]";

interface DesktopRowProps {
  readonly row: RosterRow;
  readonly active: boolean;
  readonly sections: ReadonlyArray<string>;
  readonly environmentId: EnvironmentId | null;
  readonly now: number;
  readonly onLongPress: (slug: string) => void;
}

/** Every change rebuilds every row: a row draws again only when it reads differently (rowView `sameRow`). */
const sameDesktopRow = (a: DesktopRowProps, b: DesktopRowProps) =>
  a.active === b.active && a.now === b.now && a.environmentId === b.environmentId && a.onLongPress === b.onLongPress && a.sections.join("\0") === b.sections.join("\0") && sameRow(a.row, b.row);

const DesktopRow = memo(function DesktopRow(props: DesktopRowProps) {
  const { row, active } = props;
  const time = rowTime(row.activityAt, props.now);
  const previewRef = usePreviewRequest(props.environmentId, row);
  const press = useLongPress(() => props.onLongPress(row.slug), { touchOnly: true });
  const [menuOpen, setMenuOpen] = useState(false);
  const linkRef = useRef<HTMLAnchorElement>(null);
  // The row's tooltip says what the Bot can reach ("Can access: Gmail (read) · Slack (read)").
  const access = useBotAccess(row.slug);
  // One tab stop per row (QA-032): the buttons are reached with the arrows from the link.
  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    const controls = [...event.currentTarget.querySelectorAll<HTMLElement>(ROW_CONTROLS)];
    const at = controls.findIndex((control) => control === document.activeElement);
    if (at === -1) return;
    const action = rowKey(event, at, controls.length);
    if (action === null) return;
    event.preventDefault();
    event.stopPropagation();
    if ("menu" in action) setMenuOpen(true);
    else controls[action.focus]?.focus();
  };
  return (
    <ContextMenu>
      <ContextMenuTrigger
        // Off-screen rows skip layout and paint (T3's sidebar rows): forty Bots cost what the visible ten do.
        className="group/row relative touch-manipulation select-none [content-visibility:auto] [-webkit-touch-callout:none]"
        style={ROW_CELL}
        ref={previewRef as React.Ref<HTMLDivElement>}
        data-active={active || undefined}
        data-pinned={row.pinned || undefined}
        data-slug={row.slug}
        data-status={row.status}
        data-testid="roster-row"
        data-waiting-on-you={row.waitingOnYou || undefined}
        onKeyDown={onKeyDown}
        {...press}
      >
        <Link
          aria-current={active ? "page" : undefined}
          aria-keyshortcuts="Shift+F10"
          aria-label={rowLabel(row)}
          className={cn(
            // Grok's row in T3's colours (calm-ui §1.1): a big face, the name and one line, nothing
            // else at rest. The state is the badge on the face (named by the line and the label).
            ROW_GRID,
            "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:pe-11",
            active ? ROW_ACTIVE : ROW_IDLE,
          )}
          data-access={access?.state}
          data-row-control=""
          data-unread={row.unread || undefined}
          draggable={false}
          ref={linkRef}
          title={rowTooltip(row, time, access?.line ?? null)}
          to={rowPath(row)}
        >
          <RowBody row={row} time={time} />
        </Link>
        <span
          className={cn(
            // Pin and More show at the name line's end, at once (T3 #22303 #25251), over a fade of
            // the row's colour; nothing moves.
            "pointer-events-none absolute end-2 top-[7px] hidden h-6 items-center gap-0.5 rounded-e-md ps-4 group-hover/row:flex group-focus-within/row:flex group-has-[[data-popup-open]]/row:flex",
            "bg-linear-to-l from-70% to-transparent",
            active ? "from-row-active" : "from-row-hover",
            // Touch has no hover: "…" always shows, beside the dot (the link keeps room for it).
            "pointer-coarse:inset-y-0 pointer-coarse:end-1 pointer-coarse:top-0 pointer-coarse:flex pointer-coarse:h-auto pointer-coarse:bg-none pointer-coarse:ps-0",
          )}
        >
          <button
            aria-label={row.pinned ? `Unpin ${row.name}` : `Pin ${row.name}`}
            className="press pointer-events-auto grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-control hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:not-focus-visible:hidden"
            data-row-control=""
            data-testid="row-pin"
            onClick={() => void setPinned(row, !row.pinned)}
            tabIndex={-1}
            title={row.pinned ? "Unpin" : "Pin"}
            type="button"
          >
            {row.pinned ? <PinOffIcon className="size-3.5" /> : <PinIcon className="size-3.5" />}
          </button>
          <Menu onOpenChange={setMenuOpen} open={menuOpen}>
            <MenuTrigger
              aria-label={`More for ${row.name}`}
              className="pointer-events-auto relative grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-control hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none data-popup-open:bg-control data-popup-open:text-foreground pointer-coarse:size-9 pointer-coarse:after:absolute pointer-coarse:after:-inset-1"
              data-row-control=""
              data-testid="row-more"
              tabIndex={-1}
            >
              <EllipsisIcon className="size-3.5 pointer-coarse:size-4.5" />
            </MenuTrigger>
            <RowMenuPopup finalFocus={linkRef} row={row} sections={props.sections} />
          </Menu>
        </span>
      </ContextMenuTrigger>
      <RowMenuPopup context finalFocus={linkRef} row={row} sections={props.sections} />
    </ContextMenu>
  );
}, sameDesktopRow);

// ---- phone home ------------------------------------------------------------------------------

/** A clock that ticks each minute (T3's useNowMinute), so "7:42 AM" becomes "Yesterday" without a reload. */
export function useMinute(): number {
  // An ISO minute in UTC ("2026-10-29T06:17"): its epoch, to the minute.
  return Date.parse(`${useNowMinute()}:00.000Z`);
}

export function PhoneHome({ roster, ready }: { readonly roster: Roster; readonly ready: boolean }) {
  const { view } = roster;
  const now = useMinute();
  const [sheetFor, setSheetFor] = useState<string | null>(null);
  const sheetRow = sheetFor === null ? null : (view.order.find((row) => row.slug === sheetFor) ?? null);
  // The sidebar's sections, in its order and with its labels (one order on every device).
  const sections = useMemo(() => phoneSections(view), [view]);
  const headings = showsSectionHeadings(view);
  if (view.order.length === 0) return roster.status === "ready" ? <PhoneEmpty /> : <RosterNote phone roster={roster} />;
  return (
    <div className="-mx-2" data-roster-ready={ready || undefined} data-testid="roster">
      <HandoffsPausedNote phone />
      <div className="px-3 pt-3 empty:hidden">
        <ServerLinksBanner phone />
        <PhoneReadiness />
      </div>
      {/* The pins grid from two pins on: a lone pin is the list's first row (a single 112px tile
          above the list read as a bug: design review 12). */}
      {view.pinnedShown.length > 1 ? (
        <div className="grid grid-cols-3 gap-2 px-4 pt-[18px] pb-2.5" data-testid="roster-pins">
          {view.pinnedShown.map((row) => (
            <PinTile key={row.slug} onActions={() => setSheetFor(row.slug)} row={row} />
          ))}
          {view.pinnedMore ? <PinsMoreTile more={view.pinnedMore} /> : null}
        </div>
      ) : null}
      <div data-testid="roster-list">
        {sections.map((section, index) => (
          <div data-section={section.title} data-testid="roster-section" key={section.id}>
            {headings ? <SectionHeading first={index === 0 && view.pinnedShown.length < 2} last={index === sections.length - 1} phone section={section} /> : null}
            <PhoneSectionRows environmentId={roster.environmentId} now={now} onActions={setSheetFor} rows={section.rows} />
          </div>
        ))}
      </div>
      <RowSheet onClose={() => setSheetFor(null)} row={sheetRow} sections={view.sectionNames} />
    </div>
  );
}

/** One section's rows on the phone home, gliding to a new order (T3's FLIP, as SectionRows). */
function PhoneSectionRows(props: { readonly rows: ReadonlyArray<RosterRow>; readonly now: number; readonly onActions: (slug: string) => void; readonly environmentId: EnvironmentId | null }) {
  const attach = useRowMotion(orderKeyOf(props.rows));
  return (
    <div className="relative flex flex-col" ref={attach}>
      {props.rows.map((row) => (
        <PhoneRow environmentId={props.environmentId} key={row.slug} now={props.now} onActions={props.onActions} row={row} />
      ))}
    </div>
  );
}

/**
 * Whether Bots can run here yet, on the phone home (phones show the roster at "/", not the desktop
 * Home's banner): the setup wizard's next step, to /welcome; with Bots too (QA v0.4 B9: a red sandbox
 * showed nothing there). Nothing while all is well.
 */
function PhoneReadiness() {
  const { environment, health, report } = useReadiness();
  if (environment === null || health.state !== "connected" || report.ready) return null;
  return (
    // A quiet row, not a card (design review 13).
    <Link
      className="flex min-h-11 min-w-0 items-center gap-2.5 rounded-xl px-2 text-sm text-muted-foreground active:bg-row-hover"
      data-testid="roster-readiness"
      to="/welcome"
    >
      <StatusGlyph status={report.blocked.some((item) => item.status === "error") ? "error" : "todo"} />
      <span className="min-w-0 flex-1 truncate">
        <span className="font-medium text-foreground">Finish setting up</span> · {setupNextLine(report)}
      </span>
      <ChevronRightIcon className="size-4 shrink-0 text-faint" />
    </Link>
  );
}

/**
 * The phone home with no Bots (QA-013): phones show the roster at "/", not the desktop Home, so
 * this is Home's page: whether Bots can run here yet (the wizard's next step), then Home's one
 * empty page (bots NoBotsPage), or OpenBot being made.
 */
function PhoneEmpty() {
  const openBot = useOpenBotStart();
  return (
    <div className="grid gap-4 px-1 pt-4" data-testid="roster-empty">
      <ServerLinksBanner phone />
      <PhoneReadiness />
      {openBot.due ? (
        <EmptyState data-empty="openbot" line={<span className="inline-flex items-center gap-2 text-muted-foreground"><Spinner className="size-4" /> Setting up OpenBot…</span>} />
      ) : (
        <NoBotsPage />
      )}
    </div>
  );
}

/** A pin tile's cell (Fable's pins decision): the avatar, then two caption lines. */
const PIN_TILE =
  "flex min-w-0 touch-manipulation flex-col items-center gap-2 rounded-2xl py-1 select-none [-webkit-touch-callout:none] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

/**
 * A pinned Bot on the phone home. The caption's first line is always its name (the only place a
 * pin says who it is; bold while unread, never in a status colour); the second its status word,
 * its line kept even when empty so the grid never shifts. The badge carries the state.
 */
function PinTile(props: { readonly row: RosterRow; readonly onActions: () => void }) {
  const { row } = props;
  const press = useLongPress(props.onActions);
  const status = STATUS_TEXT[row.status];
  return (
    <Link
      aria-label={[row.name, status ? status.toLowerCase() : null, row.waitingOnYou ? WAITING_ON_YOU : null].filter(Boolean).join(", ")}
      // press-hold: shrinks slowly while held, the cue that a long press opens the actions.
      className={cn(PIN_TILE, "press-hold")}
      data-slug={row.slug}
      data-status={row.status}
      data-testid="roster-pin"
      draggable={false}
      to={rowPath(row)}
      {...press}
    >
      {/* A tile pinned after load arrives (on the avatar: the Link carries press-hold). */}
      <RosterAvatar
        badge="pin"
        className="transition-[opacity,scale] duration-(--duration-enter) ease-out motion-reduce:transition-opacity in-data-[roster-ready]:starting:scale-(--motion-press-deep) in-data-[roster-ready]:starting:opacity-0"
        fluid
        row={row}
        size={100}
      />
      {/* The name only (Grok): the badge carries the state, the label names it. */}
      <span className={cn("max-w-full truncate text-[15px] text-strong", row.unread ? "font-semibold" : "font-medium")} data-testid="roster-pin-name" dir="auto">
        {row.name}
      </span>
    </Link>
  );
}

/**
 * The sixth cell when more Bots are pinned than the grid holds: the next four avatars in a 2×2
 * cluster and "+N", to /bots/pinned. A hidden pin that waits on you or failed badges it, so the
 * home still shows it.
 */
function PinsMoreTile(props: { readonly more: RosterPinsMore }) {
  const { more } = props;
  const tone = more.status ? BADGE[more.status] : null;
  const badgeMotion = useDotMotion(tone);
  const label = `${more.count} more pinned Bots${more.status ? `, one ${STATUS_TEXT[more.status].toLowerCase()}` : ""}`;
  return (
    <Link aria-label={label} className={cn(PIN_TILE, "press")} data-status={more.status ?? undefined} data-testid="roster-pins-more" draggable={false} to="/bots/pinned">
      <span className="relative grid aspect-square w-[min(100px,100%)] grid-cols-2 place-content-center place-items-center gap-1 rounded-2xl bg-control p-[12%]">
        {more.rows.slice(0, 4).map((row) => (
          <BotAvatar className="h-auto w-full max-w-9" color={row.avatar?.color ?? null} key={row.slug} shape={row.avatar?.shape ?? null} size={36} />
        ))}
        <span
          aria-hidden="true"
          className={cn("absolute end-1.5 bottom-1.5 block size-4 rounded-full shadow-[0_0_0_3px_var(--canvas)]", badgeMotion)}
          data-badge={more.status ?? undefined}
        />
      </span>
      <span className="flex max-w-full flex-col items-center">
        <span className="text-[15px] font-medium text-muted-foreground">+{more.count}</span>
        <span className="min-h-[1.5em] text-[13px]" />
      </span>
    </Link>
  );
}

interface PhoneRowProps {
  readonly row: RosterRow;
  readonly now: number;
  readonly onActions: (slug: string) => void;
  readonly environmentId: EnvironmentId | null;
}

const samePhoneRow = (a: PhoneRowProps, b: PhoneRowProps) => a.now === b.now && a.environmentId === b.environmentId && a.onActions === b.onActions && sameRow(a.row, b.row);

export const PhoneRow = memo(function PhoneRow(props: PhoneRowProps) {
  const { row } = props;
  const time = rowTime(row.activityAt, props.now);
  const previewRef = usePreviewRequest(props.environmentId, row);
  const press = useLongPress(() => props.onActions(row.slug));
  return (
    <Link
      aria-label={time ? `${rowLabel(row)}, ${time}` : rowLabel(row)}
      className="grid w-full touch-manipulation grid-cols-[48px_minmax(0,1fr)] items-center gap-3.5 px-5 py-2.5 text-start select-none [-webkit-touch-callout:none] active:bg-row-hover focus-visible:bg-row-hover focus-visible:outline-none"
      data-slug={row.slug}
      data-status={row.status}
      data-testid="roster-row"
      data-unread={row.unread || undefined}
      data-waiting-on-you={row.waitingOnYou || undefined}
      draggable={false}
      ref={previewRef as React.Ref<HTMLAnchorElement>}
      to={rowPath(row)}
      {...press}
    >
      <RosterAvatar badge="list" className="mx-px" row={row} size={46} />
      <span className="min-w-0">
        {/* The name, its time on the right, and one line (Grok; shell design §8): no tag or word;
            every name one weight and colour, unread shows in its time and line. */}
        <span className="flex min-w-0 items-center gap-1 text-[16px] leading-normal">
          {rowLoading(row) ? (
            // Its name is on its way: a quiet bar in the name's place, never the slug.
            <span aria-hidden="true" className="my-[6px] block h-3 w-[40%] rounded-full bg-control" data-testid="roster-row-loading" />
          ) : (
            <span className="min-w-0 truncate font-normal text-strong" data-testid="roster-name" dir="auto">
              {row.name}
            </span>
          )}
          <SurfaceMark slug={row.slug} />
          <time className={cn("ms-auto shrink-0 ps-2 text-[13px] whitespace-nowrap tabular-nums", row.unread ? "text-strong" : "text-faint")} data-testid="roster-time">
            {time}
          </time>
        </span>
        <span
          className={cn(
            "mt-px block min-h-[1.5em] truncate text-[14.5px] leading-normal transition-opacity duration-(--duration-enter) ease-out",
            row.unread ? "text-foreground" : "text-muted-foreground",
            !row.statusLine && "opacity-0",
          )}
          data-testid="roster-status-line"
          dir="auto"
        >
          {row.statusLine}
        </span>
      </span>
    </Link>
  );
}, samePhoneRow);
