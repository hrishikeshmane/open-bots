/** The composer's attachment tiles: a file's tile, its object URL, and how a tile arrives and leaves. */
import { formatFileSize } from "@open-bots/bot-kit/files";
import { FileName } from "@open-bots/bot-ui/chat/FileName";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { prefersReducedMotion } from "@open-bots/bot-ui/lib/reducedMotion";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { FileIcon, FileVideoIcon, PlayIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { readCssDuration } from "../../lib/cssTime";
import { fileName, type PendingFile } from "./composerTypes";

/**
 * A thumbnail or chip leaving (Emil: exits quicker and smaller than entrances; choreograph: what
 * leaves stops taking space at once). It is lifted out of the row where it stands and fades and
 * shrinks to 0.9 over --duration-exit, while the tiles after it slide into its place over the same
 * time (a FLIP on `translate`, --ease-out), so the row never jumps. The last tile fades in place
 * first: the row then closes and the chat glides with it. Reduced motion: the fade, no travel.
 */
export function leaveTile(element: Element | null, done: () => void): void {
  const row = element?.parentElement ?? null;
  if (!(element instanceof HTMLElement) || row === null || typeof element.animate !== "function") {
    done();
    return;
  }
  const reduce = prefersReducedMotion();
  const styles = getComputedStyle(document.documentElement);
  const timing = { duration: readCssDuration("--duration-exit", 150, styles), easing: styles.getPropertyValue("--ease-out").trim() || "cubic-bezier(0.23, 1, 0.32, 1)" };
  const others = [...row.children].filter((child): child is HTMLElement => child instanceof HTMLElement && child !== element);
  if (!reduce && others.some((child) => child.matches(TILE))) {
    const before = others.map((child) => child.getBoundingClientRect());
    const box = element.getBoundingClientRect();
    const frame = row.getBoundingClientRect();
    Object.assign(element.style, { position: "absolute", left: `${box.left - frame.left}px`, top: `${box.top - frame.top}px`, pointerEvents: "none" });
    others.forEach((child, index) => {
      const after = child.getBoundingClientRect();
      const dx = before[index]!.left - after.left;
      const dy = before[index]!.top - after.top;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) child.animate([{ translate: `${dx}px ${dy}px` }, { translate: "0 0" }], timing);
    });
  }
  const animation = element.animate(reduce ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 1, scale: "1" }, { opacity: 0, scale: "0.9" }], { ...timing, fill: "forwards" });
  animation.onfinish = done;
  animation.oncancel = done;
}
const TILE = "[data-testid=composer-file], [data-testid=composer-image]";
/**
 * A tile arriving: it rises 4px and grows from 0.95 as it fades in, once, when it mounts
 * (@starting-style; --duration-enter, --ease-out); never again as the row changes. Reduced motion: the fade.
 */
export const CHIP_ENTER =
  "transition-[opacity,scale,translate] duration-(--duration-enter) ease-out starting:opacity-0 motion-safe:starting:translate-y-(--motion-rise) motion-safe:starting:scale-95";

/** A picked file's object URL while it is shown (revoked when it goes); null where there is none (tests). */
function useObjectUrl(file: File, wanted: boolean): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!wanted || typeof URL.createObjectURL !== "function") return;
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => {
      URL.revokeObjectURL(next);
      setUrl(null);
    };
  }, [file, wanted]);
  return url;
}

export const REMOVE_BADGE = "press absolute -end-1.5 -top-1.5 grid size-5 place-items-center rounded-full bg-strong text-canvas shadow-float disabled:opacity-40";

/**
 * A file for the inbox/ in the composer: an image's thumbnail (tap it to see it large, as a model
 * image's), a video's poster frame (its first frame from the local file, `preload="metadata"`,
 * never played; a chip when the browser can't read it), or a chip with its name and size. Each
 * has its Remove.
 */
