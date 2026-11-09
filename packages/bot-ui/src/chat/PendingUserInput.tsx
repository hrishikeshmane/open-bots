/**
 * A question the Bot asks, docked above the composer (simplify-v04 change 5). Adapted by hand from
 * T3's ComposerPendingUserInputPanel.tsx: ONE question at a time (T3's `questionIndex`), its header
 * in a row that folds it away, progress as dots, a quiet dismiss, and a single-choice option that
 * moves on by itself a beat after the tap (T3: 200 ms) — the last one sends. Back, Next and Send
 * show only when a tap can't finish the step (several choices, typed text, going back).
 *
 * Ours: Grok's question bubble (docs/design/grok-visual-gap.md §5): the header a muted eyebrow, the
 * question the title, each option led by its lettered key (A, B, C…: digits are the composer's),
 * free text in the card (the composer stays the chat's, for "no, do X instead").
 *
 * Motion (theme.css tokens): a step slides 12px in the direction you went, fading in through a 2px
 * blur that hides the swap (--duration-enter, --ease-out); the card's height follows its question
 * over the same time; both only once you move between steps (a card that opens just appears).
 * Reduced motion: the fade only.
 */
import type { ChatAnswers } from "@open-bots/t3-adapter/types";
import { buildAnswers, dockPositionLabel, isQuestionAnswered } from "@open-bots/bot-kit/chat";
import { ChevronLeftIcon, MessageCircleQuestionIcon, XIcon } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../components/collapsible";
import { cn } from "../lib/utils";
import { CardError, QuestionFields, useQuestionForm, type CardCommand, type QuestionRow } from "./Cards";
import { ChatCardButton } from "./ChatCard";
import { ComposerBanner } from "./ComposerBanner";

/** T3 advances a single-choice question 200 ms after the tap: long enough to see the pick land. */
const ADVANCE_MS = 180;

/**
 * The wrapper's height follows its content (a ResizeObserver), so a step with fewer options
 * shrinks smoothly instead of jumping. The first measure sets it without a transition.
 */
function useFollowHeight<T extends HTMLElement>() {
  const inner = useRef<T>(null);
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const node = inner.current;
    if (node === null) return;
    const observer = new ResizeObserver(() => setHeight(node.offsetHeight));
    observer.observe(node);
    setHeight(node.offsetHeight);
    return () => observer.disconnect();
  }, []);
  return { inner, height };
}

/** Progress for several questions: the current one a short pill, answered ones solid, the rest faint. */
function StepDots(props: { readonly count: number; readonly current: number; readonly answered: ReadonlyArray<boolean> }) {
  return (
    <span aria-label={`Question ${props.current + 1} of ${props.count}`} className="flex items-center gap-1" data-testid="question-steps" role="img">
      {Array.from({ length: props.count }, (_, index) => (
        <span
          aria-hidden
          className={cn(
            "h-1.5 rounded-full transition-[width,background-color] duration-(--duration-enter) ease-(--ease-out) motion-reduce:transition-[background-color]",
            index === props.current ? "w-4 bg-foreground/70" : props.answered[index] ? "w-1.5 bg-foreground/45" : "w-1.5 bg-foreground/15",
          )}
          key={index}
        />
      ))}
    </span>
  );
}

