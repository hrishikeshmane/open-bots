/**
 * `/bots/:slug/memory`: every memory file of the Bot (MEMORY.md, USER.md, DREAMS.md, memory/**),
 * search across them (`projects.searchContents`, memory files only), read each as its entries with
 * "learned today" markers, and edit MEMORY.md, USER.md ("About you") and memory/ notes as text with
 * a conflict-safe save (the Bot may write while you edit). Persona and harness files never show here.
 */
import { restartNote } from "@open-bots/bot-kit/bots";
import { addedLines, isLearnedToday, memoryFileLabel, memoryImports, memorySearchGroups, neutralizeImport, parseMemoryEntries, type ImportVerdict, type MemoryAccess, type MemoryEntry } from "@open-bots/bot-kit/memory";
import { Button } from "@open-bots/bot-ui/components/button";
import { EmptyState } from "@open-bots/bot-ui/components/empty-state";
import { Input } from "@open-bots/bot-ui/components/input";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { Textarea } from "@open-bots/bot-ui/components/textarea";
import { namedClipboardTarget, useCopyToClipboard } from "@open-bots/bot-ui/hooks/useCopyToClipboard";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useParams } from "@tanstack/react-router";
import { FileTextIcon, SearchIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { PageBody } from "../../app/shell/PageHeader";
import { useShell } from "../../app/shell/ShellContext";
import { t3 } from "../../connection/client";
import { runCommand } from "../../lib/commands";
import { PHONE_INPUT, PHONE_TAP } from "../connection/ui";
import { BotPageHeader } from "./BotPageHeader";
import { refreshMemory, saveMemoryFile, useMemory, type MemoryFile, type MemorySnapshot, type MemoryTarget } from "./memoryStore";
import { useMemoryTarget, useMemoryWrites } from "./MemorySection";
import { PILL } from "../settings/rows";
import { unshownBotLine, useDetailsBot, type DetailsBot } from "./useDetailsBot";
import { RetryBotRead } from "./useSelectedBot";
import { browserZone, useMinuteNow } from "./ui";

/** "Saved", what the save kept as text, and when the Bot sees it (a USER.md/MEMORY.md save restarts its sessions). */
function savedText(escapedImports: number, sessions: Parameters<typeof restartNote>[0]): string {
  const escaped = escapedImports > 0 ? ` · ${escapedImports === 1 ? "an @ mention" : `${escapedImports} @ mentions`} kept as text (\\@), so Claude won't import a file` : "";
  const note = restartNote(sessions);
  return `Saved${escaped}${note ? ` · ${note}` : ""}`;
}

/** Why a listed file can't be edited here (the panel writes MEMORY.md, USER.md and memory/ Markdown notes only). */
function viewOnlyReason(path: string, access: MemoryAccess): string {
  if (access !== "view") return "";
  if (path === "DREAMS.md") return "View only: the Bot's own reflections";
  return "View only: this page edits Markdown (.md) notes";
}

type SearchState = { readonly status: "idle" } | { readonly status: "searching"; readonly query: string } | { readonly status: "done"; readonly query: string; readonly groups: ReturnType<typeof memorySearchGroups<SearchMatch>>; readonly truncated: boolean } | { readonly status: "error"; readonly query: string; readonly error: string };
type SearchMatch = { readonly path: string; readonly line: number; readonly text: string; readonly ranges: ReadonlyArray<{ readonly start: number; readonly end: number }> };

function useMemorySearch(target: MemoryTarget, query: string): SearchState {
  const [state, setState] = useState<SearchState>({ status: "idle" });
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setState({ status: "idle" });
      return;
    }
    setState({ status: "searching", query: trimmed });
    let cancelled = false;
    const id = window.setTimeout(() => {
      void runCommand(t3.files.search, { environmentId: target.environmentId, workspaceRoot: target.workspaceRoot, query: trimmed, limit: 200 }).then((result) => {
        if (cancelled) return;
        setState(result.ok ? { status: "done", query: trimmed, groups: memorySearchGroups(result.value.matches), truncated: result.value.truncated } : { status: "error", query: trimmed, error: result.error });
      });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(id);
    };
  }, [query, target.environmentId, target.workspaceRoot]);
  return state;
}

