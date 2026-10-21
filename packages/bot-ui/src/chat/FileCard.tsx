/**
 * A file in the chat (docs/hld/files.md): one the owner attached (in the Bot's inbox/, under their
 * bubble) or one the Bot delivered (in out/, under its reply). The name, what it is and its size,
 * Preview and Download. Props only; bot-web fetches, previews and saves.
 */
import { DownloadIcon, EyeIcon, FileArchiveIcon, FileIcon, FileImageIcon, FileSpreadsheetIcon, FileTextIcon, FileVideoIcon, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Spinner } from "../components/spinner";
import { cn } from "../lib/utils";

export type FileCardIcon = "image" | "video" | "pdf" | "text" | "table" | "archive" | "file";

const ICONS: Readonly<Record<FileCardIcon, LucideIcon>> = {
  image: FileImageIcon,
  video: FileVideoIcon,
  pdf: FileTextIcon,
  text: FileTextIcon,
  table: FileSpreadsheetIcon,
  archive: FileArchiveIcon,
  file: FileIcon,
};

/** The icon for a kind label ("PDF", "PNG image", "CSV"…) or a sniffed type. */
export function fileCardIcon(kindOrMime: string): FileCardIcon {
  const value = kindOrMime.toLowerCase();
  if (value.includes("image")) return "image";
  if (value.includes("video")) return "video";
  if (value === "pdf" || value === "application/pdf") return "pdf";
  if (value === "csv" || value === "tsv" || value === "text/csv" || value === "text/tab-separated-values") return "table";
  if (value === "zip" || value === "application/zip") return "archive";
  if (value === "text" || value === "markdown" || value.startsWith("text/")) return "text";
  return "file";
}

function Action(props: { readonly label: string; readonly onClick: () => void; readonly children: ReactNode; readonly testId: string; readonly disabled?: boolean | undefined }) {
  return (
    <button
      aria-label={props.label}
      className="press grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-row-hover hover:text-foreground disabled:opacity-50 max-md:size-11 [&_svg]:size-4"
      data-testid={props.testId}
      disabled={props.disabled}
      onClick={props.onClick}
      title={props.label}
      type="button"
    >
      {props.children}
    </button>
  );
}

export function FileCard(props: {
  readonly name: string;
  /** "PDF · 240 KB"; null while unknown. */
  readonly meta: string | null;
  readonly icon: FileCardIcon;
  /** Where it is, for the tooltip ("out/q3/report.pdf"). */
  readonly path: string;
  readonly onPreview?: (() => void) | undefined;
  readonly onDownload?: (() => void) | undefined;
  readonly busy?: boolean | undefined;
  /** Why it can't be opened ("Not in out/ yet"). */
  readonly problem?: string | null | undefined;
  readonly className?: string | undefined;
}) {
  const Icon = ICONS[props.icon];
  const open = props.onPreview ?? props.onDownload;
  return (
    <div
      className={cn(
        "group/file flex w-72 max-w-full min-w-0 items-center gap-2.5 rounded-xl border border-border-soft bg-surface py-1.5 ps-1.5 pe-1 text-start max-md:w-full",
        props.problem && "border-dashed",
        props.className,
      )}
      data-problem={props.problem ? "" : undefined}
      data-testid="file-card"
      title={props.path}
    >
      <button
        className="press flex min-w-0 flex-1 items-center gap-2.5 rounded-lg py-0.5 ps-0.5 text-start disabled:cursor-default max-md:min-h-11"
        data-testid="file-card-open"
        disabled={!open || props.busy}
        onClick={open}
        type="button"
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-bot-tint text-strong [&_svg]:size-4.5">
          {props.busy ? <Spinner className="size-4" /> : <Icon aria-hidden="true" />}
        </span>
        <span className="grid min-w-0 gap-px">
          <span className="truncate text-[13px] font-medium text-strong max-md:text-sm" data-testid="file-card-name" dir="auto">
            {props.name}
          </span>
          <span className={cn("truncate text-[11.5px] max-md:text-[12.5px]", props.problem ? "text-warning-foreground" : "text-faint")} data-testid="file-card-meta">
            {props.problem ?? props.meta ?? " "}
          </span>
        </span>
      </button>
      {props.onPreview ? (
        <Action disabled={props.busy} label={`Preview ${props.name}`} onClick={props.onPreview} testId="file-card-preview">
          <EyeIcon />
        </Action>
      ) : null}
      {props.onDownload ? (
        <Action disabled={props.busy} label={`Download ${props.name}`} onClick={props.onDownload} testId="file-card-download">
          <DownloadIcon />
        </Action>
      ) : null}
    </div>
  );
}

/** Cards in a column, under a bubble (`end`) or a reply (`start`). */
export function FileCardList(props: { readonly align: "start" | "end"; readonly children: ReactNode }) {
  return (
    <div className={cn("flex flex-col gap-1.5 max-md:w-[82%]", props.align === "end" ? "items-end self-end" : "mt-2 items-start max-md:w-full")} data-testid="file-cards">
      {props.children}
    </div>
  );
}
