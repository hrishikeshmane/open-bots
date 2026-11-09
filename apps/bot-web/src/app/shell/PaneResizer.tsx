import { useResizeDrag } from "@open-bots/bot-ui/hooks/useResizeDrag";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { KeyboardEvent } from "react";

import { keyboardPaneWidth } from "./layout";

/**
 * A pane's edge (T3's SidebarRail on T3's `useResizeDrag`): drag to resize, double-click to reset,
 * arrows/Home/End from the keyboard. A drag never renders: `preview` writes the frame's columns
 * straight to the grid each frame and `commit` runs once on release (or not at all for a click).
 */
export function PaneResizer(props: {
  readonly label: string;
  /** Which side of its pane the edge is on: the sidebar's right edge, the panel's left one. */
  readonly edge: "left" | "right";
  readonly width: number;
  readonly min: number;
  /** Read when a drag or a key starts: the window's width decides it. */
  readonly max: () => number;
  /** The least width a drag may pass through (below `min`: the rail's snap). */
  readonly dragMin?: number;
  /** A folded sidebar's edge: dragged only (⌘B opens it from the keyboard). */
  readonly pointerOnly?: boolean;
  readonly preview: (width: number) => void;
  readonly restore: () => void;
  readonly commit: (width: number) => void;
  readonly reset: () => void;
  readonly testId: string;
}) {
  const drag = useResizeDrag<HTMLDivElement>((event) => {
    const handle = event.currentTarget;
    handle.setAttribute("data-dragging", "");
    return {
    // The pane as it is on screen (the rail's 64px, the tablet's wider token).
    width: handle.parentElement?.getBoundingClientRect().width ?? props.width,
    edge: props.edge,
    bounds: { min: props.dragMin ?? props.min, max: props.max() },
    resize(width) {
      props.preview(width);
      return width;
    },
    finish(width, moved) {
      if (moved) props.commit(width);
    },
    cleanup() {
      handle.removeAttribute("data-dragging");
      props.restore();
    },
  };
  });
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = keyboardPaneWidth(event.key, { width: props.width, min: props.min, max: props.max(), shift: event.shiftKey, edge: props.edge });
    if (next === null) return;
    event.preventDefault();
    if (next !== props.width) props.commit(next);
  };
  return (
    <div
      aria-label={props.label}
      aria-orientation="vertical"
      aria-valuemax={props.max()}
      aria-valuemin={props.min}
      aria-valuenow={props.width}
      className={cn(
        "group/resizer absolute inset-y-0 z-20 w-2 cursor-col-resize touch-none outline-none max-md:hidden",
        props.edge === "right" ? "-end-1" : "-start-1",
        // The 2px line T3's rail shows: on hover, while dragging (the pointer is captured) and on focus.
        "after:absolute after:inset-y-0 after:start-1/2 after:w-0.5 after:-translate-x-1/2 after:bg-transparent after:transition-colors after:duration-(--duration-color)",
        "hover:after:bg-border focus-visible:after:bg-ring data-dragging:after:bg-border",
      )}
      data-testid={props.testId}
      onDoubleClick={props.reset}
      onKeyDown={props.pointerOnly ? undefined : onKeyDown}
      onLostPointerCapture={drag.onLostPointerCapture}
      onPointerCancel={drag.onPointerCancel}
      onPointerDown={drag.onPointerDown}
      onPointerMove={drag.onPointerMove}
      onPointerUp={drag.onPointerUp}
      ref={drag.ref}
      role="separator"
      tabIndex={props.pointerOnly ? -1 : 0}
      title="Drag to resize. Double-click to reset."
    />
  );
}