function Highlighted(props: { readonly text: string; readonly ranges: SearchMatch["ranges"] }) {
  const parts: Array<ReactNode> = [];
  let at = 0;
  for (const [index, range] of props.ranges.entries()) {
    if (range.start > at) parts.push(props.text.slice(at, range.start));
    parts.push(
      <mark className="rounded-xs bg-bot-tint px-0.5 text-strong" key={index}>
        {props.text.slice(range.start, range.end)}
      </mark>,
    );
    at = range.end;
  }
  parts.push(props.text.slice(at));
  return <>{parts}</>;
}

/** A hit's line as the entry list reads it: its list or heading marker ("- ", "1. ", "## ") dropped, the highlights moved with it. */
function hitText(match: SearchMatch): Pick<SearchMatch, "text" | "ranges"> {
  const cut = /^\s*(?:[-*+]|\d{1,3}[.)]|#{1,6})\s+/.exec(match.text)?.[0].length ?? 0;
  return { text: match.text.slice(cut), ranges: match.ranges.filter((range) => range.end > cut).map((range) => ({ start: Math.max(0, range.start - cut), end: range.end - cut })) };
}

function FileList(props: { readonly memory: MemorySnapshot; readonly selected: string | null; readonly onSelect: (path: string) => void; readonly learned: ReadonlyMap<string, number> }) {
  return (
    <nav aria-label="Memory files" className="grid gap-0.5" data-testid="memory-files">
      {props.memory.files.map((file) => {
        const count = props.learned.get(file.path) ?? 0;
        return (
          <button
            aria-current={props.selected === file.path ? "page" : undefined}
            className={cn("grid w-full grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-2 rounded-lg px-2 py-1.5 text-start hover:bg-row-hover touch:min-h-11", props.selected === file.path && "bg-row-active shadow-row")}
            data-path={file.path}
            data-testid="memory-file"
            key={file.path}
            onClick={() => props.onSelect(file.path)}
            title={file.path}
            type="button"
          >
            <FileTextIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
            <span className="block min-w-0 truncate text-13 font-medium text-strong max-md:text-15">{memoryFileLabel(file.path)}</span>
            {count > 0 ? (
              <span className="inline-flex items-center gap-1 text-11 text-muted-foreground" title={`${count} learned today`}>
                <span aria-hidden="true" className="size-[5px] rounded-full bg-warning" />
                {count}
              </span>
            ) : file.access === "view" ? (
              <span className="text-11 text-faint">view</span>
            ) : (
              <span />
            )}
          </button>
        );
      })}
    </nav>
  );
}

type Merged = { readonly kind: "merged"; readonly merged: string; readonly theirs: string; readonly added: ReadonlyArray<string> };

type Conflict =
  | Merged
  /** The merge is in the editor; the pre-merge draft (and what it was based on) is kept for Undo, which offers the merge again. */
  | { readonly kind: "merge-loaded"; readonly added: ReadonlyArray<string>; readonly premerge: { readonly draft: string; readonly loaded: string }; readonly offer: Merged }
  | { readonly kind: "conflict"; readonly theirs: string; readonly conflicts: number }
  | { readonly kind: "gone" };

const linesWord = (count: number) => (count === 1 ? "1 line" : `${count} lines`);

const IMPORT_VERDICT: Readonly<Record<ImportVerdict, string>> = {
  memory: "a memory file",
  unlisted: "a file this panel doesn't show",
  outside: "outside the Bot folder",
  "dot-path": "a hidden file or folder",
  persona: "a persona or harness file",
  "not-a-path": "not a file path",
};

/**
 * The file's `@` imports: Claude loads each one into every session (CLAUDE.md imports MEMORY.md and
 * follows imports inside it). Unsafe ones are escaped on any save; Neutralize escapes one now.
 */
