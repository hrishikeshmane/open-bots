/**
 * A list of a Bot's files (inbox/ or out/), shared by the details section and the Files page. Each
 * row follows T3's `DiscoveryListRow` (components/ui/discovery-list.tsx: icon, a `text-sm` name, one
 * `text-xs` muted line) without copying it: that row is one button, and a file row holds several
 * (preview, download, the reply that made it, remove), which can't nest inside a button.
 */
import { formatClock } from "@open-bots/bot-kit/chat";
import { formatFileSize, previewKind, type FileArea, type FileEntry } from "@open-bots/bot-kit/files";
import { fileCardIcon } from "@open-bots/bot-ui/chat/FileCard";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useRouter } from "@tanstack/react-router";
import { DownloadIcon, EyeIcon, FileArchiveIcon, FileIcon, FileImageIcon, FileSpreadsheetIcon, FileTextIcon, FileVideoIcon, MessageSquareTextIcon, Trash2Icon, type LucideIcon } from "lucide-react";
import { useState } from "react";

import { removeUpload } from "../../lib/files";
import { downloadFile, previewBotFile } from "./viewer";

import { appLocale } from "@open-bots/bot-kit/locale";
const ICONS: Readonly<Record<ReturnType<typeof fileCardIcon>, LucideIcon>> = {
  image: FileImageIcon,
  video: FileVideoIcon,
  pdf: FileTextIcon,
  text: FileTextIcon,
  table: FileSpreadsheetIcon,
  archive: FileArchiveIcon,
  file: FileIcon,
};

const when = (iso: string) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(appLocale(), { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
};

const ICON_ACTION = "press grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-row-hover hover:text-foreground max-md:size-11 [&_svg]:size-3.5 max-md:[&_svg]:size-4";

/** "Open in chat": the reply that made the file (`messagePath`), opened in this tab by the router. */
function ChatLink(props: { readonly link: FileMessageLink; readonly onOpen?: () => void }) {
  const router = useRouter();
  return (
    <a
      aria-label="Open in chat"
      className={ICON_ACTION}
      data-message-id={props.link.messageId}
      data-testid="file-row-chat"
      data-thread-id={props.link.threadId ?? "home"}
      href={props.link.href}
      onClick={(event) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        props.onOpen?.();
        router.history.push(props.link.href);
      }}
      title="Open in chat"
    >
      <MessageSquareTextIcon />
    </a>
  );
}

function IconAction(props: { readonly label: string; readonly onClick: () => void; readonly children: React.ReactNode; readonly testId: string; readonly tone?: "danger" }) {
  return (
    <button
      aria-label={props.label}
      className={cn(ICON_ACTION, props.tone === "danger" && "hover:text-destructive-foreground")}
      data-testid={props.testId}
      onClick={props.onClick}
      title={props.label}
      type="button"
    >
      {props.children}
    </button>
  );
}

/** The reply a file came from: its id (the chat view's assistant item id), its chat (null: the home chat) and its link. */
export interface FileMessageLink {
  readonly messageId: string;
  readonly threadId: string | null;
  readonly href: string;
}

/** How a row says when: the time of day (under a day header) or the date and time. */
export type FileRowTime = "clock" | "date";

function FileRow(props: { readonly slug: string; readonly area: FileArea; readonly file: FileEntry; readonly removable: boolean; readonly time: FileRowTime; readonly message: FileMessageLink | null; readonly onOpenChat?: () => void }) {
  const { file } = props;
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const Icon = ICONS[fileCardIcon(file.mime)];
  const target = { slug: props.slug, path: file.path, name: file.name, mime: file.mime };
  const canPreview = previewKind(file.mime) !== null;
  const shown = props.area === "out" ? file.path.slice("out/".length) : file.name;
  const at = props.time === "clock" ? formatClock(file.modifiedAt) : when(file.modifiedAt);
  const meta = [formatFileSize(file.size), at].filter((part) => part !== null && part !== "").join(" · ");
  return (
    // Rows off screen skip style and layout (frame-budget, 1,000 rows: style 121 → 26 ms, layout 70 → 17 ms).
    <div className="grid grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2 py-[6px] [contain-intrinsic-size:auto_32px] [content-visibility:auto] hover:bg-row-hover max-md:min-h-11" data-path={file.path} data-testid="file-row" role="listitem">
      <span aria-hidden="true" className="grid place-items-center text-muted-foreground [&_svg]:size-3.5 max-md:[&_svg]:size-4">
        <Icon />
      </span>
      <button
        className="min-w-0 text-start outline-none focus-visible:ring-1 focus-visible:ring-ring max-md:flex max-md:min-h-11 max-md:flex-col max-md:justify-center"
        data-testid="file-row-open"
        onClick={() => (canPreview ? previewBotFile(target) : void downloadFile(target))}
        type="button"
      >
        <span className="block truncate text-sm font-medium text-foreground max-md:text-[15px]" dir="auto" title={file.path}>
          {shown}
        </span>
        <span className={cn("block truncate text-xs max-md:text-[13px]", error ? "text-error-foreground" : "text-muted-foreground")} data-testid="file-row-meta">
          {error ?? meta}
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
              Delete
            </button>
            <button className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-row-hover max-md:min-h-11" onClick={() => setConfirming(false)} type="button">
              Keep
            </button>
          </>
        ) : (
          <>
            {props.message ? <ChatLink link={props.message} {...(props.onOpenChat ? { onOpen: props.onOpenChat } : {})} /> : null}
            {canPreview ? (
              <IconAction label={`Preview ${file.name}`} onClick={() => previewBotFile(target)} testId="file-row-preview">
                <EyeIcon />
              </IconAction>
            ) : null}
            <IconAction label={`Download ${file.name}`} onClick={() => void downloadFile(target)} testId="file-row-download">
              <DownloadIcon />
            </IconAction>
            {props.removable ? (
              <IconAction label={`Delete ${file.name}`} onClick={() => setConfirming(true)} testId="file-row-remove" tone="danger">
                <Trash2Icon />
              </IconAction>
            ) : null}
          </>
        )}
      </span>
    </div>
  );
}

export function FileRows(props: {
  readonly slug: string;
  readonly area: FileArea;
  readonly files: ReadonlyArray<FileEntry>;
  readonly limit?: number;
  readonly label: string;
  /** "clock" under a day header; the date and time elsewhere (the default). */
  readonly time?: FileRowTime;
  /** The reply each file came from, by path; a file without one shows no link. */
  readonly messages?: ReadonlyMap<string, FileMessageLink>;
  /** Before "Open in chat" navigates (the Bot panel's sheet closes on a phone). */
  readonly onOpenChat?: () => void;
}) {
  const shown = props.limit === undefined ? props.files : props.files.slice(0, props.limit);
  return (
    <div aria-label={props.label} className="-mx-2 grid gap-0.5" data-area={props.area} data-testid="file-rows" role="list">
      {shown.map((file) => (
        <FileRow area={props.area} file={file} key={file.path} message={props.messages?.get(file.path) ?? null} removable={props.area === "inbox"} slug={props.slug} time={props.time ?? "date"} {...(props.onOpenChat ? { onOpenChat: props.onOpenChat } : {})} />
      ))}
    </div>
  );
}
