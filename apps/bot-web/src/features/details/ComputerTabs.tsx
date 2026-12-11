/**
 * The Computer page's tab strip (docs/hld/computer-use.md, phase 2): a page may open a second tab;
 * the Bot keeps acting in its own.
 * On the Computer page (dark in both themes) everything takes the page's colours (`computer-*`); in the panel's Computer tab (`tone="panel"`) the theme's.
 */
import type { ComputerTab } from "@open-bots/bot-kit/control";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { XIcon } from "lucide-react";

import type { ComputerTone } from "./computerPill";

/** A tab's words: "Bot's tab" for the Bot's own, else its title or site. */
export function tabLabel(tab: ComputerTab): { readonly name: string; readonly detail: string | null } {
  const place = tab.title?.trim() || tab.site || (tab.url && tab.url !== "about:blank" ? tab.url : null);
  return tab.bot ? { name: "Bot's tab", detail: tab.site ?? place } : { name: place ?? "New tab", detail: null };
}

/**
 * The tab strip, only when there's more than one tab: which one the screen shows (any time), and
 * a close button on the others while you hold the computer (never on the Bot's tab).
 */
export function ComputerTabs(props: {
  readonly tabs: ReadonlyArray<ComputerTab>;
  readonly holding: boolean;
  readonly canOperate: boolean;
  readonly onView: (tabId: string) => void;
  readonly onClose: (tabId: string) => void;
  /** `panel`: the Bot panel's Computer tab (the theme's colours; the tabs wrap). */
  readonly tone?: ComputerTone;
}) {
  if (props.tabs.length < 2) return null;
  const panel = props.tone === "panel";
  return (
    <div
      aria-label="Tabs"
      className={cn("flex w-full gap-1.5", panel ? "flex-wrap" : "max-w-[1100px] overflow-x-auto px-4 pb-2 [scrollbar-width:none] md:px-0")}
      data-testid="computer-tabs"
      role="tablist"
    >
      {props.tabs.map((tab) => {
        const label = tabLabel(tab);
        const closable = props.holding && props.canOperate && !tab.bot;
        return (
          <div
            className={cn(
              "flex h-8 max-w-56 min-w-0 shrink-0 items-center rounded-full text-[12.5px] max-md:h-11",
              panel ? (tab.viewing ? "bg-foreground text-background" : "bg-pill text-muted-foreground") : tab.viewing ? "bg-computer-fg text-computer-bg" : "bg-computer-glass text-computer-log",
            )}
            data-bot={tab.bot ? "" : undefined}
            data-tab={tab.id}
            data-testid="computer-tab"
            data-viewing={tab.viewing ? "" : undefined}
            key={tab.id}
          >
            <button
              aria-selected={tab.viewing}
              className={cn("flex h-full min-w-0 items-center gap-1.5 rounded-full ps-3 disabled:cursor-default", closable ? "pe-1" : "pe-3")}
              disabled={!props.canOperate}
              onClick={() => (tab.viewing ? undefined : props.onView(tab.id))}
              role="tab"
              title={tab.url ?? undefined}
              type="button"
            >
              <span className={cn("truncate", tab.bot && "font-semibold")}>{label.name}</span>
              {label.detail ? <span className={cn("truncate", tab.viewing ? (panel ? "text-background/70" : "text-computer-bg/70") : panel ? "text-faint" : "text-computer-faint")}>{label.detail}</span> : null}
            </button>
            {closable ? (
              <button
                aria-label={`Close ${label.name}`}
                className="me-1 grid size-6 shrink-0 place-items-center rounded-full hover:bg-black/10 max-md:size-9"
                data-testid="computer-tab-close"
                onClick={() => props.onClose(tab.id)}
                type="button"
              >
                <XIcon className="size-3.5" />
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
