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
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { t3 } from "../../connection/client";
import { toast } from "../../lib/toast";

function formatSize(bytes: number | null): string | null {
  if (bytes === null) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** What happens to a file the server can't be asked for now (nothing was sent). */
const NOT_NOW = "OpenBots isn't answering, so this can't be opened right now.";
/** How soon a file on screen is asked for again while the server is away. */
const ASK_AGAIN_MS = 5_000;
/** A file this close to the screen loads (a browser's own lazy loading would load it by itself, later, whoever has the port then). */
const NEAR = "1000px";

/**
 * What `load` makes of a signed address, once `node` is near the screen: null until then, and tried
 * again while the server is away. The address is only ever used by `load`, right after the server
 * was asked about (`t3.beforeSend`, `t3.fetchFile`): an element that had it as its own `src` or
 * `href` would send it again by itself, a tab in the background or a tap later.
 */
function useServerFile<A>(url: string | null, load: (url: string, signal: AbortSignal) => Promise<A>): { readonly near: (node: Element | null) => void; readonly value: A | null } {
  const [node, setNode] = useState<Element | null>(null);
  const [value, setValue] = useState<A | null>(null);
  const latest = useRef({ url, load });
  useEffect(() => {
    latest.current = { url, load };
  });
  const ready = url !== null;
  useEffect(() => {
    if (!ready || node === null) return;
    const abort = new AbortController();
    let timer = 0;
    // The address is renewed while it is on screen; what was loaded stays.
    const attempt = () =>
      latest.current.load(latest.current.url!, abort.signal).then(
        (next) => {
          if (!abort.signal.aborted) setValue(() => next);
        },
        () => {
          if (!abort.signal.aborted) timer = window.setTimeout(attempt, ASK_AGAIN_MS);
        },
      );
    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(
            (seen) => {
              if (!seen.some((entry) => entry.isIntersecting)) return;
              observer?.disconnect();
              void attempt();
            },
            { rootMargin: NEAR },
          );
    if (observer === null) void attempt();
    else observer.observe(node);
    return () => {
      abort.abort();
      observer?.disconnect();
      window.clearTimeout(timer);
      setValue(null);
    };
  }, [ready, node]);
  return { near: setNode, value };
}

/**
 * The pictures a chat has shown, by attachment, each as an address of this page's own: a row that
 * scrolls out and back in shows its picture at once, as one with the server's own address did from the
 * browser's memory. Past either bound the oldest that no row shows goes.
 */
const PICTURES_KEPT = 120;
const PICTURE_BYTES_KEPT = 64 * 1024 * 1024;
const pictures = new Map<string, { readonly url: string; readonly bytes: number; shown: number }>();

async function loadPicture(key: string, url: string, signal: AbortSignal): Promise<string> {
  const response = await t3.fetchFile(url, { signal });
  if (!response.ok) throw new Error(`the server answered ${response.status}`);
  const blob = await response.blob();
  // Two rows may load it together: one copy stays.
  if (!pictures.has(key)) pictures.set(key, { url: URL.createObjectURL(blob), bytes: blob.size, shown: 0 });
  let bytes = [...pictures.values()].reduce((total, picture) => total + picture.bytes, 0);
  for (const [old, picture] of pictures) {
    if (pictures.size <= PICTURES_KEPT && bytes <= PICTURE_BYTES_KEPT) break;
    if (picture.shown > 0 || old === key) continue;
    pictures.delete(old);
    bytes -= picture.bytes;
    URL.revokeObjectURL(picture.url);
  }
  return pictures.get(key)!.url;
}

/** Opens a server's file in a new tab: the tab at once (the tap allows it), its address once the server was asked about. */
function openServerFile(url: string): void {
  const tab = window.open("", "_blank");
  if (tab) tab.opener = null;
  t3.beforeSend(url).then(
    (address) => {
      if (tab && !tab.closed) tab.location.replace(address);
    },
    () => {
      tab?.close();
      toast({ type: "error", title: NOT_NOW });
    },
  );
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
  const key = `${props.environmentId} ${props.attachment.id}`;
  const kept = pictures.get(key)?.url ?? null;
  const load = useCallback((from: string, signal: AbortSignal) => loadPicture(key, from, signal), [key]);
  const { near, value: loaded } = useServerFile(kept === null && url.status === "ready" ? url.url : null, load);
  const ready = kept ?? loaded;
  useEffect(() => {
    const picture = ready === null ? undefined : pictures.get(key);
    if (picture === undefined) return;
    picture.shown += 1;
    return () => void (picture.shown -= 1);
  }, [key, ready]);
  useEffect(() => {
    if (ready !== null) onUrl(props.attachment.id, ready);
  }, [onUrl, props.attachment.id, ready]);
  return (
    // One element from the first paint on: what is near the screen is told by it.
    <span className="block" ref={near}>
    {ready !== null ? (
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
      <img alt={props.attachment.name} className="size-24 transform-gpu rounded-xl border border-border-soft object-cover max-md:size-20" decoding="async" draggable={false} src={ready} />
    </button>
  ) : (
    <span aria-label={props.attachment.name} className="block size-24 rounded-xl bg-control max-md:size-20" role="img" />
    )}
    </span>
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
    // A button, not a link: a link's own address would go to the server's port without asking who has it.
    <button
      className="inline-flex max-w-64 items-center gap-2 rounded-xl surface-edge bg-surface px-2.5 py-1.5 text-12.5 text-foreground hover:bg-row-hover"
      disabled={url.status !== "ready"}
      onClick={() => {
        if (url.status === "ready") openServerFile(url.url);
      }}
      type="button"
    >
      <FileIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      <FileName name={props.attachment.name} />
      {size ? <span className="shrink-0 text-faint">{size}</span> : null}
    </button>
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
  const { near, value: src } = useServerFile(url.status === "ready" ? url.url : null, t3.beforeSend);
  const reference = props.html.reference as { height?: unknown; heights?: unknown };
  return (
    <div className="overflow-hidden rounded-[14px] border border-border bg-canvas" data-testid="html-artifact" ref={near}>
      <HtmlRenderFrame
        failed={url.status === "failed"}
        htmlRender={{
          attachmentId: props.html.attachmentId,
          title: props.html.title,
          height: typeof reference.height === "number" ? reference.height : 480,
          ...(Array.isArray(reference.heights) ? { heights: reference.heights as Array<[number, number]> } : {}),
        }}
        onOpen={url.status === "ready" ? () => openServerFile(url.url) : undefined}
        src={src}
        theme={theme}
      />
    </div>
  );
}