export const PendingUserInput = memo(function PendingUserInput(props: {
  readonly row: QuestionRow;
  readonly onAnswer: CardCommand<[ChatAnswers]>;
  readonly onDismiss?: CardCommand | undefined;
  readonly position?: { readonly index: number; readonly count: number } | undefined;
  readonly waiting?: ReactNode;
}) {
  const questions = props.row.request.questions;
  const [step, setStep] = useState(0);
  // Which way the last step went: the next one slides in from that side.
  const [direction, setDirection] = useState<1 | -1>(1);
  // The person moved through the card (not a new card arriving): a text step may take the focus.
  const [touched, setTouched] = useState(false);
  // Docked, it never takes the focus from what you are typing (the composer stays yours).
  const form = useQuestionForm({ row: props.row, onAnswer: props.onAnswer, autoFocus: false, activeIndex: step });
  const { request, disabled, drafts, busy, run, titleId } = form;
  const [collapsed, setCollapsed] = useState(false);
  const { inner, height } = useFollowHeight<HTMLDivElement>();

  const question = questions[Math.min(step, questions.length - 1)]!;
  const last = step >= questions.length - 1;
  const answered = questions.map((candidate) => isQuestionAnswered(candidate, drafts[candidate.id]));
  const canMoveOn = answered[step] === true || !question.required;
  const sendable = buildAnswers(questions, drafts) !== null;

  // Back to a question you answered: it shows Next (a tap on the same choice moves on too).
  const [revisit, setRevisit] = useState(false);
  const go = (to: number) => {
    const target = questions[to];
    setDirection(to > step ? 1 : -1);
    setTouched(true);
    setRevisit(target !== undefined && isQuestionAnswered(target, drafts[target.id]));
    setStep(to);
  };
  const next = () => {
    if (disabled) return;
    if (last) {
      if (sendable) form.submit();
      return;
    }
    if (canMoveOn) go(step + 1);
  };

  // A single-choice pick (a tap or its letter) moves on by itself, a beat later; the last one sends.
  // Only a change counts: going Back to an answered question doesn't bounce you forward again.
  // A tap always counts (the same choice again, after Back, moves on); a letter key counts when it changes the pick.
  const pickKey = question.multiSelect ? null : `${question.id}:${drafts[question.id]?.selected.join("|") ?? ""}`;
  const seenPick = useRef(pickKey);
  const advanceRef = useRef(next);
  advanceRef.current = next;
  const timer = useRef<number | null>(null);
  const scheduleAdvance = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      advanceRef.current();
    }, ADVANCE_MS);
  };
  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
  }, []);
  useEffect(() => {
    const before = seenPick.current;
    seenPick.current = pickKey;
    if (pickKey === null || before === null || before === pickKey || !before.startsWith(`${question.id}:`)) return;
    if ((drafts[question.id]?.selected.length ?? 0) === 0 || (drafts[question.id]?.custom.trim() ?? "") !== "") return;
    scheduleAdvance();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickKey]);

  // Enter moves on (or sends on the last step), from an option or the text field.
  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    next();
  };

  // A step a tap finishes needs no button; several choices, typed text or the last step's send do.
  const tapFinishes = !question.multiSelect && question.options.length > 0 && !(question.allowCustomAnswer && (drafts[question.id]?.custom.trim() ?? "") !== "");
  const showPrimary = !tapFinishes || revisit || (last && questions.length > 1 && sendable);
  const several = questions.length > 1;

  return (
    <section aria-labelledby={titleId} data-step={step} data-testid="question-card" ref={form.cardRef}>
      <Collapsible onOpenChange={(open) => setCollapsed(!open)} open={!collapsed}>
        <div className="flex items-center gap-1">
          <CollapsibleTrigger
            className="min-w-0 flex-1"
            data-pending-user-input-toggle={collapsed ? "collapsed" : "expanded"}
            render={<ComposerBanner.Row render={<button type="button" />} />}
            title={collapsed ? "Show the question and its options" : "Hide the question and its options"}
          >
            <ComposerBanner.Icon className="text-muted-foreground [&>svg]:size-3.5">
              <MessageCircleQuestionIcon />
            </ComposerBanner.Icon>
            <ComposerBanner.Content>
              <span className="shrink-0 text-[13px] text-muted-foreground max-md:text-sm" dir="auto" id={titleId}>
                {question.header}
              </span>
              {collapsed ? (
                <>
                  <ComposerBanner.Separator />
                  <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" dir="auto">
                    {question.question}
                  </span>
                </>
              ) : null}
            </ComposerBanner.Content>
            <ComposerBanner.Actions>
              {several ? <StepDots answered={answered} count={questions.length} current={step} /> : null}
              {props.position && props.position.count > 1 ? (
                <span className="text-xs font-medium text-muted-foreground tabular-nums" data-testid="dock-count">
                  {dockPositionLabel(props.position)}
                </span>
              ) : null}
              <ComposerBanner.ToggleIcon expanded={!collapsed} />
            </ComposerBanner.Actions>
          </CollapsibleTrigger>
          {request.dismissible && props.onDismiss ? (
            <button
              aria-label="Skip these questions"
              className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-[color,background-color,scale] duration-(--duration-press) ease-(--ease-out) hover:bg-row-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.94] disabled:opacity-50 max-md:size-11"
              data-testid="question-dismiss"
              disabled={disabled}
              onClick={() => void run("dismiss", props.onDismiss!)}
              title="Skip these questions"
              type="button"
            >
              <XIcon className="size-3.5" />
            </button>
          ) : null}
        </div>
        <CollapsiblePanel>
          {/* The height follows the step once you move between steps (a card that opens just appears); reduced motion jumps. */}
          <div
            className={cn("overflow-hidden", touched && "transition-[height] duration-(--duration-enter) ease-(--ease-out) motion-reduce:transition-none")}
            style={height === null ? undefined : { height }}
          >
            <div onKeyDownCapture={onKeyDownCapture} ref={inner}>
              {/* The dock's room (bot-web DecisionDock) less this card's header row and its button row. */}
              <ComposerBanner.Scroll className="max-h-[max(4rem,calc(var(--dock-room,24rem)-6.5rem))]">
                <ComposerBanner.Body
                  className={cn(
                    "grid gap-2 pe-1 pb-1 text-[13.5px] [overflow-wrap:anywhere] max-md:ps-1 max-md:text-[15px]",
                    // Each step you move to enters from the side it came from, through a light blur
                    // (theme.css motion); the first one, there when the card opens, just appears.
                    touched &&
                      cn(
                        "transition-[opacity,translate,filter] duration-(--duration-enter) ease-(--ease-out)",
                        direction === 1 ? "starting:translate-x-3" : "starting:-translate-x-3",
                        "starting:opacity-0 starting:blur-[2px] motion-reduce:transition-opacity motion-reduce:starting:translate-x-0 motion-reduce:starting:blur-none",
                      ),
                  )}
                  key={`${question.id}:${step}`}
                >
                  <p className="pb-0.5 text-base leading-snug text-strong" dir="auto">
                    {question.question}
                    {!question.required ? <span className="ms-1.5 text-[11.5px] text-faint">Optional</span> : null}
                  </p>
                  <QuestionFields focusText={touched} form={form} onPicked={scheduleAdvance} only={step} />
                </ComposerBanner.Body>
              </ComposerBanner.Scroll>
              {step > 0 || showPrimary || props.waiting ? (
                <div className="flex flex-wrap items-center gap-2 pt-1.5 ps-8 max-md:ps-1">
                  {step > 0 ? (
                    <ChatCardButton data-testid="question-back" disabled={disabled} onClick={() => go(step - 1)} tone="secondary">
                      <ChevronLeftIcon aria-hidden className="-ms-1 size-3.5" />
                      Back
                    </ChatCardButton>
                  ) : null}
                  {showPrimary ? (
                    <ChatCardButton data-testid="question-submit" disabled={disabled || (last ? !sendable : !canMoveOn)} onClick={next} tone="primary">
                      {busy === "answer" ? "Sending…" : last ? (several ? "Send" : "Answer") : answered[step] ? "Next" : "Skip question"}
                    </ChatCardButton>
                  ) : null}
                  <span className="ms-auto">{props.waiting}</span>
                </div>
              ) : null}
            </div>
          </div>
        </CollapsiblePanel>
      </Collapsible>
      <CardError error={form.error} />
    </section>
  );
});
