/**
 * Stored attachments in the chat: image thumbnails and file chips under a user bubble, and an
 * agent's HTML render page inline (bot-ui HtmlRenderFrame). URLs are signed and expire; the
 * adapter's attachmentUrlAtom keeps them fresh while mounted. A thumbnail opens the strip's images
 * in the lightbox (bot-ui ExpandedImageDialog), grown from the thumbnail.
 */
import { useAtomValue } from "@effect/atom-react";
import { FileName } from "@open-bots/bot-ui/chat/FileName";
import { HtmlRenderFrame } from "@open-bots/bot-ui/chat/HtmlRenderFrame";
import { useTheme } from "@open-bots/bot-ui/hooks/useTheme";
import { ExpandedImageDialog } from "@open-bots/bot-ui/media/ExpandedImageDialog";
import type { ChatAttachmentView, ChatHtmlRender, EnvironmentId } from "@open-bots/t3-adapter";
import { htmlRenderFileName, type HtmlRenderTheme } from "@open-bots/t3-adapter/shared/htmlRender";
import { FileIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { t3 } from "../../connection/client";

function formatSize(bytes: number | null): string | null {
  if (bytes === null) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function AttachmentImage(props: {
  readonly environmentId: EnvironmentId;
  readonly attachment: ChatAttachmentView;
  readonly onUrl: (id: string, url: string) => void;
  readonly onOpen: (id: string, origin: DOMRect) => void;
}) {
  const ref = useMemo(
    () => ({ attachmentId: props.attachment.id, fileName: props.attachment.name, mimeType: props.attachment.mimeType, inline: true }),
    [props.attachment],
  );
  const url = useAtomValue(t3.thread.attachmentUrlAtom(props.environmentId, ref));
  const { onUrl } = props;
  const ready = url.status === "ready" ? url.url : null;
  useEffect(() => {
    if (ready !== null) onUrl(props.attachment.id, ready);
  }, [onUrl, props.attachment.id, ready]);
  return ready !== null ? (
    <button
      aria-label={`Open ${props.attachment.name}`}
      className="block cursor-zoom-in rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      data-testid="attachment-image"
      onClick={(event) => {
        const image = event.currentTarget.querySelector("img");
        if (image) props.onOpen(props.attachment.id, image.getBoundingClientRect());
      }}
      type="button"
    >
      {/* Decoded off the main thread (T3 #19923); its own layer, so a repaint nearby cannot warp it (#26308). */}
      <img alt={props.attachment.name} className="size-24 transform-gpu rounded-xl border border-border-soft object-cover max-md:size-20" decoding="async" draggable={false} loading="lazy" src={ready} />
    </button>
  ) : (
    <span aria-label={props.attachment.name} className="block size-24 rounded-xl bg-control max-md:size-20" role="img" />
  );
}

function AttachmentFile(props: { readonly environmentId: EnvironmentId; readonly attachment: ChatAttachmentView }) {
  const ref = useMemo(
    () => ({ attachmentId: props.attachment.id, fileName: props.attachment.name, mimeType: props.attachment.mimeType, inline: false }),
    [props.attachment],
  );
  const url = useAtomValue(t3.thread.attachmentUrlAtom(props.environmentId, ref));
  const size = formatSize(props.attachment.sizeBytes);
  return (
    <a
      className="inline-flex max-w-64 items-center gap-2 rounded-xl surface-edge bg-surface px-2.5 py-1.5 text-[12.5px] text-foreground hover:bg-row-hover"
      href={url.status === "ready" ? url.url : undefined}
      rel="noopener noreferrer"
      target="_blank"
    >
      <FileIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      <FileName name={props.attachment.name} />
      {size ? <span className="shrink-0 text-faint">{size}</span> : null}
    </a>
  );
}

const isImage = (attachment: ChatAttachmentView) => attachment.type === "image" || attachment.mimeType.startsWith("image/");

/** Thumbnails and file chips, right-aligned above the user's bubble. */
export function AttachmentStrip(props: { readonly environmentId: EnvironmentId; readonly attachments: ReadonlyArray<ChatAttachmentView> }) {
  // The signed URL each thumbnail holds, so the lightbox shows the same (fresh) ones.
  const [urls, setUrls] = useState<Readonly<Record<string, string>>>({});
  const [expanded, setExpanded] = useState<{ readonly id: string; readonly origin: DOMRect } | null>(null);
  const onUrl = useCallback((id: string, url: string) => setUrls((current) => (current[id] === url ? current : { ...current, [id]: url })), []);
  const onOpen = useCallback((id: string, origin: DOMRect) => setExpanded({ id, origin }), []);
  if (props.attachments.length === 0) return null;
  const images = props.attachments.filter(isImage);
  return (
    <div className="flex max-w-[72%] flex-wrap justify-end gap-2 max-md:max-w-[82%]" data-testid="attachments">
      {props.attachments.map((attachment) =>
        isImage(attachment) ? (
          <AttachmentImage attachment={attachment} environmentId={props.environmentId} key={attachment.id} onOpen={onOpen} onUrl={onUrl} />
        ) : (
          <AttachmentFile attachment={attachment} environmentId={props.environmentId} key={attachment.id} />
        ),
      )}
      {expanded !== null && images.some((image) => image.id === expanded.id) ? (
        <ExpandedImageDialog
          images={images.map((image) => ({ src: urls[image.id] ?? "", name: image.name, mimeType: image.mimeType }))}
          index={images.findIndex((image) => image.id === expanded.id)}
          onClose={() => setExpanded(null)}
          origin={expanded.origin}
        />
      ) : null}
    </div>
  );
}

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** Our theme tokens as the variables an HTML render styles against (T3's htmlRenderTheme names). */
function useHtmlRenderTheme(): HtmlRenderTheme {
  const { resolved } = useTheme();
  return useMemo(() => {
    const vars: Record<string, string> = {
      "--background": css("--canvas"),
      "--foreground": css("--text"),
      "--muted": css("--control"),
      "--muted-foreground": css("--muted-text"),
      "--card": css("--surface"),
      "--card-foreground": css("--text"),
      "--popover": css("--surface"),
      "--popover-foreground": css("--text"),
      "--secondary": css("--control"),
      "--secondary-foreground": css("--text"),
      "--border": css("--border"),
      "--input": css("--input"),
      "--ring": css("--ring"),
      "--primary": css("--primary"),
      "--primary-foreground": css("--primary-fg"),
      "--accent": css("--bot"),
      "--accent-foreground": css("--primary-fg"),
      "--destructive": css("--error"),
      "--destructive-foreground": css("--error-foreground"),
      "--warning": css("--warning"),
      "--success": css("--success"),
      "--radius": "0.625rem",
      "--font-sans": css("--font-sans") || "system-ui, sans-serif",
      "--font-mono": css("--font-mono") || "ui-monospace, monospace",
    };
    return { appearance: resolved, variables: vars } as HtmlRenderTheme;
  }, [resolved]);
}

/** An `html_render` page the agent published, inline at its measured height. */
export function HtmlArtifact(props: { readonly environmentId: EnvironmentId; readonly html: ChatHtmlRender }) {
  const theme = useHtmlRenderTheme();
  const ref = useMemo(
    () => ({ attachmentId: props.html.attachmentId, fileName: htmlRenderFileName(props.html.title), mimeType: "text/html", inline: true }),
    [props.html.attachmentId, props.html.title],
  );
  const url = useAtomValue(t3.thread.attachmentUrlAtom(props.environmentId, ref));
  const reference = props.html.reference as { height?: unknown; heights?: unknown };
  return (
    <div className="overflow-hidden rounded-[14px] border border-border bg-canvas" data-testid="html-artifact">
      <HtmlRenderFrame
        failed={url.status === "failed"}
        htmlRender={{
          attachmentId: props.html.attachmentId,
          title: props.html.title,
          height: typeof reference.height === "number" ? reference.height : 480,
          ...(Array.isArray(reference.heights) ? { heights: reference.heights as Array<[number, number]> } : {}),
        }}
        onOpen={url.status === "ready" ? () => window.open(url.url, "_blank", "noopener,noreferrer") : undefined}
        src={url.status === "ready" ? url.url : null}
        theme={theme}
      />
    </div>
  );
}
