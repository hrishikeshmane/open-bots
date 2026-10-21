/**
 * Drafts edited in place (research 25 §5 row 7): which text of a send or a write the owner may
 * change on its card, and what goes to the launcher when they Allow it. Only the text a call
 * carries (its body, an email's subject), never where it goes; the Bot's original stays with the
 * card for the highlight and Reset. The adapter enforces the same list (connectors-mcp
 * `EDITABLE_FIELDS`; a test keeps them in step). Pure.
 */
import type { ChatToolInput } from "@open-bots/t3-adapter/types";

import type { ConnectorTool } from "./connectors.ts";

export interface EditableField {
  /** The argument it is (`body`, `subject`, `text`…). */
  readonly key: string;
  /** "Subject" or "Message": what the card's field is called for a screen reader. */
  readonly label: string;
  /** The Bot's own text. */
  readonly value: string;
  readonly multiline: boolean;
}

export interface DraftEditable {
  /** The connector tool's bare name (`gmail_users_messages_send`): what the adapter is called with. */
  readonly tool: string;
  /** The call's arguments exactly as asked (the launcher binds the edit to their hash). */
  readonly input: Readonly<Record<string, unknown>>;
  /** Subject first (an email's), then the body. */
  readonly fields: ReadonlyArray<EditableField>;
}

/** Where a draft's body may come from, in drafts.ts's order (the card shows the first one present). */
export const EDIT_BODY_KEYS: ReadonlyArray<string> = ["body", "text", "message", "content", "markdown", "html", "description", "comment"];
/** An email's subject, in drafts.ts's order. */
export const EDIT_SUBJECT_KEYS: ReadonlyArray<string> = ["subject", "title"];

/** Text that is a file's bytes in base64 (GitHub's contents API), not words: never edited as text. */
const looksEncoded = (text: string) => text.length >= 16 && !/\s/.test(text.trim()) && /^[A-Za-z0-9+/=_-]+$/.test(text.trim());

/** The first key a card shows, when it is plain text (an array the card joins is not editable). */
function firstText(values: Readonly<Record<string, unknown>>, keys: ReadonlyArray<string>): string | null {
  for (const key of keys) {
    const value = values[key];
    if (typeof value === "string" && value.trim()) return key;
    if (Array.isArray(value) && value.some((entry) => typeof entry === "string" && entry.trim())) return null;
  }
  return null;
}

/**
 * What the owner may edit on this call's card, or null: the card stays as it is. Null for a
 * preview (the input was cut on the wire), a Gmail `raw` message (its body is inside base64 MIME:
 * the card reads its headers and edits nothing), a body that isn't plain text, and anything with
 * no body at all. `email`: its subject is editable too.
 */
export function draftEditable(tool: ConnectorTool, input: ChatToolInput, options: { readonly email: boolean }): DraftEditable | null {
  if (input.kind !== "object") return null;
  const values = input.value;
  if (typeof values.raw === "string") return null;
  const bodyKey = firstText(values, EDIT_BODY_KEYS);
  if (bodyKey === null) return null;
  const body = values[bodyKey] as string;
  if (bodyKey === "content" && looksEncoded(body)) return null;
  const fields: Array<EditableField> = [];
  if (options.email) {
    const subjectKey = firstText(values, EDIT_SUBJECT_KEYS);
    if (subjectKey !== null) fields.push({ key: subjectKey, label: "Subject", value: values[subjectKey] as string, multiline: false });
  }
  fields.push({ key: bodyKey, label: options.email ? "Message" : "Text", value: body, multiline: true });
  return { tool: tool.name, input: values, fields };
}

/** The owner's text by field: only what differs from the Bot's (nothing, when they changed nothing). */
export function editedFields(editable: DraftEditable, values: Readonly<Record<string, string>>): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const field of editable.fields) {
    const value = values[field.key];
    if (value !== undefined && value !== field.value) out[field.key] = value;
  }
  return out;
}
