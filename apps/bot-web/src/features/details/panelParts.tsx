/**
 * The Bot panel's Needs you row (shell design §5): one amber row, only while something does, from
 * the sections' attention reports (./fold). It opens "{Name} settings" at the page it names
 * (revealDetailsSection, lib/connectors).
 */
import { useNavigate } from "@tanstack/react-router";
import { ChevronRightIcon, TriangleAlertIcon } from "lucide-react";
import { useContext } from "react";

import type { DetailsSectionProps } from "../../app/registry/types";
import { revealDetailsSection } from "../../lib/connectors";
import { AppsAttention } from "../connectors/AppsDetails";
import { DetailsAttentionState, needsYouLine } from "./fold";
import { RulesAttention } from "./RulesSection";

const CTA: Readonly<Record<string, string>> = { "connectors.apps": "Fix", "details.rules": "Review", "details.routines": "Review" };

export function NeedsYouSection(props: DetailsSectionProps) {
  const slug = props.selection.kind === "bot" ? props.selection.slug : null;
  const reports = useContext(DetailsAttentionState);
  const navigate = useNavigate();
  const line = needsYouLine(reports);
  if (slug === null) return null;
  return (
    <>
      {/* The sections that left the panel still say what needs you. */}
      <RulesAttention slug={slug} />
      <AppsAttention slug={slug} />
      {line === null ? null : (
        <button
          className="@container/needs-you mx-3 flex min-h-9 w-[calc(100%-1.5rem)] items-center gap-2 rounded-lg bg-[color-mix(in_srgb,var(--warning)_9%,transparent)] px-3 py-1.5 text-start text-sm text-warning-foreground outline-none hover:bg-[color-mix(in_srgb,var(--warning)_14%,transparent)] focus-visible:ring-2 focus-visible:ring-ring sm:mx-4 sm:w-[calc(100%-2rem)] max-md:min-h-11"
          data-section={line.id}
          data-testid="details-needs-you"
          onClick={() => revealDetailsSection(navigate, slug, line.id)}
          type="button"
        >
          <TriangleAlertIcon aria-hidden="true" className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">
            {line.text}
            {line.more > 0 ? <span className="text-warning-foreground/80"> · {line.more} more</span> : null}
          </span>
          {/* A narrow panel keeps the sentence whole: the chevron alone says it opens. */}
          <span className="inline-flex shrink-0 items-center font-medium">
            <span className="hidden @[17rem]/needs-you:inline">{CTA[line.id] ?? "Review"}</span>
            <ChevronRightIcon aria-hidden="true" className="size-3.5" />
          </span>
        </button>
      )}
    </>
  );
}
