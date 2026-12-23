/**
 * A draft's text edited in place (research 25 §5 row 7): the card looks as it does until the owner
 * taps Edit or the text, then the body (and an email's subject) become T3's textarea and input;
 * once changed and closed, the card shows the owner's words against the Bot's (added tinted,
 * removed struck, word by word, in T3's diff colours) with Reset. Only the text a call carries is
 * editable (bot-kit `draftEditable`); where it goes never changes here. What it remembers is kept
 * per card across remounts (lib/cardMemory), like a destination's confirm.
 */
import { visibleText } from "@open-bots/bot-kit/bots";
import { editedFields, wordDiff, type DraftEditable, type EditableField } from "@open-bots/bot-kit/chat";
import { RotateCcwIcon } from "lucide-react";
import { useEffect, useMemo, useRef, type KeyboardEvent } from "react";

import { Input } from "../components/input";
import { Textarea } from "../components/textarea";
import { useCardMemory } from "../lib/cardMemory";
import { cn } from "../lib/utils";

export interface DraftEditState {
  /** Editing now (the fields show). */
  readonly editing: boolean;
  /** The owner's text by field (the Bot's where untouched). */
  readonly values: Readonly<Record<string, string>>;
  /** Only what differs from the Bot's: what Send hands over. Empty: Send sends the Bot's own. */
  readonly changed: Readonly<Record<string, string>>;
  readonly setEditing: (editing: boolean) => void;
  readonly setValue: (key: string, value: string) => void;
  readonly reset: () => void;
}

/** The edit's state, kept under `memoryKey` (the card's) across remounts; null `editable`: nothing to edit. */
export function useDraftEdit(editable: DraftEditable | null | undefined, memoryKey: string | null): DraftEditState {
  const keyOf = (part: string) => (memoryKey === null ? null : `${memoryKey}:${part}`);
  const [editing, setEditing] = useCardMemory<boolean>(keyOf("editing"), false);
  const [stored, setStored] = useCardMemory<Readonly<Record<string, string>>>(keyOf("edits"), {});
  const values = useMemo(() => {
    const out: Record<string, string> = {};
    for (const field of editable?.fields ?? []) out[field.key] = stored[field.key] ?? field.value;
    return out;
  }, [editable, stored]);
  const changed = useMemo(() => (editable ? editedFields(editable, values) : {}), [editable, values]);
  return {
    editing: editable ? editing : false,
    values,
    changed,
    setEditing,
    setValue: (key, value) => setStored({ ...stored, [key]: value }),
    reset: () => {
      setStored({});
      setEditing(false);
    },
  };
}

/** The owner's words against the Bot's: added tinted, removed struck. */
export function DiffText(props: { readonly before: string; readonly after: string; readonly className?: string | undefined; readonly testId?: string | undefined }) {
  const parts = useMemo(() => wordDiff(visibleText(props.before, { prose: true }), visibleText(props.after, { prose: true })), [props.before, props.after]);
  return (
    <span className={cn("whitespace-pre-wrap", props.className)} data-testid={props.testId} dir="auto">
      {parts.map((part, index) =>
        part.kind === "same" ? (
          <span key={index}>{part.text}</span>
        ) : part.kind === "added" ? (
          <ins className="rounded-[3px] bg-diff-addition/14 text-diff-addition-foreground no-underline [box-decoration-break:clone]" data-diff="added" key={index}>
            {part.text}
          </ins>
        ) : (
          <del className="text-diff-deletion-foreground/85 decoration-diff-deletion-foreground/60" data-diff="removed" key={index}>
            {part.text}
          </del>
        ),
      )}
    </span>
  );
}

/** The fields while editing: an email's subject (one line), then the body (T3's textarea, growing with its text). */
export function DraftEditFields(props: {
  readonly editable: DraftEditable;
  readonly state: DraftEditState;
  readonly disabled: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  // The body takes the focus when editing starts (a tap on Edit or on the text), its caret at the end.
  useEffect(() => {
    const area = root.current?.querySelector<HTMLTextAreaElement>("textarea");
    if (!area) return;
    area.focus({ preventScroll: true });
    area.setSelectionRange(area.value.length, area.value.length);
  }, []);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // Escape closes the editor and keeps what was typed (Reset is what throws it away).
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      props.state.setEditing(false);
    }
  };
  const field = (entry: EditableField) =>
    entry.multiline ? (
      <Textarea
        aria-label={entry.label}
        data-field={entry.key}
        data-testid="draft-edit-body"
        dir="auto"
        disabled={props.disabled}
        key={entry.key}
        onChange={(event) => props.state.setValue(entry.key, event.currentTarget.value)}
        onKeyDown={onKeyDown}
        value={props.state.values[entry.key] ?? entry.value}
      />
    ) : (
      <Input
        aria-label={entry.label}
        data-field={entry.key}
        data-testid="draft-edit-subject"
        dir="auto"
        disabled={props.disabled}
        key={entry.key}
        onChange={(event) => props.state.setValue(entry.key, event.currentTarget.value)}
        onKeyDown={onKeyDown}
        value={props.state.values[entry.key] ?? entry.value}
      />
    );
  return (
    <div className="grid gap-2" data-testid="draft-editor" ref={root}>
      {props.editable.fields.map(field)}
    </div>
  );
}

/** "You edited this · Reset" under an edited body: the Bot's version is one tap back. */
export function EditedLine(props: { readonly onReset: () => void; readonly disabled: boolean; readonly botName?: string | undefined }) {
  return (
    <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground max-md:text-13" data-testid="draft-edited">
      <span>You edited this.</span>
      <button
        aria-label={`Reset to ${props.botName ? `${props.botName}'s` : "the Bot's"} version`}
        className="inline-flex items-center gap-1 font-medium text-foreground underline-offset-2 hover:underline disabled:opacity-40 touch:min-h-11"
        data-testid="draft-reset"
        disabled={props.disabled}
        onClick={props.onReset}
        type="button"
      >
        <RotateCcwIcon aria-hidden="true" className="size-3" />
        Reset
      </button>
    </p>
  );
}

/** The arguments as they will go: the Bot's, with the owner's text in place (View full request, once edited). */
export function editedInputText(editable: DraftEditable, changed: Readonly<Record<string, string>>): string {
  return visibleText(JSON.stringify({ ...editable.input, ...changed }, null, 2), { prose: true });
}
