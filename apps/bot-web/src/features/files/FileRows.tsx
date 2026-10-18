/** A list of a Bot's files (inbox/ or out/), shared by the details section and the Files page. */
import { fileKindLabel, formatFileSize, previewKind, type FileArea, type FileEntry } from "@open-bots/bot-kit/files";
import { fileCardIcon } from "@open-bots/bot-ui/chat/FileCard";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { DownloadIcon, EyeIcon, FileArchiveIcon, FileIcon, FileImageIcon, FileSpreadsheetIcon, FileTextIcon, Trash2Icon, type LucideIcon } from "lucide-react";
import { useState } from "react";

import { removeUpload } from "../../lib/files";
import { downloadFile, previewBotFile } from "./viewer";

const ICONS: Readonly<Record<ReturnType<typeof fileCardIcon>, LucideIcon>> = {
  image: FileImageIcon,
  pdf: FileTextIcon,
  text: FileTextIcon,
  table: FileSpreadsheetIcon,
  archive: FileArchiveIcon,
  file: FileIcon,
};

const when = (iso: string) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
};

function IconAction(props: { readonly label: string; readonly onClick: () => void; readonly children: React.ReactNode; readonly testId: string; readonly tone?: "danger" }) {
  return (
    <button
      aria-label={props.label}
      className={cn(
        "press grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-row-hover hover:text-foreground max-md:size-11 [&_svg]:size-3.5 max-md:[&_svg]:size-4",
        props.tone === "danger" && "hover:text-destructive-foreground",
      )}
      data-testid={props.testId}
      onClick={props.onClick}
      title={props.label}
      type="button"
    >
      {props.children}
    </button>
  );
}

function FileRow(props: { readonly slug: string; readonly area: FileArea; readonly file: FileEntry; readonly removable: boolean }) {
  const { file } = props;
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const Icon = ICONS[fileCardIcon(file.mime)];
  const target = { slug: props.slug, path: file.path, name: file.name, mime: file.mime };
  const canPreview = previewKind(file.mime) !== null;
  const shown = props.area === "out" ? file.path.slice("out/".length) : file.name;
  return (
    <div className="grid grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-lg px-2 py-[6px] hover:bg-row-hover max-md:min-h-11" data-path={file.path} data-testid="file-row" role="listitem">
      <span aria-hidden="true" className="grid place-items-center text-muted-foreground [&_svg]:size-3.5 max-md:[&_svg]:size-4">
        <Icon />
      </span>
      <button
        className="min-w-0 text-start outline-none focus-visible:ring-1 focus-visible:ring-ring"
        data-testid="file-row-open"
        onClick={() => (canPreview ? previewBotFile(target) : void downloadFile(target))}
        type="button"
      >
        <b className="block truncate text-[13px] font-medium text-strong max-md:text-[15px]" dir="auto" title={file.path}>
          {shown}
        </b>
        <span className={cn("block truncate text-xs max-md:text-[13px]", error ? "text-error-foreground" : "text-muted-foreground")}>
          {error ?? `${fileKindLabel(file.mime, file.name)} · ${formatFileSize(file.size)} · ${when(file.modifiedAt)}`}
        </span>
      </button>
      <span className="flex items-center gap-0.5">
        {confirming ? (
          <>
            <button
              className="rounded-md px-2 py-1 text-xs font-medium text-destructive-foreground hover:bg-row-hover max-md:min-h-11"
              data-testid="file-row-remove-confirm"
              onClick={() => {
                setConfirming(false);
                void removeUpload(props.slug, file.name).then(setError);
              }}
              type="button"
            >
              Remove
            </button>
            <button className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-row-hover max-md:min-h-11" onClick={() => setConfirming(false)} type="button">
              Keep
            </button>
          </>
        ) : (
          <>
            {canPreview ? (
              <IconAction label={`Preview ${file.name}`} onClick={() => previewBotFile(target)} testId="file-row-preview">
                <EyeIcon />
              </IconAction>
            ) : null}
            <IconAction label={`Download ${file.name}`} onClick={() => void downloadFile(target)} testId="file-row-download">
              <DownloadIcon />
            </IconAction>
            {props.removable ? (
              <IconAction label={`Remove ${file.name}`} onClick={() => setConfirming(true)} testId="file-row-remove" tone="danger">
                <Trash2Icon />
              </IconAction>
            ) : null}
          </>
        )}
      </span>
    </div>
  );
}

export function FileRows(props: { readonly slug: string; readonly area: FileArea; readonly files: ReadonlyArray<FileEntry>; readonly limit?: number; readonly label: string }) {
  const shown = props.limit === undefined ? props.files : props.files.slice(0, props.limit);
  return (
    <div aria-label={props.label} className="-mx-2 grid gap-0.5" data-area={props.area} data-testid="file-rows" role="list">
      {shown.map((file) => (
        <FileRow area={props.area} file={file} key={file.path} removable={props.area === "inbox"} slug={props.slug} />
      ))}
    </div>
  );
}
