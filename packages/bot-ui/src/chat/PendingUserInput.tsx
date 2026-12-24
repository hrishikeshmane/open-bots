/**
 * A question the Bot asks, docked above the composer (simplify-v04 change 5). Adapted by hand from
 * T3's ComposerPendingUserInputPanel.tsx: ONE question at a time (T3's `questionIndex`), its header
 * in a row that folds it away, progress as dots, a quiet dismiss, and a single-choice option that
 * moves on by itself a beat after the tap (T3: 200 ms) — the last one sends. Back, Next and Send
 * show only when a tap can't finish the step (several choices, typed text, going back).
 *
 * Ours (shell design §3): the question is the title (15/22 semibold), and its small header folds
 * into one faint line under it ("Offsite venue · 1/2 · Waiting since 7:15 PM"); each option is a
 * 44px row led by its lettered key (A, B, C…: digits are the composer's), and a last faint row
 * "Something else" opens a field for your own words (the composer stays the chat's, for "no, do X
 * instead"). A press on the title folds the card.
 *
 * Motion (theme.css tokens), only when you move between steps or fold the card (a card that opens
 * just appears): a step you reach by pointer slides 12px in the direction you went as it fades in
 * (--duration-enter, --ease-out; from the keyboard it is just there), and the card takes its new
 * height at once while its frame and header glide there from the old top edge, on the chat's own
 * glide timing (transforms only: the composer and the chat move once, never a layout per frame).
 * Reduced motion: the fade only.
 */
