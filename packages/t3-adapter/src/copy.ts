/**
 * The server's own words, as OpenBots says them. T3 is an internal abstraction (docs/build/PLAN.md),
 * so text the server itself writes and a person reads goes through here, at the boundary:
 *
 *   serverSentence(text)  only a whole sentence of T3's own (SENTENCES), else the text as it is:
 *                         for rows that may carry the Bot's words (an activity row's summary, a
 *                         notice, an error's message), which are never rewritten inside
 *   serverNote(detail)    a restart row's detail: only T3's own first line; the work it lists
 *                         ("- command: <label>") stays as the Bot wrote it
 *   withoutSenderNote(text, streaming)  a reply (or a preview of one) without the line T3 puts
 *                         before a prompt nobody typed, should the Bot repeat it
 *   withoutSenderNoteSnippet(snippet)  the same for a search snippet of a reply (flattened, cut)
 *   serverCopy(text)      T3's own fixed strings (its errors, provider messages, tool labels): the
 *                         sentences, then "T3 Code" / "the T3 server" as "the server" and its
 *                         "thread" as "chat", never inside quotes, a path, a file name or an id
 *
 * Pure; the same string when there is nothing to change. A bare "T3" is never rewritten (it may be
 * anything: `ls T3`, "Compare T3 and T4"), nor are `thread:<uuid>`, `t3_thread_send`, `/threads/`,
 * `thread.updated`, `T3CODE_HOME`, `T3 Connect` or a lowercase `t3` (`npx t3`, `~/.t3`).
 */

/** Whole sentences T3 writes, mapped to OpenBots copy (chips have no final period). */
const SENTENCES: ReadonlyArray<readonly [RegExp, string]> = [
  // orchestration-v2/RestartContinuation.ts: the work-log row of a turn a server restart picked up.
  [/^T3 Code restarted and resumed this turn\.?$/, "The server restarted and picked this up again"],
  [/^T3 Code restarted and stopped background work\.?$/, "The server restarted and stopped its background work"],
  // orchestration-v2/UserFacingErrors.ts: a write the server's database refused. T3's sentences name
  // an error code, "the machine running the server" and its logs; matched by the code, so a
  // rewording of the rest is still caught.
  [/^The T3 Code server\b.*\(SQLITE_FULL\)/s, "Your computer's disk is full, so this wasn't saved. Free up some space on it, then try again."],
  [/^The T3 Code server\b.*\(SQLITE_(?:IOERR|CANTOPEN)\)/s, "OpenBots couldn't save this on your computer. Check that its disk has free space, then try again."],
  [/^The T3 Code server\b.*\(SQLITE_READONLY\)/s, "OpenBots can't save on your computer: its data folder or disk is read-only. Make it writable, then try again."],
  [/^The T3 Code server\b.*\(SQLITE_(?:BUSY|LOCKED)\)/s, "OpenBots is busy saving something else. Wait a moment, then try again."],
  [/^The T3 Code server\b.*\(SQLITE_(?:CORRUPT|NOTADB)\)/s, "OpenBots' data on your computer looks damaged. Don't delete anything yet: `openbots logs` on your computer says more."],
  [/^The T3 Code server could not complete this database request\b/, "OpenBots couldn't save this on your computer. Try again; if it fails again, `openbots logs` on your computer says why."],
];

/**
 * RestartBackgroundNote.ts: the stable start of a restart row's detail's first line (the list of
 * cancelled work follows). T3 rewords the rest ("It will not report back:", .3348's "It will not
 * report back on its own, so resume or restart what you still need…"), so only this is matched and
 * the whole line, T3's own, goes through serverCopy.
 */
// t3-copy-ok: T3's own words, only matched so they are replaced, never shown.
const RESTART_NOTE_START = "Note: the T3 server restarted,";

/** "T3 Code", "T3 Code server", "the T3 server", "a T3 Code …"; never a bare "T3", never "T3 Connect" (T3's relay). */
const PRODUCT = /\b(?:([Tt]he|[Aa]n?)\s+)?T3(?:\s+Code(?:\s+[Ss]erver)?|\s+[Ss]erver)\b(?!\s+Connect)/g;
/** The word, never inside an id. */
const THREAD = /(?<![\w:/.-])(t)hread(s?)(?![\w:/-]|\.\w)/gi;
/** What follows a word that is part of a file's name ("thread notes.md"): it stays too. */
const FILE_NEXT = /^\s+[\w-]+\.[A-Za-z0-9]{1,8}\b/;
/** What is never rewritten: quoted text, a path, a file name. */
const KEPT = /"[^"\n]*"|“[^”\n]*”|(?<!\w)'[^'\n]*'(?!\w)|‘[^’\n]*’|`[^`\n]*`|\S*[\\/]\S*|\S+\.[A-Za-z0-9]{1,8}\b/g;

