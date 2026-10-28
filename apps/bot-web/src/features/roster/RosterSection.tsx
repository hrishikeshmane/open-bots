/**
 * The roster in the sidebar's main slot (docs/hld/mockup.html):
 *   desktop/tablet  sections (Daily / Projects / …, then "Bots"; headings once the user made one,
 *                   shown while the pointer is in the sidebar), rows with a big face (its badge
 *                   carries the state), the name and one line (docs/design/calm-ui.md §1.1: no
 *                   word, time, tag or dot at rest); right-click or the hover "…" for row actions. Each
 *                   row is one tab stop: ←/→ reach its Pin and More buttons, Shift+F10 or the
 *                   context-menu key opens the actions. On a touch screen (pointer: coarse) the
 *                   "…" always shows and a long-press opens the action sheet
 *   phone (home)    pinned Bots as big avatars with badges, then every other Bot by recency, a
 *                   face, the name and one line; long-press opens the action sheet
 *
 * Motion (docs/design/motion/PLANS/005): rows glide to a new order with T3's own FLIP (bot-ui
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
import { rowTime, showsSectionHeadings, type RosterPinsMore, type RosterRow, type RosterSectionView } from "@open-bots/bot-kit/roster";
import { BotAvatar } from "@open-bots/bot-ui/avatar/BotAvatar";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { ContextMenu, ContextMenuTrigger } from "@open-bots/bot-ui/components/context-menu";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@open-bots/bot-ui/components/menu";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { Button } from "@open-bots/bot-ui/components/button";
import { ArrowDownIcon, ArrowUpIcon, ChevronRightIcon, EllipsisIcon, PinIcon, PinOffIcon, PlusIcon, StarIcon } from "lucide-react";
import { createSidebarListMotion } from "@open-bots/bot-ui/lib/Sidebar.motion";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";

import { SidebarSectionHeading } from "../../app/shell/Sidebar";
import { useShell } from "../../app/shell/ShellContext";
import { LAUNCHER_UNREACHABLE } from "../../lib/bots";
import { useBotAccess } from "../../lib/connectors";
import { useLongPress } from "../../lib/hold";
import { useOnline } from "../connection/health";
import { StatusGlyph } from "../connection/ui";
import { setupNextLine } from "../onboarding/readinessText";
import { useReadiness } from "../onboarding/useReadiness";
import { moveSectionBy, setPinned } from "./actions";
import { HandoffsPausedNote } from "./HandoffsPausedNote";
import { botPath, rowKey, STATUS_TEXT, WAITING_ON_YOU } from "./model";
import { BADGE, dotMotion, RosterAvatar } from "./parts";
import { RowMenuPopup } from "./RowMenu";
import { TemplateTiles } from "../bots/TemplateTiles";
import { RowSheet } from "./RowSheet";
import { usePreviewRequest, usePreviewScope } from "./previews";
import { useRoster, type Roster } from "./useRoster";
import { SURFACE_NAMES } from "../channels/copy";
import { boundSurfacesOf, useChannels } from "../channels/store";
import { SURFACE_ICONS } from "../channels/surfaceIcon";

export function RosterSection() {
  const { mode } = useShell();
  const roster = useRoster({ previews: true });
  usePreviewScope();
  // "Ready" = it has shown its Bots once: dots, badges and lines that appear after that animate
  // in; the ones on that first render don't (on reload the roster first renders "loading").
  const [ready, setReady] = useState(false);
  const loaded = roster.status === "ready" && roster.view.order.length > 0;
  useEffect(() => {
    if (loaded) setReady(true);
  }, [loaded]);
  if (roster.status === "no-server") return null;
  return mode === "phone" ? <PhoneHome ready={ready} roster={roster} /> : <DesktopRoster ready={ready} roster={roster} />;
}

/** T3's row FLIP on a list whose direct children are rows; runs when `orderKey` changes, never on mount. */
function useRowMotion(orderKey: string) {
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

function RosterNote(props: { readonly roster: Roster; readonly phone?: boolean }) {
  const { status, error } = props.roster;
  const online = useOnline();
  const text =
    status === "loading"
      ? "Loading Bots…"
      : status === "no-control"
        ? "This browser has no launcher token for this server. Pair again to see your Bots."
        : status === "error"
          ? // Unreachable: the directory reads it again by itself (backoff, at once when back online).
            error === LAUNCHER_UNREACHABLE
            ? online
              ? `${LAUNCHER_UNREACHABLE} Trying again…`
              : "Your Bots show again when you're back online."
            : `Couldn't list Bots: ${error ?? "unknown error"}`
          : null;
  return (
    <div className={cn("px-2.5 py-1", props.phone && "px-3 py-3")} data-testid="roster-note">
      {text ? (
        <p className={cn("text-muted-foreground", props.phone ? "text-[15px]" : "text-[12.5px]")}>{text}</p>
      ) : (
        <p className={cn("text-muted-foreground", props.phone ? "text-[15px]" : "text-[12.5px]")}>
          No Bots yet.{" "}
          <Link className="font-medium text-foreground underline-offset-4 hover:underline" to="/bots/new">
            Create one
          </Link>
        </p>
      )}
    </div>
  );
}

// ---- desktop / tablet ------------------------------------------------------------------------

function DesktopRoster({ roster, ready }: { readonly roster: Roster; readonly ready: boolean }) {
  const { selection } = useShell();
  const { view } = roster;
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
  // Headings only once the user made a section (simplify-v04 change 4).
  const headings = showsSectionHeadings(view);
  // A hairline means "another group" only once there are two named groups to tell apart (one
  // section beside the rest reads as noise: design review 14).
  const lines = view.sections.filter((section) => section.name !== null).length >= 2;
  return (
    <div data-roster-ready={ready || undefined} data-testid="roster" onPointerEnter={hold} onPointerLeave={() => setHeld(null)}>
      <HandoffsPausedNote />
      {view.sections.map((section, index) => (
        // Mockup `.section { margin-top: 18px }` between sections.
        // Groups split by a hairline at rest (the section's name is its tooltip).
        <div className="mt-1 first:mt-0" data-section={section.title} data-testid="roster-section" key={section.id}>
          {headings ? <SectionHeading first={index === 0} last={index === view.sectionNames.length - 1} line={lines && index > 0} section={section} /> : null}
          <SectionRows current={current} environmentId={roster.environmentId} now={now} onLongPress={setSheetFor} rows={rowsOf(section)} sections={view.sectionNames} />
        </div>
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
    <div className="relative grid gap-0.5" ref={attach}>
      {props.rows.map((row) => (
        <DesktopRow
          active={row.slug === props.current}
          environmentId={props.environmentId}
          key={row.slug}
          now={props.now}
          onLongPress={() => props.onLongPress(row.slug)}
          row={row}
          sections={props.sections}
        />
      ))}
    </div>
  );
}

function SectionHeading(props: { readonly section: RosterSectionView; readonly first: boolean; readonly last: boolean; readonly line: boolean }) {
  const { section } = props;
  const heading = (
    <SidebarSectionHeading first={!props.line} quiet title={section.title}>
      <span dir="auto">{section.title}</span>
    </SidebarSectionHeading>
  );
  if (section.name === null) return heading;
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

/** The row's controls in tab-and-arrow order: its link, then Pin and More. */
const ROW_CONTROLS = "[data-row-control]";

function DesktopRow(props: {
  readonly row: RosterRow;
  readonly active: boolean;
  readonly sections: ReadonlyArray<string>;
  readonly environmentId: EnvironmentId | null;
  readonly now: number;
  readonly onLongPress: () => void;
}) {
  const { row, active } = props;
  const time = rowTime(row.activityAt, props.now);
  const previewRef = usePreviewRequest(props.environmentId, row);
  const press = useLongPress(props.onLongPress, { touchOnly: true });
  const [menuOpen, setMenuOpen] = useState(false);
  const linkRef = useRef<HTMLAnchorElement>(null);
  const status = STATUS_TEXT[row.status];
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
        className="group/row relative touch-manipulation select-none [-webkit-touch-callout:none]"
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
          aria-label={`${[row.name, row.primary ? "primary" : null, row.label, status.toLowerCase(), row.waitingOnYou ? WAITING_ON_YOU : null].filter(Boolean).join(", ")}: ${row.statusLine}`}
          className={cn(
            // Grok's row in T3's colours (calm-ui §1.1): a big face, the name and one line, nothing
            // else at rest. The state is the badge on the face (named by the line and the label).
            "grid w-full grid-cols-[36px_minmax(0,1fr)] items-center gap-3 rounded-xl px-2.5 py-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:pe-11",
            active ? "bg-row-active shadow-row" : "hover:bg-row-hover",
          )}
          data-access={access?.state}
          data-row-control=""
          data-unread={row.unread || undefined}
          draggable={false}
          ref={linkRef}
          title={[row.name, row.statusWord, row.waitingOnYou ? WAITING_ON_YOU : null, row.label, time, access?.line].filter(Boolean).join(" · ")}
          to={botPath(row.slug)}
        >
          <RosterAvatar badge="list" row={row} size={36} />
          <span className="min-w-0">
            <span className={cn("flex min-w-0 items-center gap-1 text-[14px] leading-normal text-strong", row.unread ? "font-semibold" : "font-medium")} dir="auto">
              <span className="min-w-0 truncate">{row.name}</span>
              <PrimaryStar primary={row.primary} />
              <SurfaceMark slug={row.slug} />
            </span>
            {/* min-h: a line still loading keeps the row's height. Unread reads in the full colour. */}
            <span
              // A line that fills late (a preview arriving) fades in; later text swaps in place.
              className={cn(
                "block min-h-[1.5em] min-w-0 truncate text-[13px] leading-normal transition-opacity duration-(--duration-enter) ease-out",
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
        <span
          className={cn(
            "pointer-events-none absolute inset-y-0 end-1 hidden items-center gap-0.5 rounded-e-[10px] ps-5 group-hover/row:flex group-focus-within/row:flex group-has-[[data-popup-open]]/row:flex",
            "bg-linear-to-l from-65% to-transparent",
            active ? "from-row-active" : "from-row-hover",
            // Touch has no hover: "…" always shows, beside the dot (the link keeps room for it).
            "pointer-coarse:flex pointer-coarse:bg-none pointer-coarse:ps-0",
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
}

/** The channels this Bot's DM talks through (§5.2: "the roster row shows the bound surface"): a quiet mark each by its name. */
function SurfaceMark(props: { readonly slug: string }) {
  // Read only: Settings and the chats keep the list fresh; the roster never polls for it.
  return boundSurfacesOf(useChannels(null), props.slug).map((surface) => {
    const Icon = SURFACE_ICONS[surface];
    return <Icon aria-label={`Talks in ${SURFACE_NAMES[surface]}`} className="size-3 shrink-0 text-faint" data-surface={surface} data-testid="roster-surface" key={surface} role="img" />;
  });
}

/** The primary Bot's star by its name: T3's favourite star (ModelListRow.tsx), filled. */
function PrimaryStar(props: { readonly primary: boolean }) {
  return props.primary ? <StarIcon aria-hidden="true" className="size-3 shrink-0 fill-current text-warning" data-testid="roster-primary-star" /> : null;
}

// ---- phone home ------------------------------------------------------------------------------

/** A clock that ticks each minute, so "7:42 AM" becomes "Yesterday" without a reload. */
export function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function PhoneHome({ roster, ready }: { readonly roster: Roster; readonly ready: boolean }) {
  const { view } = roster;
  const now = useMinute();
  const [sheetFor, setSheetFor] = useState<string | null>(null);
  const sheetRow = sheetFor === null ? null : (view.order.find((row) => row.slug === sheetFor) ?? null);
  const listRows = view.pinnedShown.length === 1 ? [...view.pinnedShown, ...view.recent] : view.recent;
  const recentMotion = useRowMotion(orderKeyOf(listRows));
  if (view.order.length === 0) return roster.status === "ready" ? <PhoneEmpty /> : <RosterNote phone roster={roster} />;
  return (
    <div className="-mx-2" data-roster-ready={ready || undefined} data-testid="roster">
      <HandoffsPausedNote phone />
      <div className="px-3 pt-3 empty:hidden">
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
      <div className="relative flex flex-col" data-testid="roster-list" ref={recentMotion}>
        {listRows.map((row) => (
          <PhoneRow environmentId={roster.environmentId} key={row.slug} now={now} onActions={() => setSheetFor(row.slug)} row={row} />
        ))}
      </div>
      <RowSheet onClose={() => setSheetFor(null)} row={sheetRow} sections={view.sectionNames} />
    </div>
  );
}

/** Connected, and something keeps Bots from running here. */
function useUnready(): boolean {
  const { environment, health, report } = useReadiness();
  return environment !== null && health.state === "connected" && !report.ready;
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
 * this carries what Home says: whether Bots can run here yet (the wizard's next step, to
 * /welcome), and a full-size "Create a Bot".
 */
function PhoneEmpty() {
  const unready = useUnready();
  return (
    <div className="grid gap-4 px-1 pt-4" data-testid="roster-empty">
      <PhoneReadiness />
      {unready ? (
        <div className="flex flex-col items-center px-4 py-8 text-center">
          <p className="text-[17px] font-semibold text-strong">No Bots yet</p>
          <p className="mt-1 max-w-xs text-[15px] text-muted-foreground">A Bot is a teammate with its own chat, memory and routines.</p>
          <Button className="mt-5 h-11 px-5 text-[15px]" data-testid="roster-create" render={<Link to="/bots/new" />}>
            <PlusIcon />
            Create a Bot
          </Button>
        </div>
      ) : (
        // Bots can run: the templates straight away, one tap each (simplify-v04 §4).
        <div className="grid gap-3 px-1 pt-2">
          <div className="px-1">
            <p className="text-[17px] font-semibold text-strong">No Bots yet</p>
            <p className="text-[15px] text-muted-foreground">Pick one to start. One tap creates it and opens its chat.</p>
          </div>
          <TemplateTiles compact />
        </div>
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
      to={botPath(row.slug)}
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
  const label = `${more.count} more pinned Bots${more.status ? `, one ${STATUS_TEXT[more.status].toLowerCase()}` : ""}`;
  return (
    <Link aria-label={label} className={cn(PIN_TILE, "press")} data-status={more.status ?? undefined} data-testid="roster-pins-more" draggable={false} to="/bots/pinned">
      <span className="relative grid aspect-square w-[min(100px,100%)] grid-cols-2 place-content-center place-items-center gap-1 rounded-2xl bg-control p-[12%]">
        {more.rows.slice(0, 4).map((row) => (
          <BotAvatar className="h-auto w-full max-w-9" color={row.avatar?.color ?? null} key={row.slug} shape={row.avatar?.shape ?? null} size={36} />
        ))}
        <span
          aria-hidden="true"
          className={cn("absolute end-1.5 bottom-1.5 block size-4 rounded-full shadow-[0_0_0_3px_var(--canvas)]", dotMotion(tone))}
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

export function PhoneRow(props: { readonly row: RosterRow; readonly now: number; readonly onActions: () => void; readonly environmentId: EnvironmentId | null }) {
  const { row } = props;
  const previewRef = usePreviewRequest(props.environmentId, row);
  const press = useLongPress(props.onActions);
  const status = STATUS_TEXT[row.status];
  return (
    <Link
      aria-label={[row.name, row.primary ? "primary" : null, row.label, status.toLowerCase(), row.waitingOnYou ? WAITING_ON_YOU : null, row.statusLine].filter(Boolean).join(", ")}
      className="grid w-full touch-manipulation grid-cols-[48px_minmax(0,1fr)] items-center gap-3.5 px-5 py-2.5 text-start select-none [-webkit-touch-callout:none] active:bg-row-hover focus-visible:bg-row-hover focus-visible:outline-none"
      data-slug={row.slug}
      data-status={row.status}
      data-testid="roster-row"
      data-unread={row.unread || undefined}
      data-waiting-on-you={row.waitingOnYou || undefined}
      draggable={false}
      ref={previewRef as React.Ref<HTMLAnchorElement>}
      to={botPath(row.slug)}
      {...press}
    >
      <RosterAvatar badge="list" className="mx-px" row={row} size={46} />
      <span className="min-w-0">
        {/* The name and one line (Grok): no tag, time, word or dot; unread reads bold. */}
        <span className={cn("flex min-w-0 items-center gap-1 text-[16px] leading-normal text-strong", row.unread ? "font-semibold" : "font-medium")} dir="auto">
          <span className="min-w-0 truncate">{row.name}</span>
          <PrimaryStar primary={row.primary} />
          <SurfaceMark slug={row.slug} />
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
}