export function PendingFileTile(props: {
  readonly doc: PendingFile;
  readonly busy: boolean;
  readonly locked: boolean;
  readonly onRemove: (element: Element | null) => void;
  readonly onView: (image: { readonly src: string; readonly name: string; readonly mimeType: string }, origin: DOMRect) => void;
}) {
  const { doc } = props;
  const [unreadable, setUnreadable] = useState(false);
  const visual = doc.thumbnail !== null && !unreadable;
  const url = useObjectUrl(doc.file, visual);
  const name = fileName(doc);
  const upload = doc.route === "attachment" ? doc.upload : null;
  // An upload in progress says how far; a failed one says why (Remove, then attach it again).
  const status = upload?.status === "uploading" ? `${Math.round(upload.progress * 100)}%` : upload?.status === "failed" ? "Didn't upload" : formatFileSize(doc.file.size);
  const remove = (event: React.MouseEvent<HTMLButtonElement>) => props.onRemove(event.currentTarget.closest("[data-testid=composer-file]"));
  if (visual) {
    return (
      <span className={cn("group/thumb relative", CHIP_ENTER)} data-kind={doc.thumbnail} data-route={doc.route} data-testid="composer-file" title={`${name} · ${upload?.status === "failed" ? upload.error : formatFileSize(doc.file.size)}`}>
        {url === null ? (
          // The object URL comes after the first paint: the tile's place, not a chip that jumps.
          <span aria-label={name} className="block size-12 rounded-lg border border-border-soft bg-control" role="img" />
        ) : doc.thumbnail === "image" ? (
          <button
            aria-label={`View ${name}`}
            className="block rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={(event) => props.onView({ src: url, name, mimeType: doc.file.type }, event.currentTarget.getBoundingClientRect())}
            type="button"
          >
            <img alt={name} className="size-12 rounded-lg border border-border-soft object-cover" onError={() => setUnreadable(true)} src={url} />
          </button>
        ) : (
          <>
            <video
              aria-label={name}
              className="size-12 rounded-lg border border-border-soft bg-control object-cover"
              data-testid="composer-video"
              muted
              onError={() => setUnreadable(true)}
              playsInline
              preload="metadata"
              src={`${url}#t=0.1`}
            />
            <span aria-hidden="true" className="pointer-events-none absolute inset-0 grid place-items-center">
              <span className="grid size-5 place-items-center rounded-full bg-strong/70 text-canvas">
                <PlayIcon className="size-2.5 fill-current" />
              </span>
            </span>
          </>
        )}
        {props.busy ? (
          <span className="absolute inset-0 grid place-items-center rounded-lg bg-canvas/60">
            <Spinner className="size-3.5" />
          </span>
        ) : null}
        <button aria-label={`Remove ${doc.file.name}`} className={REMOVE_BADGE} disabled={props.locked} onClick={remove} type="button">
          <XIcon className="size-3" />
        </button>
      </span>
    );
  }
  const Icon = doc.thumbnail === "video" ? FileVideoIcon : FileIcon;
  return (
    <span
      className={cn("inline-flex h-12 max-w-56 items-center gap-2 rounded-lg border border-border-soft bg-surface ps-2.5 pe-1 text-12.5", upload?.status === "failed" && "border-destructive/40", CHIP_ENTER)}
      data-kind={doc.thumbnail === "video" ? "video" : "file"}
      data-route={doc.route}
      data-testid="composer-file"
      data-upload={upload?.status}
      title={upload?.status === "failed" ? `${doc.file.name}: ${upload.error}` : doc.file.name}
    >
      {props.busy ? <Spinner className="size-3.5 shrink-0" /> : <Icon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />}
      <span className="grid min-w-0">
        <FileName className="text-foreground" name={name} />
        <span className={cn("text-11 tabular-nums", upload?.status === "failed" ? "text-destructive-foreground" : "text-faint")}>{status}</span>
      </span>
      <button
        aria-label={`Remove ${doc.file.name}`}
        className="press grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-row-hover hover:text-foreground disabled:opacity-40 touch:size-11"
        disabled={props.locked}
        onClick={remove}
        type="button"
      >
        <XIcon className="size-3" />
      </button>
    </span>
  );
}
