import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@open-bots/bot-ui/components/collapsible";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { ChevronRightIcon, TriangleAlertIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import type { DetailsSection } from "../registry/types";
import { registry } from "../../features";
import { DetailsAttentionContext } from "../../features/details/fold";
import { onDetailsReveal } from "../../lib/connectors";
import type { ShellSelection } from "./selection";
import { useShell } from "./ShellContext";

/** Always open: who the Bot is (with "Asks first" and what it can reach) and its chats. The rest folds under More. */
const OPEN_SECTIONS: ReadonlySet<string> = new Set(["details.identity", "details.chats"]);

const selectionKey = (selection: ShellSelection) => (selection.kind === "bot" || selection.kind === "room" ? `${selection.kind}:${selection.slug}` : selection.kind === "thread" ? `thread:${selection.threadId}` : "none");

/**
 * Right column on desktop, drawer on tablet, bottom sheet on phones. Shows every registered
 * details section whose `when` matches the selection, on T3's settings rhythm (`SettingsSection`
 * blocks, 24px apart): Profile and Chats open, the rest under one "More" fold (`MoreFold`).
 */
export function DetailsPane() {
  const { selection } = useShell();
  const sections = registry.details.filter((section) => !section.when || section.when(selection));
  const open = sections.filter((section) => OPEN_SECTIONS.has(section.id));
  const folded = sections.filter((section) => !OPEN_SECTIONS.has(section.id));
  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto overscroll-contain px-3 pt-5 pb-6 max-md:pt-4 max-md:pb-7" data-testid="details-pane">
      {sections.length === 0 ? (
        <p className="px-1 py-8 text-center text-sm text-muted-foreground">Nothing to show here yet.</p>
      ) : (
        <div className="flex flex-col gap-6">
          {open.map((section) => (
            <SectionSlot key={section.id} section={section} selection={selection} />
          ))}
          {folded.length > 0 ? <MoreFold key={selectionKey(selection)} sections={folded} selection={selection} /> : null}
        </div>
      )}
    </div>
  );
}

/** One registered section: `data-section` is what `revealDetailsSection` (lib/connectors) finds. */
function SectionSlot(props: { readonly section: DetailsSection; readonly selection: ShellSelection }) {
  const { section } = props;
  return (
    <section aria-label={section.bare ? section.title : undefined} className="scroll-mt-4 empty:hidden" data-section={section.id}>
      {section.bare ? null : <h2 className="flex min-h-7 items-center px-3 text-sm font-normal text-foreground/70 sm:px-4">{section.title}</h2>}
      <section.component selection={props.selection} />
    </section>
  );
}

/**
 * T3's `FoldedSettingsSection` with its header outside (a section title that folds), its panel
 * kept mounted so the sections under it can say what needs you while it is closed. It opens when
 * something comes to need you (the line names it while closed), and when a section under it is
 * targeted: `revealDetailsSection` (lib/connectors) names the section it brings into view
 * (`onDetailsReveal`), and the fold opens for one of its own before the reveal scrolls to it.
 */
function MoreFold(props: { readonly sections: ReadonlyArray<DetailsSection>; readonly selection: ShellSelection }) {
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
  const order = useMemo(() => new Map(props.sections.map((section, index) => [section.id, index])), [props.sections]);
  const needs = Object.keys(attention)
    .sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))
    .map((id) => attention[id]!);
  const [open, setOpen] = useState(false);
  // Opens once each time something comes to need you; closing it again is the owner's choice (the line still names it).
  const [openedForAttention, setOpenedForAttention] = useState(false);
  if (needs.length > 0 && !openedForAttention) {
    setOpenedForAttention(true);
    if (!open) setOpen(true);
  } else if (needs.length === 0 && openedForAttention) setOpenedForAttention(false);
  // A reveal of one of these sections (the chat pill's shield: Rules or Apps) opens the fold.
  const ids = useMemo(() => new Set(props.sections.map((section) => section.id)), [props.sections]);
  useEffect(() => onDetailsReveal((sectionId) => (ids.has(sectionId) ? setOpen(true) : undefined)), [ids]);
  const summary = needs.length === 0 ? null : `${listOf(needs)} need you`;
  return (
    <DetailsAttentionContext.Provider value={report}>
      <section aria-labelledby="details-more-title" className="outline-none" data-attention={needs.length > 0 || undefined} data-open={open || undefined} data-testid="details-more">
        <Collapsible onOpenChange={setOpen} open={open}>
          <div className="relative flex min-h-7 items-center gap-2 px-3 sm:px-4">
            <h2 className="shrink-0" id="details-more-title">
              <CollapsibleTrigger
                className="flex min-h-7 items-center gap-2 rounded-md text-sm font-normal text-foreground/70 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring max-md:min-h-11"
                data-testid="details-more-toggle"
              >
                More
                <ChevronRightIcon aria-hidden className={cn("size-4 shrink-0 transition-transform duration-150 motion-reduce:transition-none", open && "rotate-90")} />
              </CollapsibleTrigger>
            </h2>
            {summary && !open ? (
              <span className="flex min-w-0 items-center gap-1.5 text-xs text-warning-foreground" data-testid="details-more-attention">
                <TriangleAlertIcon aria-hidden className="size-3.5 shrink-0" />
                <span className="truncate">{summary}</span>
              </span>
            ) : null}
          </div>
          <CollapsiblePanel keepMounted>
            <div className="flex flex-col gap-6 pt-2.5">
              {props.sections.map((section) => (
                <SectionSlot key={section.id} section={section} selection={props.selection} />
              ))}
            </div>
          </CollapsiblePanel>
        </Collapsible>
      </section>
    </DetailsAttentionContext.Provider>
  );
}

const listOf = (names: ReadonlyArray<string>) => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
