/**
 * Claude's resume question (T3 ClaudeAdapterV2 `onUserDialog`, `resume_return`): when an idle chat
 * of 100k+ tokens resumes, T3 asks "This session is 2h 5m old and uses 140,000 tokens. Compact it
 * before continuing?" with Compact and continue / Keep full history / Don't ask again, as an
 * AskUserQuestion card. Recognised with T3's own pattern (`@t3tools/shared/claudeCompaction`) and
 * shown in OpenBots' words; the option values stay T3's labels, which is what its adapter reads
 * back (`answers[question] === "Compact and continue"`). Routine runs answer Keep everything by
 * themselves (the launcher's rulesAnswerer.mjs): nobody is there to tap it, and keeping the chat
 * writes nothing and spends nothing.
 */
import { CLAUDE_RESUME_COMPACTION_NEVER_ANSWER, isClaudeResumeCompactionQuestion } from "@t3tools/shared/claudeCompaction";

import type { ChatQuestion } from "./types.ts";

/** T3's option labels (ClaudeAdapterV2.ts), the values its adapter reads. */
export const RESUME_COMPACTION_ANSWERS = Object.freeze({
  compact: "Compact and continue",
  keep: "Keep full history",
  never: CLAUDE_RESUME_COMPACTION_NEVER_ANSWER,
});

/** Whether a question's text is T3's resume question (its exact shape, not a Bot's lookalike). */
export function isResumeCompactionQuestion(text: string): boolean {
  return isClaudeResumeCompactionQuestion(text);
}

/** The card in OpenBots' words: Tidy up / Keep everything (T3's "Don't ask again" is left out). */
export function presentResumeCompaction(question: ChatQuestion): ChatQuestion {
  if (!isResumeCompactionQuestion(question.question)) return question;
  return {
    ...question,
    kind: "resume-compaction",
    header: "Long chat",
    question: "This chat is long. Tidy it up first?",
    options: [
      { label: "Tidy up", description: "Carry on from a short summary of what came before.", value: RESUME_COMPACTION_ANSWERS.compact },
      { label: "Keep everything", description: "Carry on with the whole chat as it is.", value: RESUME_COMPACTION_ANSWERS.keep },
    ],
    multiSelect: false,
    allowCustomAnswer: false,
    required: true,
    initialAnswer: null,
  };
}

/** The answer a routine run gives by itself: Keep everything, keyed by the question's id. */
export function keepEverythingAnswers(questions: ReadonlyArray<ChatQuestion>): Readonly<Record<string, string>> | null {
  if (questions.length === 0 || !questions.every((question) => question.kind === "resume-compaction" || isResumeCompactionQuestion(question.question))) return null;
  return Object.fromEntries(questions.map((question) => [question.id, RESUME_COMPACTION_ANSWERS.keep]));
}
