/** A small pill button on the Computer page, in the page's colours (dark in both themes); 44px tall on phones. */
export const COMPUTER_PILL = "inline-flex h-9 shrink-0 items-center justify-center rounded-full bg-computer-glass px-3 text-[13px] text-computer-fg disabled:opacity-50 max-md:h-11";
/** The same pill in the Bot panel's Computer tab: the theme's pill colours. */
export const PANEL_PILL =
  "press inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-full bg-pill px-3 text-[13px] text-foreground outline-none transition-colors duration-(--duration-color) hover:bg-pill-hover focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 max-md:h-11";

/**
 * Where a Computer piece is drawn: `page`, the full Computer page (dark in both themes, `computer-*`
 * colours); `panel`, the Bot panel's Computer tab (the theme's colours).
 */
export type ComputerTone = "page" | "panel";

export const TONE: Readonly<Record<ComputerTone, { readonly fg: string; readonly log: string; readonly faint: string; readonly glass: string; readonly pill: string; readonly heading: string }>> = {
  page: { fg: "text-computer-fg", log: "text-computer-log", faint: "text-computer-faint", glass: "bg-computer-glass", pill: COMPUTER_PILL, heading: "m-0 text-[14px] font-normal text-computer-fg" },
  panel: { fg: "text-foreground", log: "text-muted-foreground", faint: "text-faint", glass: "bg-pill", pill: PANEL_PILL, heading: "sr-only" },
};
