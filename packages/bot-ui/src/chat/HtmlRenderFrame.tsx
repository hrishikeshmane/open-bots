// Adapted from T3 Code apps/web/src/components/chat/HtmlRenderFrame.tsx (see
// ../../SYNC.md). Props only: the caller resolves the page's signed URL and the
// theme, and decides what "open" does; T3's asset-URL hooks and file types are gone.
import {
  HTML_RENDER_COLUMN_WIDTH,
  htmlRenderFrameHeight,
  type HtmlRenderTheme,
} from "@open-bots/t3-adapter/shared/htmlRender";
import { Maximize2Icon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";

import { Button } from "../components/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/tooltip";
import { observeResize } from "../lib/observeResize";
import { HtmlRenderDocument } from "./HtmlRenderDocument";

const MAX_MEASURED_CONTENT_HEIGHTS = 200;

// The height each render's page last reported, so a remounted frame opens at it before its page
// loads and switching back to a chat does not jump through its renders (upstream #38458).
const measuredContentHeights = new Map<string, number>();

function rememberContentHeight(attachmentId: string, height: number) {
  measuredContentHeights.delete(attachmentId);
  measuredContentHeights.set(attachmentId, height);
  if (measuredContentHeights.size > MAX_MEASURED_CONTENT_HEIGHTS) {
    const oldest = measuredContentHeights.keys().next().value;
    if (oldest !== undefined) measuredContentHeights.delete(oldest);
  }
}

/** What an `html_render` tool result carries (T3's HtmlRenderReference, as a plain shape). */
export interface HtmlRenderFrameReference {
  readonly attachmentId: string;
  readonly title: string;
  /** The agent's frame height in CSS pixels, and the cap on any measured height. */
  readonly height: number;
  /** `[width, contentHeight]` pairs the server measured at publish, ascending by width. */
  readonly heights?: ReadonlyArray<readonly [width: number, height: number]>;
}

export interface HtmlRenderFrameProps {
  readonly htmlRender: HtmlRenderFrameReference;
  /**
   * The page's signed URL, or null while it is being minted. Resolve it for the
   * thread attachment `{ attachmentId, fileName: htmlRenderFileName(title),
   * mimeType: "text/html", disposition: "inline" }`, reusing a cached URL only
   * with a few minutes of life left (a frame cannot report a failed load). The
   * frame keeps the first URL it gets for its lifetime.
   */
  readonly src: string | null;
  /** True when the URL could not be resolved: shows "Unable to load …" in the reserved box. */
  readonly failed: boolean;
  /** The app theme for the page, from `htmlRenderTheme()` (`@open-bots/t3-adapter/shared/htmlRender`). */
  readonly theme: HtmlRenderTheme;
  /** Shows an "Open" button over the page (on hover, always on touch). */
  readonly onOpen?: (() => void) | undefined;
}

/**
 * An agent's HTML render inline in the thread: the page itself on the thread's
 * own background, at the server's measured height for this width until the
 * page reports its own. Loading and failure hold the same box so nothing below
 * it moves.
 */
export function HtmlRenderFrame(props: HtmlRenderFrameProps) {
  const { attachmentId, title } = props.htmlRender;
  // The frame takes the page's measured height at its own width, read before
  // first paint so the reserved box is already the right size.
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(HTML_RENDER_COLUMN_WIDTH);
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    setWidth(box.clientWidth);
    return observeResize(box, ([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
  }, []);
  // Client fonts can wrap a page taller than the server measured it; a frame
  // left short would scroll inside the thread and take the reader's scroll.
  const [contentHeight, setContentHeight] = useState(() => measuredContentHeights.get(attachmentId));
  const height = htmlRenderFrameHeight(props.htmlRender, width, contentHeight);
  // The page keeps its first URL: a re-minted one would reload it.
  const [src, setSrc] = useState(props.src);
  if (src === null && props.src !== null) setSrc(props.src);
  const { onOpen } = props;

  return (
    <div
      ref={boxRef}
      className="group/html-render relative"
      style={{ height }}
      data-testid="html-render-frame"
    >
      {src !== null ? (
        <>
          <HtmlRenderDocument
            src={src}
            title={title}
            theme={props.theme}
            className="block size-full"
            containScroll
            onContentHeight={(measured) => {
              rememberContentHeight(attachmentId, measured);
              setContentHeight(measured);
            }}
          />
          {onOpen ? (
            <div className="absolute end-2 top-2 opacity-0 transition-opacity duration-(--duration-color) focus-within:opacity-100 group-hover/html-render:opacity-100 pointer-coarse:opacity-100">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      aria-label={`Open ${title}`}
                      size="icon-xs"
                      variant="glass"
                      onClick={onOpen}
                    />
                  }
                >
                  <Maximize2Icon className="size-3.5" />
                </TooltipTrigger>
                <TooltipPopup side="left">Open</TooltipPopup>
              </Tooltip>
            </div>
          ) : null}
        </>
      ) : props.failed ? (
        <p className="flex size-full items-center justify-center text-muted-foreground text-xs">
          Unable to load {title}
        </p>
      ) : null}
    </div>
  );
}
