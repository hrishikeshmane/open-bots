import { ChevronLeftIcon } from "lucide-react";
import { useCallback, useState } from "react";

import type { DetailsSection } from "../registry/types";
import { DetailsAttentionContext, DetailsAttentionState } from "../../features/details/fold";
import { PanelShare } from "../../features/details/mounts";
import { leavePanel, setPanelPlace, usePanelPlace } from "../../features/details/panelNav";
import { PANEL_PAGE_TITLES } from "../../features/details/panelPages";
import { registry } from "../../features";
import { botName, useBotRecord } from "../../lib/bots";
import type { ShellSelection } from "./selection";
import { useShell } from "./ShellContext";

/**
 * The Bot panel (shell design §4): right column on desktop, T3's sheet on tablets, a bottom sheet
 * on phones. Every registered details section whose `when` matches the selection (a Bot's: the Bot
 * panel, features/details/BotPanel.tsx; a room's: features/rooms RoomPanelSection), 20px apart.
 * Everything about a Bot is in its panel: its settings are the Advanced tab's rows, each opening a
 * sub-page. Sections report what needs you (features/details/fold); the Waiting for you row says it.
 * The frame's header row (app/shell/AppShell) holds `DetailsPanelLead` (Back and the sub-page's
 * title) and `DetailsPanelTools` (Share) beside its close.
 */
export function DetailsPane() {
  const { selection } = useShell();
  const sections = registry.details.filter((section) => !section.when || section.when(selection));
  // What the sections say needs you (./fold): the Needs you row reads it.
  const [attention, setAttention] = useState<Readonly<Record<string, string>>>({});
  const report = useCallback((id: string, label: string | null) => {
    setAttention((current) => {
      if ((current[id] ?? null) === label) return current;
      const next = { ...current };
      if (label === null) delete next[id];
      else next[id] = label;
      return next;
    });
  }, []);
  return (
    <DetailsAttentionContext value={report}>
    <DetailsAttentionState value={attention}>
    <div className="flex h-full min-h-0 flex-col overflow-y-auto overscroll-contain px-3 pt-2 pb-6 max-md:pt-1 max-md:pb-7" data-testid="details-pane">
      {sections.length === 0 ? (
        <p className="px-1 py-8 text-center text-sm text-muted-foreground">Nothing to show here yet.</p>
      ) : (
        <div className="flex flex-col gap-5">
          {sections.map((section) => (
            <SectionSlot key={section.id} section={section} selection={selection} />
          ))}
        </div>
      )}
    </div>
    </DetailsAttentionState>
    </DetailsAttentionContext>
  );
}

/** One registered section (`data-section`: its id). */
function SectionSlot(props: { readonly section: DetailsSection; readonly selection: ShellSelection }) {
  const { section } = props;
  return (
    <section aria-label={section.bare ? section.title : undefined} className="scroll-mt-4 empty:hidden" data-section={section.id}>
      {section.bare ? null : <h2 className="flex min-h-7 items-center px-3 text-sm font-normal text-foreground/70 sm:px-4">{section.title}</h2>}
      <section.component selection={props.selection} variant="panel" />
    </section>
  );
}

/** The header row's start: on a Bot's sub-page, Back and the page's title; else nothing. */
export function DetailsPanelLead() {
  const { selection } = useShell();
  const slug = selection.kind === "bot" ? selection.slug : "";
  const place = usePanelPlace(slug);
  if (selection.kind !== "bot" || place.page === null) return <span />;
  const back = () => leavePanel(() => setPanelPlace({ ...place, page: null }));
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <button
        aria-label="Back"
        className="press grid size-9 shrink-0 place-items-center rounded-full bg-pill text-foreground outline-none hover:bg-pill-hover focus-visible:ring-2 focus-visible:ring-ring max-md:size-11"
        data-testid="panel-back"
        onClick={back}
        // Esc on Back steps back too (the frame would close the panel).
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          back();
        }}
        type="button"
      >
        <ChevronLeftIcon aria-hidden="true" className="size-4 rtl:-scale-x-100" />
      </button>
      {/* Centred over the panel: Back on one side, the close (as wide) on the other. */}
      <h2 className="min-w-0 flex-1 truncate text-center text-[15px] font-semibold text-strong" data-testid="panel-page-title">
        {PANEL_PAGE_TITLES[place.page]}
      </h2>
    </span>
  );
}

/** The header row's tools before its close: Share on a Bot's panel (not on a sub-page). */
export function DetailsPanelTools() {
  const { selection } = useShell();
  const slug = selection.kind === "bot" ? selection.slug : "";
  const place = usePanelPlace(slug);
  const { record } = useBotRecord(slug);
  if (selection.kind !== "bot" || place.page !== null) return null;
  return <PanelShare name={botName(record, slug)} slug={slug} />;
}
