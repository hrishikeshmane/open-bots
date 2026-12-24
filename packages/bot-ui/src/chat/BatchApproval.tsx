/**
 * Batch approvals (research 25 §5 #8): several asks of one kind in a row (file writes, sends through
 * one app) as ONE docked card that lists them. Follows T3's ComposerPendingApprovalPanel like
 * PendingApproval does (the plain title, the target in full, `1/N`), with T3's Checkbox (copy) per
 * row. Safety stays loud (calm-ui §0.3, §1.5): Deny all and Allow all are two visible buttons, never
 * in a menu; Enter never answers Allow all (`refuseEnter`); every row's target is shown whole, and a
 * tap on it opens everything asked; nothing leaves by itself: once answered, the card stays with each
 * row's result until Done. An excluded row is denied when Allow all runs, and the card says so
 * beside the button. A row whose destination needs a tap on a single card (a first send, an outside
 * address) starts excluded with its warning shown: ticking it is that tap. Props only: bot-web's
 * DecisionDock answers the items one by one through the single cards' path and passes the results.
 */
import { batchPlanLabel, batchResultLabel, batchResultSummary, dockPositionLabel, type BatchItemResult } from "@open-bots/bot-kit/chat";
import { CheckIcon, CircleAlertIcon, FilePenIcon, LoaderIcon, MailIcon, MessageSquareIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import { memo, useId, useState, type ReactNode } from "react";

import { Checkbox } from "../components/checkbox";
import { useCardMemory } from "../lib/cardMemory";
import { cn } from "../lib/utils";
import { AppChip, type AppTileApp } from "./AppTile";
import { refuseEnter } from "./Cards";
import { ChatCardButton } from "./ChatCard";
import { ComposerBanner } from "./ComposerBanner";
import { HeldEditLine, type HeldOnCard } from "./HeldEditLine";

/** One item of the batch as the card shows it. */
export interface BatchItemView {
  /** The feed row's key (`request:<id>`): a card link finds the row by it. */
  readonly key: string;
  readonly requestId: string;
  /** "To", "Path": what the target is. */
  readonly targetLabel: string;
  /** The path or the recipients, in full. */
  readonly target: string;
  /** One line about it (a subject, the first line of a message), or null. */
  readonly summary: string | null;
  /** What a single card would make you confirm first ("First send to …", "Outside your company"). */
  readonly flags: ReadonlyArray<string>;
  /** Starts excluded: on a single card this needs a tap first (`flags` says why). */
  readonly needsTick: boolean;
  /** Everything asked, shown when the row is opened. */
  readonly detail: ReactNode;
}

export type BatchPhase = { readonly kind: "waiting" } | { readonly kind: "running"; readonly current: string | null } | { readonly kind: "done" };

export const BatchApproval = memo(function BatchApproval(props: {
  /** `batch:<first key>`: what it remembers across remounts is kept under it. */
  readonly batchKey: string;
  readonly title: string;
  readonly icon: "file" | "email" | "message";
  readonly app?: AppTileApp | null | undefined;
  readonly items: ReadonlyArray<BatchItemView>;
  readonly phase: BatchPhase;
  /** Per row, once answered (or failed). */
  readonly results: Readonly<Record<string, BatchItemResult>>;
  /** Allow all: the included rows are allowed and the rest denied, in order. */
  readonly onAllowAll: (included: ReadonlySet<string>) => void;
  readonly onDenyAll: () => void;
  /** Done: the answered card leaves (never by itself). */
  readonly onDone: () => void;
  readonly position?: { readonly index: number; readonly count: number } | undefined;
  readonly waiting?: ReactNode;
  /** The row being answered, when its Allow waits for a command to end (the rows after it wait too). */
  readonly held?: HeldOnCard | null | undefined;
  readonly error?: string | null | undefined;
  /** The chat (`<environment>|<thread>`), for what it remembers across remounts. */
  readonly memoryScope?: string | null | undefined;
}) {
  const { items, phase, results } = props;
  const titleId = useId();
  const memory = props.memoryScope ? `${props.memoryScope}|${props.batchKey}` : null;
  // Only what the person changed is kept: a row that joins later starts at its own default.
  const [choices, setChoices] = useCardMemory<Readonly<Record<string, boolean>>>(memory === null ? null : `${memory}:included`, {});
  const [openKeys, setOpenKeys] = useState<ReadonlySet<string>>(() => new Set());
  const included = (item: BatchItemView) => choices[item.key] ?? !item.needsTick;
  const includedKeys = new Set(items.filter(included).map((item) => item.key));
  const answering = phase.kind !== "waiting";
  const plan = answering ? null : batchPlanLabel(includedKeys.size, items.length);
  const Icon = props.icon === "file" ? FilePenIcon : props.icon === "email" ? MailIcon : MessageSquareIcon;
  const toggleOpen = (key: string) =>
    setOpenKeys((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const summary = phase.kind === "done" ? batchResultSummary(items.flatMap((item) => (results[item.key] ? [results[item.key]!] : []))) : null;
  return (
    <div aria-labelledby={titleId} className="grid gap-1.5" data-batch-count={items.length} data-phase={phase.kind} data-testid="batch-card" role="group">
      <ComposerBanner.Row layout="approval">
        <ComposerBanner.Icon>
          <Icon />
        </ComposerBanner.Icon>
        <ComposerBanner.Content>
          <span className="flex min-w-0 flex-1 flex-col items-start gap-1">
            <span className="flex w-full min-w-0 items-center gap-2 text-xs text-muted-foreground max-md:text-13">
              <span className="shrink-0 font-medium text-foreground" id={titleId}>
                {props.title}
              </span>
              <span className="min-w-0 truncate max-md:hidden">{phase.kind === "done" ? "Answered" : "Each one is allowed or denied on its own"}</span>
              {props.app ? <AppChip app={props.app} /> : null}
              {props.position && props.position.count > 1 ? (
                <span className="ms-auto shrink-0 tabular-nums" data-testid="dock-count">
                  {dockPositionLabel(props.position)}
                </span>
              ) : null}
            </span>
            {summary ? (
              <span className="text-13 text-foreground" data-testid="batch-summary" role="status">
                {summary}
              </span>
            ) : plan ? (
              <span className="text-13 text-foreground" data-testid="batch-plan">
                {plan}
              </span>
            ) : null}
          </span>
        </ComposerBanner.Content>
        <ComposerBanner.Actions className="max-md:grid max-md:grid-cols-1 max-md:gap-2">
          {phase.kind === "done" ? (
            <ChatCardButton data-testid="batch-done" onClick={props.onDone} tone="secondary">
              Done
            </ChatCardButton>
          ) : (
            <>
              {/* Deny all is as easy as Allow all: outlined, the same size, never in a menu (§0.3). */}
              <ChatCardButton data-decision="decline" data-testid="batch-deny-all" disabled={answering} onClick={props.onDenyAll} tone="secondary">
                {phase.kind === "running" && includedKeys.size === 0 ? "Deny all…" : "Deny all"}
              </ChatCardButton>
              <ChatCardButton
                className="max-md:order-first"
                data-decision="accept"
                data-testid="batch-allow-all"
                disabled={answering || includedKeys.size === 0}
                onClick={() => props.onAllowAll(includedKeys)}
                // Enter never answers Allow all: a click, a tap or Space only.
                onKeyDown={refuseEnter}
                title={plan ?? undefined}
                tone="primary"
              >
                {phase.kind === "running" ? "Answering…" : "Allow all"}
              </ChatCardButton>
            </>
          )}
        </ComposerBanner.Actions>
      </ComposerBanner.Row>
      <ComposerBanner.Body className="grid gap-1 pe-1 text-xs text-muted-foreground max-md:ps-1 max-md:text-13">
        <ComposerBanner.Scroll chainVerticalScroll className="max-h-(--dock-room,24rem)">
          <ul className="grid gap-0.5" data-testid="batch-rows">
            {items.map((item) => {
              const result = results[item.key] ?? null;
              const on = included(item);
              const open = openKeys.has(item.key);
              const current = phase.kind === "running" && phase.current === item.key;
              return (
                <li
                  className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-2 rounded-md py-1 max-md:py-1.5"
                  data-included={on}
                  data-request-id={item.requestId}
                  data-result={result?.status}
                  data-row-key={item.key}
                  data-testid="batch-row"
                  key={item.key}
                >
                  <span className="flex min-h-5 items-center touch:min-h-11 max-md:min-w-8 touch:justify-center">
                    <Checkbox
                      aria-label={`Include ${item.target}`}
                      checked={on}
                      data-testid="batch-row-include"
                      disabled={answering}
                      onCheckedChange={(checked) => setChoices({ ...choices, [item.key]: checked === true })}
                    />
                  </span>
                  <span className="grid min-w-0 gap-0.5">
                    {/* The target in full, never cut: a tap shows everything asked (§1.5). */}
                    <button
                      aria-expanded={open}
                      aria-label={`${item.targetLabel} ${item.target}. ${open ? "Hide" : "Show"} everything it asks`}
                      className="min-w-0 cursor-pointer rounded-sm text-start focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none touch:min-h-11"
                      data-testid="batch-row-toggle"
                      onClick={() => toggleOpen(item.key)}
                      type="button"
                    >
                      <span className="flex min-w-0 items-baseline gap-1.5">
                        <span className="shrink-0 text-muted-foreground">{item.targetLabel}</span>
                        <span className={cn("min-w-0 text-13 text-foreground [overflow-wrap:anywhere] max-md:text-14", props.icon === "file" && "font-mono text-12.5")} data-testid="batch-row-target" dir="auto">
                          {item.target}
                        </span>
                      </span>
                      {item.summary ? (
                        <span className="block truncate text-muted-foreground" data-testid="batch-row-summary" dir="auto">
                          {item.summary}
                        </span>
                      ) : null}
                    </button>
                    {item.flags.length > 0 && result === null ? (
                      <span className="flex flex-wrap gap-x-2 text-warning-foreground" data-testid="batch-row-flags">
                        {item.flags.map((flag) => (
                          <span className="inline-flex items-center gap-1" key={flag}>
                            <TriangleAlertIcon aria-hidden className="size-3 shrink-0" />
                            {flag}
                          </span>
                        ))}
                      </span>
                    ) : null}
                    {current && props.held ? (
                      <div className="grid justify-items-start gap-1">
                        <HeldEditLine held={props.held} />
                        {props.held.takeBack ? (
                          <button className="font-medium text-foreground underline underline-offset-2 touch:min-h-11" data-testid="held-edit-take-back" onClick={props.held.takeBack} type="button">
                            Take it back
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                    {open ? (
                      <div className="pt-1 pb-1.5" data-testid="batch-row-detail">
                        {item.detail}
                      </div>
                    ) : null}
                  </span>
                  <span className="flex min-h-5 items-center justify-end text-end touch:min-h-11" data-testid="batch-row-result">
                    {result ? <ResultLine result={result} /> : current ? <LoaderIcon aria-label="Answering" className="size-3.5 motion-safe:visible-animate-spin" /> : null}
                  </span>
                </li>
              );
            })}
          </ul>
        </ComposerBanner.Scroll>
        {props.error ? (
          <p className="text-destructive-foreground" role="alert">
            {props.error}
          </p>
        ) : null}
        {props.waiting}
      </ComposerBanner.Body>
    </div>
  );
});

function ResultLine(props: { readonly result: BatchItemResult }) {
  const { result } = props;
  const Icon = result.status === "allowed" ? CheckIcon : result.status === "denied" ? XIcon : CircleAlertIcon;
  return (
    <span className={cn("inline-flex max-w-56 items-start gap-1 text-12 max-md:text-13", result.status === "failed" ? "text-destructive-foreground" : "text-muted-foreground")}>
      <Icon aria-hidden className="mt-px size-3.5 shrink-0" />
      <span className="[overflow-wrap:anywhere]">{batchResultLabel(result)}</span>
    </span>
  );
}
