/**
 * The file viewer (docs/hld/files.md "Previews"): one dialog in the shell that any card or row
 * opens with `previewBotFile`. What it shows never runs: a raster image in an `<img>` from a Blob of
 * its sniffed type, a video (mp4, mov, webm) in a `<video>` with controls from a Blob of its sniffed
 * type (same origin, never autoplayed), text and CSV as text nodes, Markdown through BotMarkdown (no raw HTML, links to
 * paths inert). A PDF opens in the browser's own viewer in a new tab. Anything else: Download.
 * An image expands into the lightbox (bot-ui ExpandedImageDialog) for zoom and pan, grown from
 * where it sits, over this dialog, which keeps the name, path and Download.
 */
import { revealText } from "@open-bots/bot-kit/bots";
import { fileKindLabel, formatFileSize, parseCsv, previewKind } from "@open-bots/bot-kit/files";
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { toast } from "~/lib/toast";
import { ExpandedImageDialog } from "@open-bots/bot-ui/media/ExpandedImageDialog";
import { DownloadIcon, ExternalLinkIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { useLauncherBack } from "../../connection/launcherGate";
import { downloadBotFile, fetchBotFile, openPdfTab, previewOf, releasePreview, saveBytes, type Preview } from "../../lib/files";

export interface FileTarget {
  readonly slug: string;
  /** `inbox/<name>` or `out/…/<name>`. */
  readonly path: string;
  readonly name: string;
  /** The sniffed type when a list said it; else the viewer learns it from the download. */
  readonly mime?: string | null | undefined;
}

let current: FileTarget | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const setCurrent = (next: FileTarget | null) => {
  current = next;
  for (const listener of listeners) listener();
};

/**
 * Previews a Bot's file. A PDF whose type is known opens straight in a new tab (opened during the
 * click, so no popup blocker stops it); everything else opens the viewer.
 */
export function previewBotFile(target: FileTarget): void {
  if (target.mime && previewKind(target.mime) === "pdf") {
    const tab = openPdfTab();
    void fetchBotFile(target.slug, target.path).then((fetched) => {
      if (!fetched.ok || fetched.mime !== "application/pdf") {
        tab.close();
        if (fetched.ok) setCurrent(target);
        else toast({ type: "error", title: `${target.name}: ${fetched.error}` });
        return;
      }
      const preview = previewOf(fetched, target.name);
      if (preview.kind === "pdf") tab.show(preview.url);
    });
    return;
  }
  setCurrent(target);
}

/** Downloads a Bot's file (a toast says why when it can't). */
export async function downloadFile(target: FileTarget): Promise<void> {
  const error = await downloadBotFile(target.slug, target.path, target.name);
  if (error !== null) toast({ type: "error", title: `${target.name}: ${error}` });
}

// The Markdown pipeline is a chunk of its own (the chat loads it too), so the shell's entry does not carry it.
const BotMarkdown = lazy(() => import("@open-bots/bot-ui/markdown/BotMarkdown").then((module) => ({ default: module.BotMarkdown })));

type Loaded = { readonly status: "loading" } | { readonly status: "error"; readonly error: string } | { readonly status: "ready"; readonly preview: Preview; readonly bytes: Uint8Array; readonly mime: string };

function useLoaded(target: FileTarget | null): Loaded {
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const back = useLauncherBack(loaded.status === "error");
  useEffect(() => {
    if (target === null) return;
    let cancelled = false;
    let preview: Preview | null = null;
    setLoaded({ status: "loading" });
    void fetchBotFile(target.slug, target.path).then((fetched) => {
      if (cancelled) return;
      if (!fetched.ok) {
        setLoaded({ status: "error", error: fetched.error });
        return;
      }
      preview = previewOf(fetched, target.name);
      setLoaded({ status: "ready", preview, bytes: fetched.bytes, mime: fetched.mime });
    });
    return () => {
      cancelled = true;
      releasePreview(preview);
    };
  }, [target, back]);
  return loaded;
}

const MAX_TABLE_ROWS = 200;

function CsvTable(props: { readonly text: string; readonly delimiter: string }) {
  // Hidden characters (bidi, zero-width) spelled out, as in the text preview.
  const parsed = useMemo(() => {
    const table = parseCsv(props.text, { delimiter: props.delimiter, maxRows: MAX_TABLE_ROWS + 1 });
    return { ...table, rows: table.rows.map((row) => row.map(revealText)) };
  }, [props.text, props.delimiter]);
  const [head, ...body] = parsed.rows;
  if (head === undefined) return <p className="text-sm text-muted-foreground">This file is empty.</p>;
  const columns = Math.max(head.length, ...body.map((row) => row.length));
  return (
    <div className="grid gap-2">
      <div className="max-h-[60vh] overflow-auto rounded-lg border border-border-soft" data-testid="file-viewer-table">
        <table className="w-max min-w-full border-collapse text-12.5 max-md:text-13">
          <thead className="sticky top-0 bg-control">
            <tr>
              {Array.from({ length: columns }, (_, index) => (
                <th className="border-b border-border-soft px-2.5 py-1.5 text-start font-semibold whitespace-nowrap text-strong" dir="auto" key={index}>
                  {head[index] ?? ""}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.slice(0, MAX_TABLE_ROWS).map((row, rowIndex) => (
              <tr className="even:bg-row-hover/40" key={rowIndex}>
                {Array.from({ length: columns }, (_, index) => (
                  <td className="max-w-80 truncate border-b border-border-soft/60 px-2.5 py-1 align-top text-foreground" dir="auto" key={index} title={row[index] ?? ""}>
                    {row[index] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {parsed.truncated || body.length > MAX_TABLE_ROWS ? <p className="text-xs text-faint">Showing the first {MAX_TABLE_ROWS} rows. Download it for the rest.</p> : null}
    </div>
  );
}

function ImagePreview(props: { readonly url: string; readonly name: string; readonly mime: string }) {
  const [origin, setOrigin] = useState<DOMRect | null>(null);
  return (
    <div className="grid place-items-center rounded-lg bg-control p-2">
      <button
        aria-label={`Expand ${props.name}`}
        className="cursor-zoom-in rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={(event) => setOrigin(event.currentTarget.querySelector("img")?.getBoundingClientRect() ?? null)}
        type="button"
      >
        <img alt={props.name} className="max-h-[65vh] max-w-full rounded-md object-contain" data-testid="file-viewer-image" src={props.url} />
      </button>
      {origin !== null ? <ExpandedImageDialog images={[{ src: props.url, name: props.name, mimeType: props.mime }]} index={0} onClose={() => setOrigin(null)} origin={origin} /> : null}
    </div>
  );
}

function Opening() {
  return (
    <p className="flex items-center gap-2 text-sm text-muted-foreground">
      <Spinner className="size-4" /> Opening…
    </p>
  );
}

function Body(props: { readonly loaded: Loaded; readonly name: string; readonly onOpenPdf: () => void }) {
  const { loaded } = props;
  if (loaded.status === "loading") return <Opening />;
  if (loaded.status === "error") return <p className="text-sm text-error-foreground">{loaded.error}</p>;
  const { preview } = loaded;
  switch (preview.kind) {
    case "image":
      return <ImagePreview mime={loaded.mime} name={props.name} url={preview.url} />;
    case "video":
      return (
        <div className="grid place-items-center rounded-lg bg-control p-2">
          <video aria-label={props.name} className="max-h-[65vh] w-full rounded-md" controls data-testid="file-viewer-video" playsInline preload="metadata" src={preview.url} />
        </div>
      );
    case "pdf":
      return (
        <div className="grid justify-items-start gap-3">
          <p className="text-sm text-muted-foreground">PDFs open in your browser's viewer, in a new tab.</p>
          <Button data-testid="file-viewer-open-pdf" onClick={props.onOpenPdf} variant="outline">
            <ExternalLinkIcon /> Open the PDF
          </Button>
        </div>
      );
    case "csv":
      return <CsvTable delimiter={preview.delimiter} text={preview.text} />;
    case "markdown":
      return (
        <div className="grid gap-2">
          <div className="text-14 leading-[1.6] text-foreground" data-testid="file-viewer-markdown">
            <Suspense fallback={<Opening />}>
              <BotMarkdown text={preview.text} />
            </Suspense>
          </div>
          {preview.truncated ? <p className="text-xs text-faint">Showing the first 512 KB.</p> : null}
        </div>
      );
    case "text":
      // Hidden characters (bidi overrides, zero-width) are spelled out: ⟦U+202E …⟧.
      return (
        <div className="grid gap-2">
          <pre className="max-h-[60vh] overflow-auto rounded-lg bg-control p-3 font-mono text-12.5 leading-[1.55] break-words whitespace-pre-wrap text-foreground" data-testid="file-viewer-text" dir="auto">
            {revealText(preview.text)}
          </pre>
          {preview.truncated ? <p className="text-xs text-faint">Showing the first 512 KB.</p> : null}
        </div>
      );
    case "none":
      return <p className="text-sm text-muted-foreground">There's no preview for this kind of file. Download it to open it.</p>;
  }
}

/** The shell overlay: nothing until a file is previewed. */
export function FileViewerOverlay() {
  const target = useSyncExternalStore(subscribe, () => current, () => null);
  const loaded = useLoaded(target);
  const ready = loaded.status === "ready" ? loaded : null;
  const meta = ready ? `${fileKindLabel(ready.mime, target?.name ?? "")} · ${formatFileSize(ready.bytes.length)}` : null;
  return (
    <Dialog onOpenChange={(open) => (open ? undefined : setCurrent(null))} open={target !== null}>
      {/* Stays put under the lightbox (no nested-dialog shrink), so the image closes back onto itself. */}
      <DialogPopup className="max-w-3xl translate-y-0 scale-100 opacity-100 max-sm:opacity-100" data-testid="file-viewer">
        <DialogHeader className="pe-12">
          <DialogTitle className="truncate text-lg" dir="auto">
            {target?.name ?? ""}
          </DialogTitle>
          <DialogDescription className="truncate font-mono text-12">
            {target?.path ?? ""}
            {meta ? ` · ${meta}` : ""}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <Body
            loaded={loaded}
            name={target?.name ?? ""}
            onOpenPdf={() => {
              if (ready?.preview.kind !== "pdf") return;
              // A fresh Blob URL for the tab: the dialog's goes when it closes.
              const tab = openPdfTab();
              const again = previewOf({ bytes: ready.bytes, mime: ready.mime }, target?.name ?? "");
              if (again.kind === "pdf") tab.show(again.url);
            }}
          />
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button data-testid="file-viewer-download" disabled={ready === null} onClick={() => ready && target && saveBytes(ready.bytes, target.name)} variant="outline">
            <DownloadIcon /> Download
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