/** A command line, not a sentence ("grep -rn thread src/", "cat ./notes"): kept whole. */
const COMMAND = /^[a-z][\w.-]*\s+(?:-{1,2}\w|\S*[\\/])/;

/** At the start of the text or of a sentence. */
const sentenceStart = (text: string, index: number) => /(?:^|[.!?]\s+|\n\s*)$/.test(text.slice(0, index));

function sentence(text: string): string | null {
  const trimmed = text.trim();
  for (const [pattern, replacement] of SENTENCES) if (pattern.test(trimmed)) return replacement;
  return null;
}

/** A whole sentence of T3's own in OpenBots' words; any other text exactly as it is. */
export function serverSentence(text: string): string;
export function serverSentence(text: string | null): string | null;
export function serverSentence(text: string | null): string | null {
  return text === null ? null : (sentence(text) ?? text);
}

/**
 * A failure as the provider worded it. From v0.1.18 the server names whom it quotes ("Claude Code:
 * API Error: 529 …"); the card names the provider itself, and what a failure means is read from how
 * the provider's own words begin (bot-kit providerErrors.ts, routines/outcome.ts).
 */
export function providerWords(message: string): string;
export function providerWords(message: string | null): string | null;
export function providerWords(message: string | null): string | null {
  return message === null ? null : serverSentence(message.replace(/^Claude Code: (?=\S)/, ""));
}

/** A restart row's detail: T3's fixed first line in OpenBots' words, the rest (the Bot's work) as it is. */
export function serverNote(detail: string | null): string | null {
  if (detail === null) return null;
  const end = detail.indexOf("\n");
  const first = end === -1 ? detail : detail.slice(0, end);
  return first.startsWith(RESTART_NOTE_START) ? `${serverCopy(first)}${end === -1 ? "" : detail.slice(end)}` : detail;
}

/** T3's own fixed text with its names and its "thread" in OpenBots' words (never inside quotes, paths or file names). */
export function serverCopy(text: string): string;
export function serverCopy(text: string | null): string | null;
export function serverCopy(text: string | null): string | null {
  if (text === null || !/T3|thread/i.test(text)) return text;
  const whole = sentence(text);
  if (whole !== null) return whole;
  if (COMMAND.test(text.trimStart())) return text;
  let out = "";
  let at = 0;
  // A stretch between kept parts: names first (indices into the original text), then the word
  // (what follows it: the rest of this stretch, then the text after it).
  const free = (part: string, offset: number) => {
    const after = text.slice(offset + part.length);
    return part
      .replace(PRODUCT, (_match, article: string | undefined, index: number) => {
        const noun = article !== undefined && /^an?$/i.test(article) ? "a server" : "the server";
        return sentenceStart(text, offset + index) ? `${noun[0]!.toUpperCase()}${noun.slice(1)}` : noun;
      })
      .replace(THREAD, (match: string, t: string, plural: string, index: number, current: string) =>
        FILE_NEXT.test(current.slice(index + match.length) + after) ? match : `${t === "T" ? "C" : "c"}hat${plural}`,
      );
  };
  for (const kept of text.matchAll(KEPT)) {
    out += free(text.slice(at, kept.index), at) + kept[0];
    at = kept.index + kept[0].length;
  }
  return out + free(text.slice(at), at);
}

/**
 * contracts orchestrationV2.ts `withMessageSenderNote`: the line the server puts before a routine's
 * prompt, a message another chat's agent sent (a handoff) or one that came through its tools. The
 * model reads it; the persona (bot-kit persona.ts) tells a Bot never to repeat it, and a reply that
 * does anyway shows without it: in the feed and the sidebar (a line of its own, SENDER_NOTE_LINE),
 * in a search snippet (flattened and cut, withoutSenderNoteSnippet), and so in everything the
 * launcher relays (Slack, Telegram, a room, a handoff's answer), which reads replies through
 * `toThreadChatView`. Only the server's exact wording: each note is its fixed words and the ids it
 * quotes (JSON strings: no quote or line break inside), written once here.
 */
const QUOTED = Symbol("a quoted id");
type NotePart = string | typeof QUOTED;
// T3's own words, only matched so they are removed, never shown (each line marked for the copy guard).
const SENDER_NOTES: ReadonlyArray<ReadonlyArray<NotePart>> = [
  ["[T3 Code: scheduled task ", QUOTED, " sent this prompt, not the user typing in this chat.]"], // t3-copy-ok: removed, never shown
  ["[T3 Code: the agent in T3 thread ", QUOTED, " sent this message, not the user.]"], // t3-copy-ok thread-copy-ok: removed, never shown
  ["[T3 Code: the agent in T3 thread ", QUOTED, " on linked environment ", QUOTED, " sent this message, not the user.]"], // t3-copy-ok thread-copy-ok: removed, never shown
  ["[T3 Code: this message came through T3 Code's tools, not from the user typing in this chat.]"], // t3-copy-ok: removed, never shown
];
const QUOTED_SOURCE = '"[^"\\n]*"';
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const partSource = (part: NotePart) => (part === QUOTED ? QUOTED_SOURCE : escaped(part));
const any = (sources: ReadonlyArray<string>) => `(?:${sources.join("|")})`;
/**
 * Every non-empty start of one part (a snippet's end is cut anywhere), and every end of one that
 * begins a word (a snippet starts at a word: T3 moves its start past the first space in the 24
 * characters before the match), or anywhere in an id (a long one has no space in those 24).
 */
