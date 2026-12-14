/**
 * Question-card drafts (ported from T3 apps/web/src/pendingUserInput.ts; mobile's copy in
 * threadActivity.ts is the same logic). Pure: the card keeps one `QuestionDraft` per question.
 *
 * Rules: a selected option answers with its value (label when the provider sent none); multi-
 * select gives a list; custom text wins over a selection; letters A, B, C… are presentation only.
 */
import type { ChatAnswers, ChatQuestion } from "@open-bots/t3-adapter/types";

export interface QuestionDraft {
  readonly selected: ReadonlyArray<string>;
  readonly custom: string;
}

export const EMPTY_DRAFT: QuestionDraft = { selected: [], custom: "" };

/** "A", "B", … "Z", "AA". */
export function optionLetter(index: number): string {
  let n = index;
  let out = "";
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

const RECOMMENDED = /\s*\((?:recommended|recommend)\)\s*$/i;

/**
 * An option's label without the Bot's " (Recommended)" mark, and whether it had one (OPEN_BOTS_RULES:
 * the option the Bot would pick ends its label with it). The answer still sends the option's value.
 */
export function recommendedOption(label: string): { readonly label: string; readonly recommended: boolean } {
  const stripped = label.replace(RECOMMENDED, "");
  return stripped === label || stripped.trim() === "" ? { label, recommended: false } : { label: stripped, recommended: true };
}

/** The option index a typed letter picks (case-insensitive), or -1. */
export function optionIndexForKey(key: string, optionCount: number): number {
  if (key.length !== 1) return -1;
  const index = key.toUpperCase().charCodeAt(0) - 65;
  return index >= 0 && index < optionCount && index < 26 ? index : -1;
}

/** Seeds drafts from the provider's initial answers, keeping anything already edited. */
export function seedDrafts(questions: ReadonlyArray<ChatQuestion>, drafts: Readonly<Record<string, QuestionDraft>>): Record<string, QuestionDraft> {
  const out: Record<string, QuestionDraft> = { ...drafts };
  for (const question of questions) {
    if (out[question.id] !== undefined || question.initialAnswer === null || !question.allowCustomAnswer) continue;
    out[question.id] = { selected: [], custom: question.initialAnswer };
  }
  return out;
}

/** Picks an option: single-select replaces (and clears custom text), multi-select toggles. */
export function toggleOption(question: ChatQuestion, draft: QuestionDraft = EMPTY_DRAFT, value: string): QuestionDraft {
  if (!question.multiSelect) return { selected: draft.selected.includes(value) ? [] : [value], custom: "" };
  return {
    selected: draft.selected.includes(value) ? draft.selected.filter((entry) => entry !== value) : [...draft.selected, value],
    custom: draft.custom,
  };
}

export function setCustomAnswer(question: ChatQuestion, draft: QuestionDraft = EMPTY_DRAFT, custom: string): QuestionDraft {
  // Typing replaces a single choice; with multi-select it is one more answer.
  return { selected: question.multiSelect ? draft.selected : [], custom };
}

/** One question's answer, or null when it has none yet. */
export function answerFor(question: ChatQuestion, draft: QuestionDraft | undefined): string | ReadonlyArray<string> | null {
  if (!draft) return null;
  const custom = question.allowCustomAnswer ? draft.custom.trim() : "";
  if (question.multiSelect) {
    const values = custom ? [...draft.selected, custom] : [...draft.selected];
    return values.length > 0 ? values : null;
  }
  if (custom) return custom;
  return draft.selected[0] ?? null;
}

export function isQuestionAnswered(question: ChatQuestion, draft: QuestionDraft | undefined): boolean {
  return answerFor(question, draft) !== null;
}

/**
 * The answers to send, or null until every required question has one. Optional questions without
 * an answer are sent as "" (T3 accepts an empty string for optional questions).
 */
export function buildAnswers(questions: ReadonlyArray<ChatQuestion>, drafts: Readonly<Record<string, QuestionDraft>>): ChatAnswers | null {
  const out: Record<string, string | ReadonlyArray<string>> = {};
  for (const question of questions) {
    const answer = answerFor(question, drafts[question.id]);
    if (answer === null) {
      if (question.required) return null;
      out[question.id] = question.multiSelect ? [] : "";
      continue;
    }
    out[question.id] = answer;
  }
  return out;
}

/** "Offsite venue: Lisbon · Anything else?: Avoid Nov 13 mornings" for the answered line. */
export function answerPreview(questions: ReadonlyArray<ChatQuestion>, answers: ChatAnswers): string {
  const parts: string[] = [];
  for (const question of questions) {
    const answer = answers[question.id];
    const text = typeof answer === "string" ? answer.trim() : Array.isArray(answer) ? answer.join(", ") : "";
    if (!text) continue;
    const label = optionLabelFor(question, text);
    parts.push(questions.length > 1 ? `${question.header}: ${label}` : label);
  }
  return parts.join(" · ") || "No answer";
}

/**
 * Whether two answers to one card are the same: each question's value, several picks in any order.
 * A card answered in two places at once takes one (the server's); the other tab compares what it
 * sent with what was used.
 */
export function sameAnswers(a: ChatAnswers, b: ChatAnswers): boolean {
  const values = (answer: ChatAnswers[string] | undefined) => (typeof answer === "string" ? [answer.trim()] : Array.isArray(answer) ? answer.map((value) => value.trim()).sort() : []);
  const ids = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const id of ids) {
    const left = values(a[id]);
    const right = values(b[id]);
    if (left.length !== right.length || left.some((value, index) => value !== right[index])) return false;
  }
  return true;
}

/**
 * Whether the chat already holds an answer to the card (its item answered): a refused answer to it
 * lost a race to another tab or device, which the card's line says; no refusal is shown for it.
 */
export function answeredInChat(items: ReadonlyArray<{ readonly kind: string; readonly requestId?: string; readonly answers?: ChatAnswers | null }>, requestId: string): boolean {
  return items.some((item) => item.kind === "question" && item.requestId === requestId && item.answers != null);
}

/** The answered line on a tab whose answer was not the one used: another tab or device was first. */
export const ANSWERED_ELSEWHERE = "Answered elsewhere first";

/** The option label for an answer value, else the value. */
export function optionLabelFor(question: ChatQuestion, value: string): string {
  return question.options.find((option) => option.value === value)?.label ?? value;
}

/** Where keyboard focus is when a question card appears (the DOM side reads it; this decides). */
export type FocusSite =
  | { readonly kind: "body" }
  | { readonly kind: "text-field"; readonly empty: boolean }
  | { readonly kind: "other" };

/**
 * Whether a question card that just appeared takes focus, so its letter keys work at once
 * (QA-008): yes when nothing has focus or focus sits in an empty text field (the composer after a
 * send); never from a field you are typing in, nor from another control you are using.
 */
export function questionTakesFocus(site: FocusSite): boolean {
  return site.kind === "body" || (site.kind === "text-field" && site.empty);
}
