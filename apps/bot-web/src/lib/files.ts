/**
 * A Bot's files through the launcher (docs/hld/files.md): uploads into inbox/, lists of inbox/ and
 * out/, downloads and previews. Every byte comes over the control API with the bearer; nothing is
 * ever loaded from a URL the file could control, and nothing a file holds is parsed as HTML:
 * images become an `<img>` of a raster type, a video a `<video>` of its sniffed type (mp4, mov,
 * webm; never autoplayed), a PDF a Blob the browser's viewer opens, the rest text.
 */
import { MAX_TEXT_PREVIEW_BYTES, MAX_UPLOAD_BYTES, previewKind, type FileArea, type FileEntry, type PreviewKind } from "@open-bots/bot-kit/files";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { launcherControlClient } from "../connection/control";
import { useLauncherBack } from "../connection/launcherGate";

/**
 * `retry`: the computer didn't answer (a restart, a dropped connection), so the same upload may go
 * through on a second try; a refusal (too large, the inbox full) would only fail again.
 */
export type UploadOutcome = { readonly ok: true; readonly entry: FileEntry } | { readonly ok: false; readonly error: string; readonly retry?: boolean };

const NOT_PAIRED = "Connect this browser again to send files.";

/** Why a files call failed, in words for the chat. */
function failure(result: { readonly status: number; readonly error: string; readonly code?: string }, what: string): string {
  if (result.code === "inbox_full") return result.error.replace(/^this Bot's inbox/u, "The Bot's inbox");
  if (result.status === 0) return "OpenBots on your computer didn't answer.";
  if (result.status === 413) return `${what} is too large.`;
  if (result.status === 404) return result.error === "not found" ? "OpenBots on your computer can't take files yet. Update it." : `${what} isn't there anymore.`;
  if (result.status === 401 || result.status === 403) return result.error.includes("link") ? `${what} is a link; OpenBots never follows links.` : `This device can't open ${what.toLowerCase()}.`;
  if (result.status === 409) return `${what} changed or has other names (hard links); OpenBots refused it.`;
  return result.error;
}

/** Uploads one picked file into the Bot's inbox/ (the launcher names it). */
export async function uploadToInbox(slug: string, file: File): Promise<UploadOutcome> {
  if (file.size > MAX_UPLOAD_BYTES) return { ok: false, error: `${file.name} is over 25 MB.` };
  if (file.size === 0) return { ok: false, error: `${file.name} is empty.` };
  const control = launcherControlClient();
  if (control === null) return { ok: false, error: NOT_PAIRED };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const result = await control.uploadFile(slug, file.name, bytes);
  if (!result.ok) {
    files.changed(slug);
    return { ok: false, error: `${file.name}: ${failure(result, "The file")}`, retry: result.status === 0 };
  }
  files.changed(slug);
  return { ok: true, entry: result.value };
}

export type FetchedFile = { readonly ok: true; readonly bytes: Uint8Array; readonly mime: string } | { readonly ok: false; readonly error: string };

/** One file's bytes and the type the launcher sniffed. */
export async function fetchBotFile(slug: string, path: string): Promise<FetchedFile> {
  const control = launcherControlClient();
  if (control === null) return { ok: false, error: "Connect this browser again to open files." };
  const result = await control.downloadFile(slug, path);
  if (!result.ok) return { ok: false, error: failure(result, "The file") };
  return { ok: true, bytes: result.value, mime: result.mime ?? "application/octet-stream" };
}

const blobOf = (bytes: Uint8Array, type: string) => new Blob([bytes as Uint8Array<ArrayBuffer>], { type });

/** Saves bytes as a download named `name` (an octet-stream Blob: never opened, never rendered). */
export function saveBytes(bytes: Uint8Array, name: string): void {
  const url = URL.createObjectURL(blobOf(bytes, "application/octet-stream"));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Downloads a Bot's file: null when saved, else why not. */
export async function downloadBotFile(slug: string, path: string, name: string): Promise<string | null> {
  const fetched = await fetchBotFile(slug, path);
  if (!fetched.ok) return fetched.error;
  saveBytes(fetched.bytes, name);
  return null;
}

/** What the viewer shows. */
export type Preview =
  | { readonly kind: "image" | "video"; readonly url: string }
  | { readonly kind: "text" | "markdown" | "csv"; readonly text: string; readonly truncated: boolean; readonly delimiter: string }
  | { readonly kind: "pdf"; readonly url: string }
  | { readonly kind: "none"; readonly mime: string };

/** The preview of fetched bytes (revoke `url`s with `releasePreview`). */
export function previewOf(fetched: { readonly bytes: Uint8Array; readonly mime: string }, name: string): Preview {
  const kind: PreviewKind | null = previewKind(fetched.mime);
  if (kind === null) return { kind: "none", mime: fetched.mime };
  // The Blob carries only the sniffed type: a raster image, a video or a PDF, never HTML or SVG.
  if (kind === "image" || kind === "video" || kind === "pdf") return { kind, url: URL.createObjectURL(blobOf(fetched.bytes, fetched.mime)) };
  const truncated = fetched.bytes.length > MAX_TEXT_PREVIEW_BYTES;
  const text = new TextDecoder("utf-8").decode(truncated ? fetched.bytes.subarray(0, MAX_TEXT_PREVIEW_BYTES) : fetched.bytes);
  return { kind, text, truncated, delimiter: fetched.mime === "text/tab-separated-values" || name.toLowerCase().endsWith(".tsv") ? "\t" : "," };
}

export function releasePreview(preview: Preview | null): void {
  if (preview && (preview.kind === "image" || preview.kind === "video" || preview.kind === "pdf")) URL.revokeObjectURL(preview.url);
}

/**
 * Opens a PDF in the browser's own viewer, in a new tab, from a Blob of type application/pdf.
 * The tab is opened right away (a popup blocker allows it during the click) and pointed at the
 * Blob once its bytes are here.
 */
export function openPdfTab(): { readonly show: (url: string) => void; readonly close: () => void } {
  const tab = window.open("", "_blank");
  if (tab) tab.opener = null;
  return {
    show: (url) => {
      if (tab && !tab.closed) tab.location.href = url;
      else window.open(url, "_blank", "noopener");
      // The tab has loaded it by then; the Blob goes with this page anyway.
      window.setTimeout(() => URL.revokeObjectURL(url), 5 * 60_000);
    },
    close: () => tab?.close(),
  };
}

// --- Lists ---------------------------------------------------------------------------------------

export type FilesList =
  | { readonly status: "loading" }
  /** `truncated`: the folder holds more than the launcher lists (its newest 500, one work budget). */
  | { readonly status: "ready"; readonly files: ReadonlyArray<FileEntry>; readonly truncated: boolean }
  | { readonly status: "error"; readonly error: string };

/** Change signals per Bot: an upload or a removal refreshes every list of that Bot on screen. */
const files = (() => {
  const versions = new Map<string, number>();
  const listeners = new Set<() => void>();
  return {
    changed(slug: string) {
      versions.set(slug, (versions.get(slug) ?? 0) + 1);
      for (const listener of listeners) listener();
    },
    version: (slug: string) => versions.get(slug) ?? 0,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
})();

/**
 * A Bot's inbox/ or out/, newest first; again on `refresh`, on an upload, and when the tab comes
 * back. `paths`: only those files, looked up by path (a reply's links), never the folder's listing.
 */
export function useBotFiles(
  slug: string,
  area: FileArea,
  options: { readonly enabled?: boolean; readonly paths?: ReadonlyArray<string> } = {},
): { readonly list: FilesList; readonly refresh: () => void } {
  const enabled = options.enabled ?? true;
  const pathsKey = (options.paths ?? []).join("\n");
  const version = useSyncExternalStore(files.subscribe, () => files.version(slug), () => 0);
  const [list, setList] = useState<FilesList>({ status: "loading" });
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((value) => value + 1), []);
  const loaded = useRef(false);
  const back = useLauncherBack(list.status === "error");
  useEffect(() => {
    if (!enabled || slug === "") return;
    let cancelled = false;
    const control = launcherControlClient();
    if (control === null) {
      setList({ status: "error", error: "Connect this browser again to see this Bot's files." });
      return;
    }
    if (!loaded.current) setList({ status: "loading" });
    const paths = pathsKey === "" ? [] : pathsKey.split("\n");
    void control.listFiles(slug, area, { paths }).then((result) => {
      if (cancelled) return;
      loaded.current = true;
      setList(result.ok ? { status: "ready", files: result.value.files, truncated: result.value.truncated === true } : { status: "error", error: failure(result, area === "out" ? "out/" : "inbox/") });
    });
    return () => {
      cancelled = true;
    };
  }, [slug, area, enabled, version, tick, pathsKey, back]);
  useEffect(() => {
    if (!enabled) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [enabled, refresh]);
  return { list, refresh };
}

/** Removes an upload from inbox/: null when gone, else why not. */
export async function removeUpload(slug: string, name: string): Promise<string | null> {
  const control = launcherControlClient();
  if (control === null) return "Connect this browser again first.";
  const result = await control.removeUpload(slug, name);
  files.changed(slug);
  return result.ok ? null : failure(result, "The file");
}