function ImportList(props: { readonly contents: string; readonly canNeutralize: boolean; readonly note: string | null; readonly busy: boolean; readonly onNeutralize: (site: number) => void }) {
  const imports = memoryImports(props.contents);
  if (imports.length === 0) return null;
  const unsafe = imports.filter((found) => !found.safe).length;
  return (
    <div className="grid gap-1 rounded-xl border border-border-soft px-3 py-2" data-testid="memory-imports">
      <div className="text-11.5 text-muted-foreground max-md:text-12.5">
        <span className="font-medium text-strong">@ imports</span> · Claude loads each of these with this file
        {unsafe > 0 ? (
          <span className="text-warning-foreground">
            {" "}
            · {unsafe === 1 ? "1 is" : `${unsafe} are`} not safe{props.canNeutralize ? " and will be neutralized on your next save" : ""}
          </span>
        ) : null}
      </div>
      {imports.map((found) => (
        <div className="flex min-h-7 items-center gap-2 text-12.5 touch:min-h-11" data-safe={found.safe} data-testid="memory-import" key={found.site}>
          <code className="min-w-0 truncate font-mono text-12 text-foreground">{found.token}</code>
          <span className={cn("shrink-0", found.safe ? "text-muted-foreground" : "text-warning-foreground")}>{IMPORT_VERDICT[found.verdict]}</span>
          {props.canNeutralize ? (
            <Button className={cn("ms-auto", PHONE_TAP)} data-testid="memory-neutralize" disabled={props.busy} onClick={() => props.onNeutralize(found.site)} size="xs" variant="ghost">
              Neutralize
            </Button>
          ) : null}
        </div>
      ))}
      {props.note ? <p className="text-11.5 text-muted-foreground">{props.note}</p> : null}
    </div>
  );
}

/** Settings' grouped card (features/settings/rows.tsx): the surface step, no border in dark, a hairline off the light canvas. */
const CARD = "min-w-0 overflow-hidden rounded-2xl border border-border-soft bg-surface text-foreground dark:border-transparent";

/**
 * The entry a search hit's line belongs to, or null on a heading, comment or blank line. An entry
 * knows only its first line, so a later line is its own when parsing through it changes the last entry.
 */
function entryHolding(file: MemoryFile, line: number): MemoryEntry | null {
  const starting = file.entries.find((entry) => entry.line === line);
  if (starting) return starting;
  const lines = file.contents.split(/\r?\n/);
  const through = parseMemoryEntries(file.path, lines.slice(0, line).join("\n")).at(-1);
  const before = parseMemoryEntries(file.path, lines.slice(0, line - 1).join("\n")).at(-1);
  if (!through || (through.line === before?.line && through.text === before.text)) return null;
  return file.entries.find((entry) => entry.line === through.line) ?? null;
}

