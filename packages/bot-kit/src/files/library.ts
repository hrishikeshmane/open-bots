/**
 * The Library (research 25 §5 #13; the Files page): a Bot's files by day, newest first, a search
 * by name, and which reply made each file in `out/` (the newest reply that links it, read with the
 * same parser the chat's file cards use).
 */
import { dayCaption, dayKey, epochOf } from "../chat/format.ts";
import { outFileRefs, type FileEntry } from "./index.ts";

/** One day of files: `key` the calendar day (YYYY-MM-DD in the clock's zone), "" for files with no readable time. */
export interface FileDay<F extends Pick<FileEntry, "path" | "modifiedAt"> = FileEntry> {
  readonly key: string;
  /** "Today", "Yesterday", "Monday", "Oct 12", "Oct 12, 2025"; "Earlier" for no readable time. */
  readonly caption: string;
  readonly files: ReadonlyArray<F>;
}

/** Newest first; the same time by path, so the order never flickers. */
function newestFirst<F extends Pick<FileEntry, "path" | "modifiedAt">>(files: ReadonlyArray<F>): ReadonlyArray<{ readonly file: F; readonly epoch: number | null }> {
  return files
    .map((file) => ({ file, epoch: epochOf(file.modifiedAt) }))
    .toSorted((a, b) => (b.epoch ?? Number.NEGATIVE_INFINITY) - (a.epoch ?? Number.NEGATIVE_INFINITY) || a.file.path.localeCompare(b.file.path));
}

/**
 * Files grouped by the calendar day they changed on, in a time zone (the chat's day captions,
 * bot-kit chat `dayCaption`), newest day first and newest file first within a day. A file with
 * no readable time goes last, under "Earlier".
 */
export function groupFilesByDay<F extends Pick<FileEntry, "path" | "modifiedAt">>(
  files: ReadonlyArray<F>,
  now: number,
  options: { readonly locale?: string; readonly timeZone?: string } = {},
): ReadonlyArray<FileDay<F>> {
  const days: Array<{ key: string; caption: string; files: F[] }> = [];
  for (const { file, epoch } of newestFirst(files)) {
    const key = epoch === null ? "" : dayKey(epoch, options.timeZone);
    let day = days.at(-1);
    if (day === undefined || day.key !== key) {
      day = { key, caption: epoch === null ? "Earlier" : dayCaption(epoch, now, options.locale, options.timeZone), files: [] };
      days.push(day);
    }
    day.files.push(file);
  }
  return days;
}

/** What a search matches in a file: its path inside its area (`charts/sales.csv`, `Q3 report.pdf`). */
export function fileSearchText(file: Pick<FileEntry, "path" | "name">): string {
  const slash = file.path.indexOf("/");
  return slash === -1 ? file.name : file.path.slice(slash + 1);
}

/** The files whose name (or folder inside out/) holds the query, case-insensitive; all of them for a blank query. */
export function filterFilesByName<F extends Pick<FileEntry, "path" | "name">>(files: ReadonlyArray<F>, query: string): ReadonlyArray<F> {
  const needle = query.trim().toLocaleLowerCase();
  if (needle === "") return files;
  return files.filter((file) => fileSearchText(file).toLocaleLowerCase().includes(needle));
}

/** A finished reply of a chat: `id` the one its link names (the Library: the reply's T3 `messageId`). */
export interface ReplyText {
  readonly id: string;
  readonly text: string;
  /** Still streaming: not read (its links can still change). */
  readonly streaming?: boolean;
}

/**
 * Which reply made each `out/` file: path → the id of the NEWEST reply that links it, from the
 * replies in timeline order (oldest first). Links inside code, and paths outside `out/`, don't
 * count (`outFileRefs`).
 */
export function outFileMessages(replies: Iterable<ReplyText>): ReadonlyMap<string, string> {
  const made = new Map<string, string>();
  for (const reply of replies) {
    if (reply.streaming === true) continue;
    for (const ref of outFileRefs(reply.text)) made.set(ref.path, reply.id);
  }
  return made;
}
