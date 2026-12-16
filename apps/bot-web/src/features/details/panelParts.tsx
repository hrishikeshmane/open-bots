/**
 * The Details tab's first row (shell design §4): one amber "Waiting for you" row, only while
 * something does, from the sections' attention reports (./fold): an app that needs connecting, a
 * paused rule, a routine that waits on you. It opens where that is: the Apps or Saved rules
 * sub-page, or the Routines group right under it.
 */
import { ChevronRightIcon } from "lucide-react";
import { useContext } from "react";

import type { DetailsSectionProps } from "../../app/registry/types";
import { AppsAttention } from "../connectors/AppsDetails";
import { DetailsAttentionState, needsYouLine } from "./fold";
import { setPanelPlace } from "./panelNav";
import { RulesAttention } from "./RulesSection";
import { scrollTravel } from "@open-bots/bot-ui/lib/inputModality";

export function NeedsYouSection(props: DetailsSectionProps) {
  const slug = props.selection.kind === "bot" ? props.selection.slug : null;
  const reports = useContext(DetailsAttentionState);
  const line = needsYouLine(reports);
  if (slug === null) return null;
  const go = (id: string) => {
    if (id === "connectors.apps") setPanelPlace({ slug, tab: "details", page: "apps", dialog: null });
    else if (id === "details.rules") setPanelPlace({ slug, tab: "advanced", page: "rules", dialog: null });
    else document.querySelector<HTMLElement>("[data-testid=bot-panel] [data-testid=details-routines]")?.scrollIntoView({ block: "nearest", behavior: scrollTravel() });
  };
  return (
    <>
      {/* The sections that left the panel still say what needs you. */}
      <RulesAttention slug={slug} />
      <AppsAttention slug={slug} />
      {line === null ? null : (
        <button
          className="flex min-h-14 w-full items-center gap-3 rounded-group bg-[color-mix(in_srgb,var(--warning)_12%,transparent)] px-3.5 py-2.5 text-start outline-none transition-[background-color] duration-(--duration-color) hover:bg-[color-mix(in_srgb,var(--warning)_17%,transparent)] focus-visible:ring-2 focus-visible:ring-ring"
          data-section={line.id}
          data-testid="details-needs-you"
          onClick={() => go(line.id)}
          type="button"
        >
          <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-warning" />
          <span className="min-w-0 flex-1">
            <span className="block text-14 font-medium text-strong">Waiting for you</span>
            <span className="block truncate text-13 text-muted-foreground" title={line.text}>
              {line.text}
              {line.more > 0 ? ` · ${line.more} more` : null}
            </span>
          </span>
          <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 text-faint rtl:-scale-x-100" />
        </button>
      )}
    </>
  );
}
