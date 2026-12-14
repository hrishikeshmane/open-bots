/**
 * A routine proposal in a Bot's reply (bot-kit routines/proposal.ts): what it does (the exact
 * prompt, as plain text: never Markdown or HTML), when (in words, the next runs, on the owner's
 * clock), where it runs, and its runs a day against the cap. An offer OpenBots writes itself (the
 * primary Bot's Look ahead) says what it does in one plain line instead, its exact prompt one tap
 * away. Nothing exists until Create routine. Props only; bot-web decides the state and does the work.
 */
import { CalendarClockIcon, ChevronRightIcon, CircleCheckIcon, CircleSlashIcon, EllipsisIcon, PencilIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/menu";
import { Spinner } from "../components/spinner";
import { cn } from "../lib/utils";
import { ChatCard, ChatCardBody, ChatCardButton, ChatCardFooter, ChatCardHeader } from "./ChatCard";

export interface RoutineProposalView {
  readonly title: string;
  /** Sent as is, each time it runs. */
  readonly prompt: string;
  /** What it does in plain words (an offer of OpenBots' own): shown instead of the prompt, which folds behind it. */
  readonly summary?: string | null;
  /** "Weekdays at 7:30 AM", "Every hour", "Once, on Sat, Oct 17 at 9:00 AM". */
  readonly when: string;
  /** The zone the times are in, when it isn't this browser's; else null. */
  readonly zone: string | null;
  /** "Mon, Oct 19, 7:30 AM", … (at most three). */
  readonly nextRuns: ReadonlyArray<string>;
  /** "1 run a day · this Bot's cap is 48", or null to leave the line out. */
  readonly perDay: string | null;
  /** "In Chief of Staff's chat, at its permission level". */
  readonly where: string;
  /** It runs one time (a reminder): its prompt "It sends this:", never "…each time:". */
  readonly once?: boolean;
}

export type RoutineProposalState =
  | { readonly kind: "ready"; readonly warning: string | null }
  | { readonly kind: "creating" }
  | { readonly kind: "created"; readonly note: string | null }
  /** Valid, but this chat can't create it (over the cap, not a Bot's home chat). */
  | { readonly kind: "blocked"; readonly reason: string }
  | { readonly kind: "invalid"; readonly reason: string };

function Line(props: { readonly label: string; readonly children: ReactNode; readonly testId?: string }) {
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-2 max-md:grid-cols-[5rem_minmax(0,1fr)]" data-testid={props.testId}>
      <dt className="text-muted-foreground">{props.label}</dt>
      <dd className="min-w-0 text-foreground">{props.children}</dd>
    </div>
  );
}

/** Plain text on purpose: a proposal's prompt never renders as Markdown or HTML. */
function PromptText(props: { readonly prompt: string }) {
  return (
    <p className="mt-1 max-h-48 overflow-y-auto rounded-lg bg-control px-3 py-2 text-[13px] leading-relaxed break-words whitespace-pre-wrap text-strong max-md:text-sm" data-testid="proposal-prompt" dir="auto">
      {props.prompt}
    </p>
  );
}