import type { ChatAnswers } from "@open-bots/t3-adapter/types";
import { buildAnswers, dockPositionLabel, isQuestionAnswered } from "@open-bots/bot-kit/chat";
import { ChevronDownIcon, ChevronLeftIcon, XIcon } from "lucide-react";
import { memo, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../components/collapsible";
import { cn } from "../lib/utils";
import { prefersReducedMotion } from "../lib/reducedMotion";
import { CardError, keepQuestion, keptQuestion, QuestionFields, QuestionHead, useLater, useQuestionForm, type CardCommand, type QuestionRow } from "./Cards";
import { ChatCardButton } from "./ChatCard";
import { ComposerBanner } from "./ComposerBanner";

/** T3 advances a single-choice question 200 ms after the tap: long enough to see the pick land. */
const ADVANCE_MS = 180;

/**
 * The card's own moves once the person moved (`enabled`: through its steps, or folding it): the
 * card already has its new height (one layout, so the composer and the chat move once), and is
 * drawn from its old top edge gliding there: its frame (the banner's `::before`) scales from its
 * bottom edge, the header row rides the top. Watched with a ResizeObserver, so it sees the height
 * whichever commit makes it (Base UI shows or hides a folded panel in a commit of its own), in the
 * frame the chat glides for it. Transforms only, on the chat's glide timing (--duration-enter,
 * --ease-out: the transcript above moves on the same curve, so the gap between them holds,
 * MOTION-REVIEW-2 N9); none under reduced motion. A move mid-glide starts from where the running
 * one has got to.
 */
function useStepGlide(enabled: boolean) {
  const card = useRef<HTMLElement>(null);
  const header = useRef<HTMLDivElement>(null);
  const live = useRef(enabled);
  live.current = enabled;
  useEffect(() => {
    const frame = card.current?.closest<HTMLElement>("[data-slot=composer-banner]") ?? null;
    if (frame === null || typeof ResizeObserver === "undefined" || typeof frame.animate !== "function") return;
    let shown: number | null = null;
    let running: ReadonlyArray<Animation> = [];
    const observer = new ResizeObserver(() => {
      const before = shown;
      const height = frame.offsetHeight;
      shown = height;
      const row = header.current;
      if (!live.current || before === null || row === null || Math.abs(height - before) < 1 || prefersReducedMotion()) return;
      // Where a running glide has got to: the frame's drawn height and the header's offset.
      const moving = running.some((animation) => animation.playState === "running");
      const drawn = moving ? before * matrixOf(getComputedStyle(frame, "::before").transform).m22 : before;
      const offset = moving ? matrixOf(getComputedStyle(row).transform).m42 : 0;
      for (const animation of running) animation.cancel();
      const styles = getComputedStyle(document.documentElement);
      const timing = { duration: readMs(styles.getPropertyValue("--duration-enter"), 200), easing: styles.getPropertyValue("--ease-out").trim() || "ease-out" };
      running = [
        frame.animate([{ transformOrigin: "bottom", transform: `scaleY(${drawn / height})` }, { transformOrigin: "bottom", transform: "none" }], { ...timing, pseudoElement: "::before" }),
        row.animate([{ transform: `translateY(${height - before + offset}px)` }, { transform: "none" }], timing),
      ];
    });
    observer.observe(frame);
    return () => {
      observer.disconnect();
      for (const animation of running) animation.cancel();
    };
  }, []);
  return { card, header };
}

function matrixOf(transform: string): DOMMatrixReadOnly {
  return new DOMMatrixReadOnly(transform === "none" || transform === "" ? undefined : transform);
}

/** A CSS time token in ms (`200ms`, or `.2s` as the minified CSS spells it). */
function readMs(value: string, fallback: number): number {
  const text = value.trim();
  const number = Number.parseFloat(text);
  if (!Number.isFinite(number)) return fallback;
  return text.endsWith("ms") ? number : text.endsWith("s") ? number * 1000 : fallback;
}

/** Progress for several questions, as a count ("2/3"): quieter than dots, and it never wraps. */
function StepCount(props: { readonly count: number; readonly current: number }) {
  return <span aria-label={`Question ${props.current + 1} of ${props.count}`} className="tabular-nums" data-testid="question-steps" role="img">{`${props.current + 1}/${props.count}`}</span>;
}

export const PendingUserInput = memo(function PendingUserInput(props: {
  readonly row: QuestionRow;
  readonly onAnswer: CardCommand<[ChatAnswers]>;
  readonly onDismiss?: CardCommand | undefined;
  readonly position?: { readonly index: number; readonly count: number } | undefined;
  readonly waiting?: ReactNode;
}) {
  const questions = props.row.request.questions;
  // A reload comes back at the step it was on (QA Q-33), its answers with it (useQuestionForm).
  const [step, setStep] = useState(() => Math.min(keptQuestion(props.row.request.requestId)?.step ?? 0, Math.max(0, questions.length - 1)));
  // Which way the last step went: the next one slides in from that side.
  const [direction, setDirection] = useState<1 | -1>(1);
  // The person moved through the card (not a new card arriving): a text step may take the focus.
  const [touched, setTouched] = useState(false);
  // Docked, it takes the focus when it comes only if nothing is being typed (an empty composer, or
  // nothing focused), so A, B, C… pick at once (QA Q-10); a draft in the composer keeps it.
  const form = useQuestionForm({ row: props.row, onAnswer: props.onAnswer, activeIndex: step });
  const { request, disabled, drafts, busy, run, titleId } = form;
  const [collapsed, setCollapsed] = useState(false);
  // Folding is the person's move too, so it glides even before they moved through the steps.
  const [folded, setFolded] = useState(false);
  const glide = useStepGlide(touched || folded);
  // A quick answer never swaps its label (that moved Back by 31px for a frame, adversary F6).
  const slow = useLater(busy === "answer", 600);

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

  // Enter moves on (or sends on the last step) from the text field or the card; on a focused
  // option or button it presses that (picks the option, goes Back), as a click would.
  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    const button = (event.target as HTMLElement).closest("button");
    if (button === null) next();
    else if (!button.disabled) button.click();
  };

  // A step a tap finishes needs no button; several choices, typed text or the last step's send do.
  const tapFinishes = !question.multiSelect && question.options.length > 0 && !(question.allowCustomAnswer && (drafts[question.id]?.custom.trim() ?? "") !== "");
  const showPrimary = !tapFinishes || revisit || (last && questions.length > 1 && sendable);
  const several = questions.length > 1;

  return (
    <section
      aria-labelledby={titleId}
      data-step={step}
      data-testid="question-card"
      ref={(node) => {
        form.cardRef.current = node;
        glide.card.current = node;
      }}
    >
      <Collapsible
        onOpenChange={(open) => {
          setFolded(true);
          setCollapsed(!open);
        }}
        open={!collapsed}
      >
        {/* The head: the title is the fold's trigger, its press area stretched over the faint line under it. */}
        <div className="relative flex items-start gap-1 px-2 pt-1.5 pb-2" ref={glide.header}>
          <QuestionHead
            className="flex-1"
            meta={
              <>
                {question.header && question.header !== question.question ? (
                  <span className="min-w-0 truncate" dir="auto" title={question.header}>
                    {question.header}
                  </span>
                ) : null}
                {!question.required ? <span>Optional</span> : null}
                {several ? <StepCount count={questions.length} current={step} /> : null}
                {props.position && props.position.count > 1 ? <span data-testid="dock-count">{dockPositionLabel(props.position)}</span> : null}
                {props.waiting}
              </>
            }
            title={
              <CollapsibleTrigger
                className="rounded-sm text-start outline-none after:absolute after:inset-0 after:rounded-row focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
                data-pending-user-input-toggle={collapsed ? "collapsed" : "expanded"}
                render={<button type="button" />}
                title={collapsed ? "Show the question and its options" : "Hide the question and its options"}
              >
                {question.question}
              </CollapsibleTrigger>
            }
            titleId={titleId}
            truncate={collapsed}
          />
          <span aria-hidden="true" className="pointer-events-none flex size-[22px] shrink-0 items-center justify-center text-faint">
            <ChevronDownIcon className={cn("size-3.5 transition-transform duration-(--duration-enter) ease-(--ease-out) motion-reduce:transition-none", collapsed && "rotate-180")} />
          </span>
          {request.dismissible && props.onDismiss ? (
            <button
              aria-label="Skip these questions"
              className="relative z-10 -me-1 flex size-7 shrink-0 items-center justify-center rounded-full text-faint outline-none transition-[color,background-color,scale] duration-(--duration-press) ease-(--ease-out) hover:bg-pill-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.94] disabled:opacity-50 touch:size-11 dark:hover:bg-row-hover"
              data-testid="question-dismiss"
              disabled={disabled}
              onClick={() => void run("dismiss", () => props.onDismiss!().then((failure) => (failure === null ? (keepQuestion(request.requestId, null), failure) : failure)))}
              title="Skip these questions"
              type="button"
            >
              <XIcon className="size-3.5" />
            </button>
          ) : null}
        </div>
        {/* Folds at once (no height tween, MOTION-REVIEW-2 N6; no transition for Base UI to wait
            out): the card's frame glides (useStepGlide) and what it shows again fades in. */}
        <CollapsiblePanel animate={false} className="transition-none">
          <div className="transition-opacity duration-(--duration-enter) ease-(--ease-out) starting:opacity-0">
            <div onKeyDownCapture={onKeyDownCapture}>
              {/* The dock's room (bot-web DecisionDock) less this card's header row and its button row. */}
              <ComposerBanner.Scroll chainVerticalScroll className="max-h-[max(4rem,calc(var(--dock-room,24rem)-6.5rem))]">
                <ComposerBanner.Body
                  className={cn(
                    "grid gap-2 ps-0 pe-0 pb-0.5 text-15 [overflow-wrap:anywhere] sm:ps-0",
                    // Each step you move to by pointer enters from the side it came from (theme.css
                    // motion); the first one, there when the card opens, just appears, and from the
                    // keyboard it is just there (data-pointer-motion: the modality rule).
                    touched &&
                      cn(
                        "transition-[opacity,translate] duration-(--duration-enter) ease-(--ease-out)",
                        direction === 1 ? "starting:translate-x-3" : "starting:-translate-x-3",
                        "starting:opacity-0 motion-reduce:transition-opacity motion-reduce:starting:translate-x-0",
                      ),
                  )}
                  data-pointer-motion={touched || undefined}
                  key={`${question.id}:${step}`}
                >
                  <QuestionFields focusText={touched} form={form} onPicked={scheduleAdvance} only={step} />
                </ComposerBanner.Body>
              </ComposerBanner.Scroll>
              {step > 0 || showPrimary ? (
                // One decision row (FLOW-WALK A9): Back, the primary pill last ("Waiting since" is the head's).
                <div className="flex flex-wrap items-center justify-end gap-2 px-1 pt-2 pb-0.5">
                  {step > 0 ? (
                    <ChatCardButton data-testid="question-back" disabled={disabled} onClick={() => go(step - 1)} tone="secondary">
                      <ChevronLeftIcon aria-hidden className="-ms-1 size-3.5" />
                      Back
                    </ChatCardButton>
                  ) : null}
                  {showPrimary ? (
                    <ChatCardButton data-testid="question-submit" disabled={disabled || (last ? !sendable : !canMoveOn)} onClick={next} tone="primary">
                      {slow ? "Sending…" : last ? (several ? "Send" : "Answer") : answered[step] ? "Next" : "Skip question"}
                    </ChatCardButton>
                  ) : null}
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
