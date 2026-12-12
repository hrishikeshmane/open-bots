import { cn } from "../lib/utils";

/**
 * A small drawing of the app in one palette (adapted from T3's settings/ThemeWireframe.tsx): the
 * frame, panes and diagonal clip are upstream's. Each pane carries `data-palette`, so it is painted
 * by the palette's own tokens (styles/theme.css), never by colours passed in; the drawing is
 * OpenBots' chat (a sidebar of Bots, two Bot bubbles and yours, the composer) instead of T3's
 * threads and side panel.
 */
export type WireframePalette = "light" | "dark" | "black" | "warm";

function ThemeWireframePane({ palette, clip }: { palette: WireframePalette; clip?: "left" | "right" | undefined }) {
  return (
    <span
      className="absolute inset-0 flex bg-canvas"
      data-palette={palette}
      style={
        clip === undefined
          ? undefined
          : {
              clipPath: clip === "left" ? "polygon(0 0, 62% 0, 38% 100%, 0 100%)" : "polygon(62% 0, 100% 0, 100% 100%, 38% 100%)",
            }
      }
    >
      <span className="flex w-[26%] flex-col gap-[9%] border-e border-border-soft bg-sidebar px-[8%] py-[12%]">
        <span className="block aspect-square h-[12%] rounded-[30%] bg-bot opacity-85" />
        <span className="block aspect-square h-[12%] rounded-[30%] bg-control" />
        <span className="block aspect-square h-[12%] rounded-[30%] bg-control" />
      </span>
      <span className="flex flex-1 flex-col gap-[7%] px-[9%] pt-[13%] pb-[9%]">
        <span className="block h-[13%] w-[62%] rounded-full bg-bot-bubble" />
        <span className="block h-[13%] w-[42%] self-end rounded-full bg-user-bubble" />
        <span className="block h-[13%] w-[50%] rounded-full bg-bot-bubble" />
        <span className="mt-auto block h-[17%] rounded-full bg-surface shadow-[0_0_0_1px_var(--border)]" />
      </span>
    </span>
  );
}

export function ThemeWireframe({
  className,
  panes,
}: {
  className?: string;
  panes: ReadonlyArray<{ palette: WireframePalette; clip?: "left" | "right" }>;
}) {
  return (
    <span aria-hidden className={cn("relative block w-full overflow-hidden", className)}>
      {panes.map((pane) => (
        <ThemeWireframePane clip={pane.clip} key={pane.clip ?? "pane"} palette={pane.palette} />
      ))}
    </span>
  );
}