const partStarts = (part: NotePart) => (part === QUOTED ? ['"[^"\\n]*"?'] : Array.from({ length: part.length }, (_, end) => escaped(part.slice(0, end + 1))));
const partEnds = (part: NotePart) => (part === QUOTED ? ['"?[^"\\n]*"'] : Array.from({ length: part.length }, (_, start) => start).filter((start) => start === 0 || part[start - 1] === " ").map((start) => escaped(part.slice(start))));
/** A whole note. */
const NOTE_SOURCE = any(SENDER_NOTES.map((parts) => parts.map(partSource).join("")));
/** A start of a note, as a snippet cut at its end shows it ("[T3 Code: sched…"). */
const NOTE_START_SOURCE = any(SENDER_NOTES.flatMap((parts) => parts.flatMap((part, index) => partStarts(part).map((start) => parts.slice(0, index).map(partSource).join("") + start))));
/** An end of a note from one of its words, as a snippet cut at its start shows it ("…typing in this chat.]"). */
const NOTE_END_SOURCE = any(SENDER_NOTES.flatMap((parts) => parts.flatMap((part, index) => partEnds(part).map((end) => end + parts.slice(index + 1).map(partSource).join("")))));

/** A note on a line of its own (spaces around it allowed). */
const SENDER_NOTE_LINE = new RegExp(`^[^\\S\\n]*${NOTE_SOURCE}[^\\S\\n]*$`);
// t3-copy-ok: the start of that line, hidden while a reply streams in.
const SENDER_NOTE_START = "[T3 Code: ";

/** A reply without the server's sender line (see SENDER_NOTE_LINE); while it streams, without a last line that may become one. */
export function withoutSenderNote(text: string, streaming = false): string {
  if (!text.includes("[")) return text;
  const lines = text.split("\n");
  let kept = lines.filter((line) => !SENDER_NOTE_LINE.test(line));
  if (streaming) {
    const last = (kept.at(-1) ?? "").trimStart();
    if (last !== "" && !last.includes("]") && (SENDER_NOTE_START.startsWith(last) || last.startsWith(SENDER_NOTE_START))) kept = [...kept.slice(0, -1), ""];
  }
  if (kept.length === lines.length && kept.at(-1) === lines.at(-1)) return text;
  // The blank lines the note left: none at the start, at most one blank line where it was.
  return kept.join("\n").replace(/^\s*\n/, "").replace(/\n{3,}/g, "\n\n");
}

/** In a snippet (T3's ThreadSearch `buildSearchSnippet`: whitespace collapsed to single spaces, "…" where it was cut): a whole note between spaces or cuts, one the cut began inside, one it ended inside. */
const SNIPPET_WHOLE = new RegExp(`(?<=^|…| )${NOTE_SOURCE}(?= |…|$)`, "g");
const SNIPPET_CUT_START = new RegExp(`^…${NOTE_END_SOURCE}(?= |…|$)`);
const SNIPPET_CUT_END = new RegExp(`^${NOTE_START_SOURCE}…$`);

/**
 * A search snippet of a reply without the server's sender line (the same notes as
 * withoutSenderNote). A snippet has no lines left, so a note anywhere in it goes; "…" stays where
 * the text was cut. The same string when there is none.
 */
export function withoutSenderNoteSnippet(snippet: string): string {
  if (!snippet.includes("]") && !snippet.endsWith("…")) return snippet;
  let kept = snippet.replace(SNIPPET_CUT_START, "…").replace(SNIPPET_WHOLE, "");
  // A note's "[" is its only one, so a note the cut ended inside starts at the last "[". Shorter
  // than "[T3" it names nothing, and may be anything ("see […").
  const open = kept.lastIndexOf("[");
  if (open !== -1 && kept.length - open > 3 && (open === 0 || kept[open - 1] === " " || kept[open - 1] === "…") && SNIPPET_CUT_END.test(kept.slice(open))) kept = `${kept.slice(0, open)}…`;
  if (kept === snippet) return snippet;
  return kept.replace(/ {2,}/g, " ").replace(/^(…?) /, "$1").replace(/ (…?)$/, "$1");
}
