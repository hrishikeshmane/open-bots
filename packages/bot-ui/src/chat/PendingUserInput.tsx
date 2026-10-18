/**
 * A question the Bot asks, docked above the composer (simplify-v04 change 5). Adapted by hand from
 * T3's ComposerPendingUserInputPanel.tsx: a header row that folds the question away (so a tall one
 * stops covering the chat; the next question opens again), `1/N`, a quiet dismiss, the options in
 * a bounded scroll, and a single-choice question answered on a tap. Ours: the lettered options
 * (A, B, C… as keys, bot-kit questions), free text in the card (our composer stays the chat's,
 * for "no, do X instead"), and Answer for anything a tap can't finish (multi-select, several
 * questions, typed text).
 */
import type { ChatAnswers } from "@open-bots/t3-adapter/types";
import { buildAnswers, dockPositionLabel, optionLetter } from "@open-bots/bot-kit/chat";
import { MessageCircleQuestionIcon } from "lucide-react";
import { memo, useState, type ReactNode } from "react";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../components/collapsible";
import { CardError, QuestionFields, useQuestionForm, type CardCommand, type QuestionRow } from "./Cards";
import { ChatCardButton } from "./ChatCard";
import { ComposerBanner } from "./ComposerBanner";

export const PendingUserInput = memo(function PendingUserInput(props: {
  readonly row: QuestionRow;
  readonly onAnswer: CardCommand<[ChatAnswers]>;
  readonly onDismiss?: CardCommand | undefined;
  readonly position?: { readonly index: number; readonly count: number } | undefined;
  readonly waiting?: ReactNode;
}) {
  // Docked, it never takes the focus from what you are typing (the composer stays yours).
  const form = useQuestionForm({ row: props.row, onAnswer: props.onAnswer, autoFocus: false });
  const { request, single, disabled, answers, busy, run, titleId } = form;
  const [collapsed, setCollapsed] = useState(false);
  // One question, one choice, nothing typed: a tap answers (T3 advances on a tap).
  const tapAnswers = single !== null && !single.multiSelect && single.options.length > 0;
  const onPicked = tapAnswers ? (drafts: Parameters<typeof buildAnswers>[1]) => form.submit(buildAnswers(request.questions, drafts)) : undefined;
  const needsAnswerButton = !tapAnswers || single.allowCustomAnswer;
  return (
    <section aria-labelledby={titleId} data-testid="question-card" ref={form.cardRef}>
      <Collapsible onOpenChange={(open) => setCollapsed(!open)} open={!collapsed}>
        <div className="flex items-center gap-1">
          <CollapsibleTrigger
            className="min-w-0 flex-1"
            data-pending-user-input-toggle={collapsed ? "collapsed" : "expanded"}
            render={<ComposerBanner.Row render={<button type="button" />} />}
            title={collapsed ? "Show the question and its options" : "Hide the question and its options"}
          >
            <ComposerBanner.Icon className="text-warning [&>svg]:size-3.5">
              <MessageCircleQuestionIcon />
            </ComposerBanner.Icon>
            <ComposerBanner.Content>
              <span className="shrink-0 text-[13px] font-medium text-strong max-md:text-sm" dir="auto" id={titleId}>
                {single ? single.header : `${request.questions.length} questions`}
              </span>
              {collapsed && single ? (
                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" dir="auto">
                  {single.question}
                </span>
              ) : null}
            </ComposerBanner.Content>
            <ComposerBanner.Actions>
              {props.position && props.position.count > 1 ? (
                <span className="text-xs font-medium text-muted-foreground tabular-nums" data-testid="dock-count">
                  {dockPositionLabel(props.position)}
                </span>
              ) : null}
              <ComposerBanner.ToggleIcon expanded={!collapsed} />
            </ComposerBanner.Actions>
          </CollapsibleTrigger>
        </div>
        <CollapsiblePanel>
          {/* The dock's room (bot-web DecisionDock) less this card's header row and its Answer row. */}
          <ComposerBanner.Scroll className="max-h-[max(4rem,calc(var(--dock-room,24rem)-6.5rem))]">
            <ComposerBanner.Body className="grid gap-3 pe-1 pb-1 text-[13.5px] [overflow-wrap:anywhere] max-md:ps-1 max-md:text-[15px]">
              {single ? (
                <p className="text-foreground/85" dir="auto">
                  {single.question}
                </p>
              ) : null}
              <QuestionFields form={form} onPicked={onPicked} />
            </ComposerBanner.Body>
          </ComposerBanner.Scroll>
          <div className="flex flex-wrap items-center gap-2 pt-2 ps-8 max-md:ps-1">
            {needsAnswerButton ? (
              <ChatCardButton data-testid="question-submit" disabled={disabled || answers === null} onClick={() => form.submit()} tone="primary">
                {busy === "answer" ? "Sending…" : "Answer"}
              </ChatCardButton>
            ) : null}
            {request.dismissible && props.onDismiss ? (
              <ChatCardButton disabled={disabled} onClick={() => void run("dismiss", props.onDismiss!)} tone="secondary">
                Skip
              </ChatCardButton>
            ) : null}
            <span className="text-xs text-muted-foreground max-md:hidden">
              {single && single.options.length > 0 ? `Press ${optionLetter(0)}–${optionLetter(single.options.length - 1)} to pick` : null}
            </span>
            {props.waiting}
          </div>
        </CollapsiblePanel>
      </Collapsible>
      <CardError error={form.error} />
    </section>
  );
});
