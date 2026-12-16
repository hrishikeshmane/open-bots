import { Suspense, type ComponentProps } from "react";

import type { DetailsSectionProps } from "../../app/registry/types";
import { chunk } from "../chat/chunk";
import { DetailsLoading } from "./useSelectedBot";

/**
 * The Bot panel's code (./BotPanel with its sub-pages, editors and mounts) is a chunk of its own:
 * the panel is closed until a person opens it (app/shell/panel), so a chat's first load neither
 * fetches nor runs it. ./panelOpener fetches it once the first load is over, and the chat header's
 * panel pill as soon as a pointer rests on it, is pressed or takes the focus; a panel opened before
 * the chunk is in shows its loading lines for the fetch, and after it draws in the tap's own commit
 * (`chunk`).
 */
const panel = chunk(() => import("./BotPanel"));
const Section = panel.page((module) => module.BotPanelSection);
const Share = panel.page((module) => module.PanelShare);

/** Fetches the panel's chunk (once; a failed fetch is asked again next time). */
export function preloadBotPanel(): void {
  panel.load().catch(() => undefined);
}

/** The panel's section (./BotPanel `BotPanelSection`), with its loading lines while the chunk comes. */
export function BotPanelSlot(props: DetailsSectionProps) {
  return (
    <Suspense fallback={<DetailsLoading state={{ status: "loading" }} />}>
      <Section {...props} />
    </Suspense>
  );
}

/** The panel's Share in the shell's header row (./mounts `PanelShare`): nothing until the chunk is in. */
export function PanelShareSlot(props: ComponentProps<typeof Share>) {
  return (
    <Suspense fallback={null}>
      <Share {...props} />
    </Suspense>
  );
}