export function RoutineProposalCard(props: {
  readonly view: RoutineProposalView | null;
  readonly state: RoutineProposalState;
  readonly error?: string | null;
  readonly onCreate?: (() => void) | undefined;
  readonly onEdit?: (() => void) | undefined;
  readonly onOpen?: (() => void) | undefined;
  /** An offer OpenBots made (the primary Bot's Look ahead): the owner may say Not now. */
  readonly onNotNow?: (() => void) | undefined;
  /** Its quieter way out, in the card's "⋯" (the draft card's pattern): "Don't offer again". */
  readonly dontOffer?: { readonly label: string; readonly onSelect: () => void } | undefined;
}) {
  const { view, state } = props;
  if (state.kind === "invalid" || view === null) {
    return (
      <ChatCard data-state="invalid" data-testid="proposal-card" tone="error">
        <ChatCardHeader icon={<CircleSlashIcon />} subtitle="Nothing was created" title="This routine proposal can't be used" tone="error" />
        <ChatCardBody className="pb-3">
          <p className="text-[13px] text-muted-foreground max-md:text-sm" data-testid="proposal-problem">
            {state.kind === "invalid" ? state.reason : "It couldn't be read."}
          </p>
        </ChatCardBody>
      </ChatCard>
    );
  }
  return (
    <ChatCard data-state={state.kind} data-testid="proposal-card">
      <ChatCardHeader
        icon={state.kind === "created" ? <CircleCheckIcon /> : <CalendarClockIcon />}
        subtitle={state.kind === "created" ? "Created" : "A routine proposal · nothing runs until you create it"}
        title={
          <span data-testid="proposal-title" dir="auto">
            {view.title}
          </span>
        }
      />
      <ChatCardBody>
        <dl className="grid gap-1 text-[13px] max-md:text-sm">
          <Line label="When" testId="proposal-when">
            {view.when}
            {view.zone ? <span className="text-muted-foreground"> ({view.zone})</span> : null}
          </Line>
          {view.nextRuns.length > 0 ? (
            <Line label="Next" testId="proposal-next">
              {view.nextRuns.join(" · ")}
            </Line>
          ) : null}
          <Line label="Where">{view.where}</Line>
          {view.perDay === null ? null : (
            <Line label="Runs" testId="proposal-per-day">
              {view.perDay}
            </Line>
          )}
        </dl>
        {view.summary ? (
          <>
            <p className="mt-2.5 text-[13px] leading-relaxed text-foreground max-md:text-sm" data-testid="proposal-summary" dir="auto">
              {view.summary}
            </p>
            <details className="group mt-1.5" data-testid="proposal-details">
              <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-xs text-muted-foreground select-none hover:text-foreground max-md:min-h-11 max-md:text-[13px] [&::-webkit-details-marker]:hidden">
                {view.once ? "What it sends" : "What it sends each time"}
                <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 transition-transform duration-(--duration-press) ease-(--ease-out) group-open:rotate-90 motion-reduce:transition-none" />
              </summary>
              <PromptText prompt={view.prompt} />
            </details>
          </>
        ) : (
          <>
            <p className="mt-2.5 text-xs text-muted-foreground max-md:text-[13px]">{view.once ? "It sends this:" : "It sends this each time:"}</p>
            <PromptText prompt={view.prompt} />
          </>
        )}
        {state.kind === "blocked" ? (
          <p className="mt-2 text-xs text-warning-foreground max-md:text-[13px]" data-testid="proposal-blocked" role="status">
            {state.reason}
          </p>
        ) : state.kind === "ready" && state.warning ? (
          <p className="mt-2 text-xs text-warning-foreground max-md:text-[13px]" data-testid="proposal-warning">
            {state.warning}
          </p>
        ) : state.kind === "created" && state.note ? (
          <p className="mt-2 text-xs text-muted-foreground max-md:text-[13px]">{state.note}</p>
        ) : null}
        {props.error ? (
          <p className="mt-2 text-xs text-error-foreground max-md:text-[13px]" data-testid="proposal-error" role="alert">
            {props.error}
          </p>
        ) : null}
      </ChatCardBody>
      {/* A once reminder that ran has no routine left to open, and nothing left to do. */}
      {state.kind === "created" && !props.onOpen ? null : (
        <ChatCardFooter stack>
          {state.kind === "created" ? (
            <ChatCardButton data-testid="proposal-open" onClick={props.onOpen} tone="secondary">
              Open routine
            </ChatCardButton>
          ) : (
            <>
              {props.dontOffer ? (
                <Menu>
                  <MenuTrigger
                    disabled={state.kind === "creating"}
                    render={
                      <ChatCardButton aria-label="More options" className="me-auto" data-testid="proposal-more" icon tone="ghost">
                        <EllipsisIcon aria-hidden="true" className="size-4" />
                      </ChatCardButton>
                    }
                  />
                  <MenuPopup align="start" side="top">
                    <MenuItem className="max-md:min-h-11" data-testid="proposal-dont-offer" onClick={props.dontOffer.onSelect}>
                      {props.dontOffer.label}
                    </MenuItem>
                  </MenuPopup>
                </Menu>
              ) : null}
              {props.onNotNow ? (
                <ChatCardButton className={cn(state.kind === "creating" && "pointer-events-none opacity-50")} data-testid="proposal-not-now" onClick={props.onNotNow} tone="ghost">
                  Not now
                </ChatCardButton>
              ) : null}
              {props.onEdit ? (
                <ChatCardButton className={cn(state.kind === "creating" && "pointer-events-none opacity-50")} data-testid="proposal-edit" onClick={props.onEdit} tone="ghost">
                  <PencilIcon className="size-3.5" /> Edit first
                </ChatCardButton>
              ) : null}
              <ChatCardButton data-testid="proposal-create" disabled={state.kind !== "ready"} onClick={props.onCreate} tone="primary">
                {state.kind === "creating" ? <Spinner className="size-3.5" /> : null}
                {state.kind === "creating" ? "Creating…" : "Create routine"}
              </ChatCardButton>
            </>
          )}
        </ChatCardFooter>
      )}
    </ChatCard>
  );
}