/** Text that isn't a comment, a heading or an unanswered "- Name:" field (a file with no entries may still hold a code block). */
function hasText(contents: string): boolean {
  return contents
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .split(/\r?\n/)
    .some((line) => line.trim() !== "" && !/^\s{0,3}#{1,6}(?:\s|$)/.test(line) && !/:\s*$/.test(line));
}

function FileView(props: { readonly target: MemoryTarget; readonly botName: string; readonly file: MemoryFile; readonly ledger: MemorySnapshot["ledger"]; readonly focusLine: number | null; readonly writes: ReadonlyMap<string, string>; readonly onDirty: (dirty: boolean) => void }) {
  const { file } = props;
  const nowMs = useMinuteNow();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(file.contents);
  const [loaded, setLoaded] = useState(file.contents);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [message, setMessage] = useState<{ readonly tone: "ok" | "error"; readonly text: string } | null>(null);
  // "Copy mine" confirms: "Copied" for 1.5 s (T3's clipboard hook).
  const [copiedOnce, setCopiedOnce] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard({ timeout: 1_500, target: namedClipboardTarget("your edits"), onCopy: () => setCopiedOnce(true) });
  // Cancel with unsaved edits asks first, in place (QA-019).
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const entryRefs = useRef(new Map<number, HTMLElement>());
  const editorRef = useRef<HTMLTextAreaElement>(null);

  // The editor opens at the top of the file, caret first (not scrolled to the end).
  useEffect(() => {
    const editor = editorRef.current;
    if (!editing || !editor) return;
    editor.focus({ preventScroll: true });
    editor.setSelectionRange(0, 0);
    editor.scrollTop = 0;
  }, [editing]);
  const dirty = editing && draft !== loaded;
  useEffect(() => {
    if (!dirty) setConfirmDiscard(false);
  }, [dirty]);
  const stopEditing = () => {
    setConfirmDiscard(false);
    setEditing(false);
    setDraft(file.contents);
    setLoaded(file.contents);
    setConflict(null);
  };

  useEffect(() => props.onDirty(dirty), [dirty]); // eslint-disable-line react-hooks/exhaustive-deps

  // Follow the file while not editing (the Bot may write to it).
  useEffect(() => {
    if (!editing) {
      setDraft(file.contents);
      setLoaded(file.contents);
    }
  }, [file.contents, editing]);

  const focusedLine = useMemo(() => (props.focusLine === null ? null : (entryHolding(file, props.focusLine)?.line ?? null)), [file, props.focusLine]);
  useEffect(() => {
    if (focusedLine !== null) entryRefs.current.get(focusedLine)?.scrollIntoView({ block: "center" });
  }, [focusedLine, file.path]);

  useEffect(() => {
    if (message?.tone !== "ok") return;
    const id = window.setTimeout(() => setMessage(null), 3_000);
    return () => window.clearTimeout(id);
  }, [message]);

  const learnedLines = useMemo(() => {
    const lines = new Set<number>();
    for (const entry of file.entries) if (isLearnedToday(props.ledger, entry, { nowMs, timeZone: browserZone() })) lines.add(entry.line);
    return lines;
  }, [file.entries, props.ledger, nowMs]);

  const save = async (force = false, contents = draft, base = loaded) => {
    setBusy(true);
    setMessage(null);
    const outcome = await saveMemoryFile(props.target, file.path, base, contents, { force, writes: props.writes });
    setBusy(false);
    switch (outcome.kind) {
      case "saved":
        setConflict(null);
        setEditing(false);
        setLoaded(outcome.contents);
        setMessage({ tone: "ok", text: savedText(outcome.escapedImports, outcome.sessions) });
        return;
      case "merged":
        setConflict({ kind: "merged", merged: outcome.contents, theirs: outcome.theirs, added: addedLines(base, outcome.theirs) });
        return;
      case "conflict":
        setConflict({ kind: "conflict", theirs: outcome.theirs, conflicts: outcome.conflicts });
        return;
      case "gone":
        setConflict({ kind: "gone" });
        return;
      case "error":
        setMessage({ tone: "error", text: outcome.error });
    }
  };

  /** Escapes one import and saves (not editing): a Bot write meanwhile merges in, since the change is one character. */
  const neutralize = async (site: number) => {
    setBusy(true);
    setMessage(null);
    const options = { writes: props.writes };
    let outcome = await saveMemoryFile(props.target, file.path, file.contents, neutralizeImport(file.contents, site), options);
    if (outcome.kind === "merged") outcome = await saveMemoryFile(props.target, file.path, outcome.theirs, outcome.contents, options);
    setBusy(false);
    if (outcome.kind === "saved") {
      setLoaded(outcome.contents);
      const note = restartNote(outcome.sessions);
      setMessage({ tone: "ok", text: `${outcome.escapedImports > 0 ? `Neutralized, with ${outcome.escapedImports} more unsafe @ ${outcome.escapedImports === 1 ? "import" : "imports"}` : "Neutralized"}${note ? ` · ${note}` : ""}` });
    } else {
      setMessage({ tone: "error", text: outcome.kind === "error" ? outcome.error : outcome.kind === "gone" ? "This file is gone." : "This file changed meanwhile; try again." });
    }
  };

  const label = memoryFileLabel(file.path);
  const editable = file.access === "edit" && !file.truncated;
  const subtitle = file.truncated ? "Too large to show in full or edit here" : viewOnlyReason(file.path, file.access) || (file.entries.length > 0 ? `${file.entries.length} ${file.entries.length === 1 ? "entry" : "entries"}${learnedLines.size > 0 ? ` · ${learnedLines.size} learned today` : ""}` : "");

  return (
    <div className="flex min-h-0 min-w-0 flex-col gap-3" data-path={file.path} data-testid="memory-view">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <div className="truncate text-14 font-medium text-strong max-md:text-16" data-testid="memory-path" title={file.path}>
            {label}
          </div>
          {subtitle ? <div className="text-12 text-muted-foreground max-md:text-13">{subtitle}</div> : null}
        </div>
        {message ? (
          <span
            className={cn("text-xs enter-fade", message.tone === "ok" ? "text-success-foreground" : "text-error-foreground")}
            data-testid="memory-message"
            // A new message fades in again.
            key={message.text}
            role={message.tone === "error" ? "alert" : "status"}
          >
            {message.text}
          </span>
        ) : null}
        {editable && !editing ? (
          <Button className={cn(PILL, "bg-control")} data-testid="memory-edit" onClick={() => setEditing(true)} size="sm" variant="ghost">
            Edit as text
          </Button>
        ) : null}
        {editing && confirmDiscard ? (
          <div className="flex flex-wrap items-center gap-2" data-testid="memory-discard-confirm" role="group" aria-label="Discard your changes?">
            <span className="text-13 text-strong">Discard your changes?</span>
            <Button autoFocus className={cn(PILL, "bg-control")} data-testid="memory-keep-editing" onClick={() => setConfirmDiscard(false)} size="sm" variant="ghost">
              Keep editing
            </Button>
            <Button className={PILL} data-testid="memory-discard" onClick={stopEditing} size="sm" variant="destructive">
              Discard
            </Button>
          </div>
        ) : editing ? (
          <>
            <Button
              className={PILL}
              data-testid="memory-cancel"
              disabled={busy}
              onClick={() => (dirty ? setConfirmDiscard(true) : stopEditing())}
              size="sm"
              variant="ghost"
            >
              Cancel
            </Button>
            <Button className={PILL} busy={busy} data-testid="memory-save" disabled={!dirty} onClick={() => void save()} size="sm">
              {busy ? "Saving…" : "Save"}
            </Button>
          </>
        ) : null}
      </div>
      {conflict ? (
        <div className="grid gap-2 rounded-xl bg-warning-surface px-3.5 py-3 text-13 enter-drop" data-testid="memory-conflict" data-kind={conflict.kind} role="alert">
          <p className="text-strong">
            {conflict.kind === "merged"
              ? `This file changed while you were editing: the Bot added ${linesWord(conflict.added.length)}. Your edits merge cleanly with it.`
              : conflict.kind === "merge-loaded"
                ? `The editor now has your edits plus the Bot's ${linesWord(conflict.added.length)}. Save to keep both, or undo.`
                : conflict.kind === "conflict"
                  ? "This file changed while you were editing, and both of you changed the same lines."
                  : "This file was removed while you were editing."}
          </p>
          {(conflict.kind === "merged" || conflict.kind === "merge-loaded") && conflict.added.length > 0 ? (
            <ul className="grid gap-0.5 rounded-lg bg-surface/70 px-2.5 py-1.5 font-mono text-12 text-foreground" data-testid="memory-added">
              {conflict.added.slice(0, 6).map((line, index) => (
                <li className="truncate" key={`${index}:${line}`}>
                  + {line}
                </li>
              ))}
              {conflict.added.length > 6 ? <li className="text-muted-foreground">+ {conflict.added.length - 6} more</li> : null}
            </ul>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {conflict.kind === "merged" ? (
              <Button
                className={PHONE_TAP}
                data-testid="memory-use-merge"
                onClick={() => {
                  setConflict({ kind: "merge-loaded", added: conflict.added, premerge: { draft, loaded }, offer: conflict });
                  setDraft(conflict.merged);
                  setLoaded(conflict.theirs);
                }}
                size="xs"
              >
                Load the merge
              </Button>
            ) : null}
            {conflict.kind === "merge-loaded" ? (
              <Button
                className={PHONE_TAP}
                data-testid="memory-undo-merge"
                onClick={() => {
                  setDraft(conflict.premerge.draft);
                  setLoaded(conflict.premerge.loaded);
                  setConflict(conflict.offer);
                }}
                size="xs"
                variant="outline"
              >
                Undo
              </Button>
            ) : null}
            {conflict.kind === "conflict" || conflict.kind === "gone" ? (
              <Button className={PHONE_TAP} data-testid="memory-keep-mine" disabled={busy} onClick={() => void save(true)} size="xs" variant="outline">
                {conflict.kind === "gone" ? "Save it again" : "Keep mine"}
              </Button>
            ) : null}
            {conflict.kind === "conflict" ? (
              <Button
                className={PHONE_TAP}
                data-testid="memory-take-theirs"
                onClick={() => {
                  void navigator.clipboard?.writeText(draft).catch(() => undefined);
                  setDraft(conflict.theirs);
                  setLoaded(conflict.theirs);
                  setConflict(null);
                  setMessage({ tone: "ok", text: "Loaded the Bot's version; yours is on the clipboard" });
                }}
                size="xs"
                variant="outline"
              >
                Use the Bot's version
              </Button>
            ) : null}
            {conflict.kind !== "merge-loaded" ? (
              <Button className={PHONE_TAP} data-testid="memory-copy-mine" onClick={() => copyToClipboard(draft)} size="xs" variant="ghost">
                {/* "Copied" for 1.5 s, both labels fading in once the first copy happened. */}
                <span className={copiedOnce ? "enter-fade" : undefined} key={isCopied ? "copied" : "copy"}>
                  {isCopied ? "Copied" : "Copy mine"}
                </span>
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      {editing ? null : (
        <ImportList
          busy={busy}
          canNeutralize={editable}
          contents={file.contents}
          note={editable ? null : `${viewOnlyReason(file.path, file.access) || "View only"}, so its imports can't be neutralized from here. To drop an unsafe one, ask ${props.botName} to remove it.`}
          onNeutralize={(site) => void neutralize(site)}
        />
      )}
      {editing ? (
        <Textarea
          aria-label={`Edit ${label} as text`}
          // The control caps its textarea at 16rem; the editor is a page, so it grows to 70dvh, then scrolls.
          // No font size: the control's own (16px on phones) keeps iOS from zooming in; a smaller one
          // here won on phones (B2). Phones get a 40dvh floor, so the keyboard doesn't hide the caret.
          className="font-mono leading-relaxed [&_textarea]:max-h-[70dvh] [&_textarea]:min-h-[50dvh] max-md:[&_textarea]:min-h-[40dvh]"
          data-testid="memory-editor"
          ref={editorRef}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "s" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              if (dirty && !busy) void save();
            }
          }}
          value={draft}
        />
      ) : file.entries.length > 0 ? (
        <ul aria-label={label} className={CARD} data-testid="memory-content">
          {file.entries.map((entry) => {
            const learned = learnedLines.has(entry.line);
            return (
              <li
                className={cn("relative px-4 py-2.5 text-14 leading-5 [overflow-wrap:anywhere] max-md:text-15", focusedLine === entry.line && "bg-bot-tint")}
                data-focused={focusedLine === entry.line || undefined}
                data-learned={learned || undefined}
                data-line={entry.line}
                data-testid="memory-item"
                key={`${entry.line}:${entry.hash}`}
                ref={(element) => {
                  if (element) entryRefs.current.set(entry.line, element);
                  else entryRefs.current.delete(entry.line);
                }}
              >
                {learned ? <span aria-label="Learned today" className="absolute start-1.5 top-[1.125rem] size-[5px] rounded-full bg-warning" role="img" title="Learned today" /> : null}
                {entry.text}
              </li>
            );
          })}
        </ul>
      ) : hasText(file.contents) ? (
        // Nothing in it reads as a fact (a code block, front matter): the file as written, so nothing hides.
        <div className="grid gap-2" data-testid="memory-as-written">
          <p className="px-1 text-13 text-muted-foreground max-md:text-14">This file isn't a list, so it shows as written.</p>
          <pre className={cn(CARD, "px-4 py-3 font-mono text-12.5 leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] max-md:text-13.5")}>{file.contents}</pre>
        </div>
      ) : (
        <EmptyState data-testid="memory-empty-file" line="Nothing remembered yet." variant="inline" />
      )}
    </div>
  );
}

function MemoryBody(props: { readonly bot: DetailsBot }) {
  const { bot } = props;
  const shell = useShell();
  const nowMs = useMinuteNow();
  const target = useMemoryTarget(bot);
  const writes = useMemoryWrites(bot);
  const memory = useMemory(target, writes);
  const [selected, setSelected] = useState<string | null>(null);
  const [focusLine, setFocusLine] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [dirty, setDirty] = useState(false);
  const search = useMemorySearch(target, query);
  const file = memory.files.find((candidate) => candidate.path === selected) ?? memory.files[0] ?? null;
  const learned = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of memory.files.flatMap((candidate) => candidate.entries)) {
      if (isLearnedToday(memory.ledger, entry, { nowMs, timeZone: browserZone() })) counts.set(entry.path, (counts.get(entry.path) ?? 0) + 1);
    }
    return counts;
  }, [memory.files, memory.ledger, nowMs]);

  const select = (path: string, line: number | null = null) => {
    if (dirty && path !== file?.path && !window.confirm("Discard your unsaved edits?")) return;
    setSelected(path);
    setFocusLine(line);
  };

  const sidebar = (
    <div className="grid content-start gap-3">
      <div className={cn("relative", PHONE_INPUT)}>
        <SearchIcon aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 z-10 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input aria-label="Search memory" className="[&_[data-slot=input]]:ps-8" data-testid="memory-search" enterKeyHint="search" onChange={(event) => setQuery(event.target.value)} placeholder="Search memory" type="search" value={query} />
      </div>
      {search.status === "idle" ? (
        <FileList learned={learned} memory={memory} onSelect={(path) => select(path)} selected={file?.path ?? null} />
      ) : search.status === "searching" ? (
        <p className="inline-flex items-center gap-2 px-1 text-xs text-muted-foreground">
          <Spinner className="size-3.5" /> Searching
        </p>
      ) : search.status === "error" ? (
        <p className="px-1 text-xs text-error-foreground">{search.error}</p>
      ) : search.groups.length === 0 ? (
        <p className="px-1 text-xs text-muted-foreground" data-testid="memory-search-empty">
          No memory mentions “{search.query}”.
        </p>
      ) : (
        <div className="grid gap-3" data-testid="memory-results">
          {search.groups.map((group) => (
            <div className="grid gap-0.5" key={group.path}>
              <div className="px-1 text-11.5 text-faint max-md:text-12.5" title={group.path}>
                {memoryFileLabel(group.path)}
              </div>
              {group.matches.map((match) => (
                <button
                  className="block truncate rounded-md px-1 py-1 text-start text-12.5 text-foreground hover:bg-row-hover touch:min-h-11 max-md:text-14"
                  data-line={match.line}
                  data-testid="memory-result"
                  key={`${match.path}:${match.line}`}
                  onClick={() => select(group.path, match.line)}
                  type="button"
                >
                  <Highlighted {...hitText(match)} />
                </button>
              ))}
            </div>
          ))}
          {search.truncated ? <p className="px-1 text-11 text-faint">More matches than shown; narrow the search.</p> : null}
        </div>
      )}
    </div>
  );

  if (memory.status === "loading" && memory.files.length === 0) {
    return (
      <p className="inline-flex items-center gap-2 text-sm text-muted-foreground" data-testid="memory-loading">
        <Spinner className="size-4" /> Reading memory
      </p>
    );
  }
  if (memory.files.length === 0) {
    return (
      <EmptyState
        action={
          <Button className={cn(PILL, "bg-control")} onClick={() => void refreshMemory(target, writes)} size="sm" variant="ghost">
            Read again
          </Button>
        }
        data-testid="memory-none"
        line={memory.error ? `Couldn't read memory: ${memory.error}` : "Nothing remembered yet."}
        variant="inline"
      />
    );
  }
  return (
    // Side by side only where the page has room for both (in rem, so a larger text size asks for
    // more px): the files' 13rem, the gap and a file's ~14rem. Narrower (a phone, a short pane at a
    // large text size), the file reads under the list, whole, instead of in a sliver.
    <div className="@container/memory-page">
      <div className={cn("grid gap-6", shell.mode !== "phone" && "@min-[28.5rem]/memory-page:grid-cols-[minmax(0,13rem)_minmax(0,1fr)]")} data-testid="memory-page">
        {sidebar}
        {file ? <FileView botName={bot.name} file={file} focusLine={focusLine} key={file.path} ledger={memory.ledger} onDirty={setDirty} target={target} writes={writes} /> : null}
      </div>
    </div>
  );
}

export function MemoryPage() {
  const { slug } = useParams({ strict: false }) as { slug: string };
  const state = useDetailsBot(slug);
  const bot = state.status === "ready" ? state.bot : null;
  return (
    <>
      <BotPageHeader bot={bot} slug={slug} title="Memory" />
      <PageBody width="wide">
        {bot ? (
          <MemoryBody bot={bot} />
        ) : state.status === "loading" ? (
          <p className="inline-flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner className="size-4" /> Loading
          </p>
        ) : (
          <div className="grid justify-items-start gap-2">
            <p className="text-sm text-muted-foreground">{unshownBotLine(state, slug, "memory")}</p>
            {state.status === "unreadable" ? <RetryBotRead /> : null}
          </div>
        )}
      </PageBody>
    </>
  );
}
