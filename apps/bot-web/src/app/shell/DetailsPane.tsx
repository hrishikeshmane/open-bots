import { useCallback, useState } from "react";

import type { DetailsSection } from "../registry/types";
import { DetailsAttentionContext, DetailsAttentionState } from "../../features/details/fold";
import { registry } from "../../features";
import type { ShellSelection } from "./selection";
import { useShell } from "./ShellContext";

/**
 * The Bot panel (shell design §5): right column on desktop, T3's sheet on tablets, a bottom sheet
 * on phones. Every registered details section whose `when` matches the selection (a Bot's: the Bot
 * panel, features/details/BotPanel.tsx; a room's: features/rooms RoomPanelSection), 20px apart. What the Bot *is* lives in
 * its settings (features/bots/BotSettingsPage.tsx), the panel's last row. Sections report what
 * needs you (features/details/fold); the Needs you row says it.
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
