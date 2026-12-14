/**
 * Files in a Bot's chat (docs/hld/files.md): cards under the owner's bubble for what they attached
 * (the message's `[file] inbox/…` lines, bot-kit files) and under a reply for each `out/` file it
 * links. One lookup per chat of the files its replies link (by path, never the folder's capped
 * listing) gives their cards a type and size, and says when a linked file isn't there (yet).
 */
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { fileKindLabel, formatFileSize, MAX_FILE_LOOKUPS, outFileRefs, previewKind, splitFileTrailers, type FileEntry, type InboxFileRef } from "@open-bots/bot-kit/files";
import { FileCard, FileCardList, fileCardIcon } from "@open-bots/bot-ui/chat/FileCard";
import { createContext, use, useMemo, useState, type ReactNode } from "react";

import { useBotFiles } from "../../lib/files";
import { createMatches } from "./feedTail";
import { downloadFile, previewBotFile } from "../files/viewer";
import { useIsPhoneCredential } from "../../connection/control";

interface ChatFiles {
  readonly slug: string;
  /** The Bot's out/ by path; null until listed (or when nothing links there). */
  readonly out: ReadonlyMap<string, FileEntry> | null;
  /** The paths that lookup asked for (older links past MAX_FILE_LOOKUPS: unknown, still openable). */
  readonly looked: ReadonlySet<string>;
  readonly outError: string | null;
}

const ChatFilesContext = createContext<ChatFiles | null>(null);

// A row object is stable while it doesn't change (rowElements): its links are read once.
const linksOf = new WeakMap<object, string>();
function rowLinks(row: Extract<BotFeedRow, { kind: "assistant" }>): string {
  let links = linksOf.get(row);
  if (links === undefined) {
    links = row.streaming ? "" : outFileRefs(row.text).map((ref) => ref.path).join("\n");
    linksOf.set(row, links);
  }
  return links;
}

/** Files for the chat's rows: `slug` null outside a Bot (a raw thread has no Bot folder). */
export function ChatFilesProvider(props: { readonly slug: string | null; readonly rows: ReadonlyArray<BotFeedRow>; readonly children: ReactNode }) {
  // The newest MAX_FILE_LOOKUPS linked paths, looked up again whenever a finished reply links something new.
  // The replies that link something, found again only among the rows a streamed chunk changed (feedTail.ts).
  const linking = useState(() => createMatches<BotFeedRow>((row) => row.kind === "assistant" && rowLinks(row) !== ""))[0];
  const links = useMemo(() => {
    const paths = [...new Set(linking(props.rows).flatMap((index) => rowLinks(props.rows[index] as Extract<BotFeedRow, { kind: "assistant" }>).split("\n")))];
    return paths.slice(-MAX_FILE_LOOKUPS);
  }, [props.rows, linking]);
  const linksKey = links.join("\n");
  const slug = props.slug ?? "";
  const { list } = useBotFiles(slug, "out", { enabled: slug !== "" && links.length > 0, paths: links });
  const out = useMemo(() => (list.status === "ready" ? new Map(list.files.map((file) => [file.path, file])) : null), [list]);
  const looked = useMemo(() => new Set(linksKey === "" ? [] : linksKey.split("\n")), [linksKey]);
  const outError = list.status === "error" ? list.error : null;
  const value = useMemo<ChatFiles | null>(() => (props.slug ? { slug: props.slug, out, looked, outError } : null), [props.slug, out, looked, outError]);
  return <ChatFilesContext value={value}>{props.children}</ChatFilesContext>;
}

/** The user's text without its file lines, and their cards; the text as is outside a Bot. */
export function useUserFiles(text: string): { readonly text: string; readonly cards: ReactNode } {
  const files = use(ChatFilesContext);
  const split = useMemo(() => splitFileTrailers(text), [text]);
  if (files === null || split.files.length === 0) return { text, cards: null };
  return {
    text: split.text,
    cards: (
      <FileCardList align="end">
        {split.files.map((file) => (
          <InboxCard file={file} key={file.path} slug={files.slug} />
        ))}
      </FileCardList>
    ),
  };
}

// A kind the line names that says how the card opens (a PDF in a new tab; a video in the viewer).
const MIME_OF_KIND: Readonly<Record<string, string>> = { PDF: "application/pdf", "MP4 video": "video/mp4", "MOV video": "video/quicktime", "WebM video": "video/webm" };

function InboxCard(props: { readonly slug: string; readonly file: InboxFileRef }) {
  const { file } = props;
  // A phone sends files but doesn't open inbox/ (the computer's: files.mjs FILE_ROUTE_SCOPES).
  const phone = useIsPhoneCredential();
  const target = { slug: props.slug, path: file.path, name: file.name, mime: MIME_OF_KIND[file.kind] ?? null };
  return (
    <FileCard
      icon={fileCardIcon(file.kind)}
      meta={`${file.kind} · ${file.size}${phone ? " · open it on your computer" : ""}`}
      name={file.name}
      onDownload={phone ? undefined : () => void downloadFile(target)}
      onPreview={phone ? undefined : () => previewBotFile(target)}
      path={file.path}
    />
  );
}

/** Cards for the out/ files a finished reply links. */
export function OutFileCards(props: { readonly text: string; readonly streaming: boolean }) {
  const files = use(ChatFilesContext);
  const refs = useMemo(() => (props.streaming ? [] : outFileRefs(props.text)), [props.text, props.streaming]);
  if (files === null || refs.length === 0) return null;
  return (
    <FileCardList align="start">
      {refs.map((ref) => {
        const entry = files.out?.get(ref.path) ?? null;
        // Not there when the lookup asked for it and it wasn't found; a link past the lookup's cap is just unknown.
        const missing = files.out !== null && entry === null && files.looked.has(ref.path);
        const target = { slug: files.slug, path: ref.path, name: ref.name, mime: entry?.mime ?? null };
        return (
          <FileCard
            icon={fileCardIcon(entry?.mime ?? ref.name.split(".").at(-1) ?? "")}
            key={ref.path}
            meta={entry ? `${fileKindLabel(entry.mime, entry.name)} · ${formatFileSize(entry.size)}` : files.out === null ? (files.outError ?? null) : null}
            name={ref.name}
            onDownload={missing ? undefined : () => void downloadFile(target)}
            onPreview={missing || (entry !== null && previewKind(entry.mime) === null) ? undefined : () => previewBotFile(target)}
            path={ref.path}
            problem={missing ? "Not found in out/" : null}
          />
        );
      })}
    </FileCardList>
  );
}
