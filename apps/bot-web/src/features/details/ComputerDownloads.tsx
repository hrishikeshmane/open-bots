/**
 * The Computer page's Downloads (docs/hld/computer-use.md, phase 2): what the Bot's browser
 * downloaded is kept apart from the Bot until you save a file into its folder.
 * On the Computer page (dark in both themes) everything takes the page's colours (`computer-*`); in the panel's Computer tab (`tone="panel"`) the theme's.
 */
import type { ComputerDownload } from "@open-bots/bot-kit/control";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { CheckIcon, FileDownIcon } from "lucide-react";
import { useState } from "react";

import { formatBytes } from "../bots/deleteCopy";
import { TONE, type ComputerTone } from "./computerPill";

/** A download's second line: its size and how it stands. */
export function downloadMeta(download: ComputerDownload): string {
  const size = download.size !== null && download.size > 0 ? formatBytes(download.size) : null;
  const state = download.state === "in_progress" ? "Downloading…" : download.state === "done" ? null : (download.note ?? (download.state === "failed" ? "Didn't finish" : "Stopped"));
  return [size, state, download.site].filter(Boolean).join(" · ");
}

export type SaveAnswer = { readonly ok: true; readonly saved: string } | { readonly ok: false; readonly error: string };

/**
 * Downloads: what the Bot's browser downloaded, kept apart from the Bot. "Save to the Bot's folder"
 * copies one into its folder ("Saved to downloads/<name>" after); Delete forgets it.
 */
export function ComputerDownloads(props: {
  readonly downloads: ReadonlyArray<ComputerDownload>;
  readonly canOperate: boolean;
  readonly onSave: (id: string) => Promise<SaveAnswer>;
  readonly onDelete: (id: string) => Promise<string | null>;
  readonly tone?: ComputerTone;
}) {
  const tone = TONE[props.tone ?? "page"];
  const PILL = tone.pill;
  const [saved, setSaved] = useState<ReadonlyMap<string, string>>(new Map());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (props.downloads.length === 0) return null;
  const save = async (id: string) => {
    setBusy(`save:${id}`);
    const answer = await props.onSave(id);
    setBusy(null);
    if (answer.ok) {
      setSaved((current) => new Map(current).set(id, answer.saved));
      setError(null);
    } else setError(answer.error);
  };
  const remove = async (id: string) => {
    setBusy(`delete:${id}`);
    const refusal = await props.onDelete(id);
    setBusy(null);
    setError(refusal);
  };
  return (
    <section aria-label="Downloads" className="grid gap-2" data-testid="computer-downloads">
      <h2 className={tone.heading}>Downloads</h2>
      <ul className="m-0 grid list-none gap-2.5 p-0">
        {props.downloads.map((download) => {
          // Saved here just now, or before (the host's `saved`, so a reload still says where it went).
          const path = saved.get(download.id) ?? download.saved;
          return (
            <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5" data-download={download.id} data-state={download.state} data-testid="computer-download" key={download.id}>
              <FileDownIcon aria-hidden="true" className={cn("size-4 shrink-0", tone.faint)} />
              <span className="grid min-w-0 flex-1 basis-40">
                <span className={cn("truncate", tone.fg)} title={download.name}>
                  {download.name}
                </span>
                <span className={cn("truncate text-[12px]", tone.faint)}>{downloadMeta(download)}</span>
              </span>
              <span className="flex items-center gap-1.5 max-md:basis-full max-md:ps-7">
                {path !== null ? (
                  <span className={cn("inline-flex min-w-0 items-center gap-1 text-[12.5px]", tone.log)} data-testid="computer-download-saved" role="status">
                    <CheckIcon aria-hidden="true" className="size-3.5 shrink-0 text-success" />
                    <span className="truncate">Saved to {path}</span>
                  </span>
                ) : download.state === "done" ? (
                  <button className={PILL} data-testid="computer-download-save" disabled={!props.canOperate || busy !== null} onClick={() => void save(download.id)} type="button">
                    {busy === `save:${download.id}` ? "Saving…" : "Save to the Bot's folder"}
                  </button>
                ) : null}
                {download.state !== "in_progress" ? (
                  <button className={cn(PILL, tone.log)} data-testid="computer-download-delete" disabled={!props.canOperate || busy !== null} onClick={() => void remove(download.id)} type="button">
                    {busy === `delete:${download.id}` ? "Deleting…" : "Delete"}
                  </button>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
      {error ? (
        <p className={cn("m-0 text-[12.5px]", tone.log)} role="alert">
          {error}
        </p>
      ) : null}
      <p className={cn("m-0 text-[12px]", tone.faint)}>The Bot can't open these until you save one to its folder.</p>
    </section>
  );
}
