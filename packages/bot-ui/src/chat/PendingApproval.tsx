/**
 * A pending approval docked above the composer (simplify-v04 change 5). Adapted by hand from T3's
 * ComposerPendingApprovalPanel.tsx (what is asked, `1/N`) and ComposerPendingApprovalActions.tsx
 * (two visible buttons, the rest behind "⋯" with warnings), on our rows and labels: the plain verb
 * title and the exact target (bot-kit feed), Deny and Allow once visible and never in "⋯" (bot-kit
 * `splitApprovalActions`), "Always allow" in "⋯" with its scope in its own label (a browser site's
 * "Allow for this site" is a button of its own beside them), "View full request" one tap away. An
 * app write's text (a note, a page) can be edited in place first (DraftEditor; "Edit" beside View
 * full request, never a third button): Allow once then hands the edit over before it allows.
 * Props only; bot-web's DecisionDock renders it inside a ComposerBanner.
 */
import { dockPositionLabel, FILE_CONTENT_NOTE, shownApprovalTarget, splitApprovalActions, type ApprovalAction } from "@open-bots/bot-kit/chat";
import type { ApprovalDecision } from "@open-bots/t3-adapter/types";
import { EllipsisIcon, GlobeIcon, SearchIcon, ShieldCheckIcon, TriangleAlertIcon } from "lucide-react";
import { memo, useId, useSyncExternalStore, type ReactNode } from "react";

import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/menu";
import { useCardMemory } from "../lib/cardMemory";
import { cn } from "../lib/utils";
import { AppChip, appIcon } from "./AppTile";
import { AlwaysAllowItem, ApprovalReason, LeadsTo, CardError, FullAccessWhy, maskedText, EndedLine, KIND_ICON, refuseEnter, useRunner, type AlwaysAllowOffer, type ApprovalRow, type CardCommand } from "./Cards";
import { ChatCardButton } from "./ChatCard";
import { ComposerBanner } from "./ComposerBanner";
import { DiffText, DraftEditFields, EditedLine, editedInputText, useDraftEdit } from "./DraftEditor";
import { HeldEditLine, type HeldOnCard } from "./HeldEditLine";

const PHONE_QUERY = "(max-width: 767px)";
const subscribePhone = (listener: () => void) => {
  const query = typeof window === "undefined" || !window.matchMedia ? null : window.matchMedia(PHONE_QUERY);
  query?.addEventListener?.("change", listener);
  return () => query?.removeEventListener?.("change", listener);
};
/** The app's phone width (Tailwind's `max-md`), live. */
function usePhoneWidth(): boolean {
  return useSyncExternalStore(subscribePhone, () => (typeof window === "undefined" || !window.matchMedia ? false : window.matchMedia(PHONE_QUERY).matches), () => false);
}

export const PendingApproval = memo(function PendingApproval(props: {
  readonly row: ApprovalRow;
  readonly onRespond: CardCommand<[ApprovalDecision]>;
  /** This card's place among the decisions waiting in this chat (`1/N`, T3's counter). */
  readonly position?: { readonly index: number; readonly count: number } | undefined;
  readonly loadingFull?: boolean | undefined;
  readonly fullFailed?: boolean | undefined;
  readonly onRetryFull?: (() => void) | undefined;
  readonly alwaysAllow?: AlwaysAllowOffer | null | undefined;
  /** An edit's real place, when a link leads its path there (LeadsTo). */
  readonly leadsTo?: string | null | undefined;
  /** An edit's Allow that waits for a command to end, or didn't go through. */
  readonly held?: HeldOnCard | null | undefined;
  /** "Waiting since 9:14 AM", under the card. */
  readonly waiting?: ReactNode;
  /** The chat it is in (`<environment>|<thread>`), for what it remembers across remounts (DraftCard's `memoryScope`). */
  readonly memoryScope?: string | null | undefined;
  /** Allow once with the owner's edit of an app write's text (only the fields that differ): hands it over, then allows. Without it nothing is editable. */
  readonly onAllowEdited?: CardCommand<[Readonly<Record<string, string>>]> | undefined;
}) {
  const { row } = props;
  const { request } = row;
  // An Allow that waits is still running: Deny goes through a runner of its own.
  const allowing = useRunner();
  const meanwhile = useRunner();
  const held = props.held ?? null;
  const waits = held?.note.kind === "waiting";
  const { busy, error, run } = waits ? meanwhile : allowing;
  const [full, setFull] = useCardMemory(props.memoryScope ? `${props.memoryScope}|approval:${row.approval.requestId}:full` : null, false);
  const titleId = useId();
  const requestId = useId();
  const Icon = row.app ? appIcon(row.app.icon) : row.web === "search" ? SearchIcon : row.web !== null ? GlobeIcon : (KIND_ICON[row.approval.requestKind] ?? ShieldCheckIcon);
  const disabled = busy !== null || !row.approval.live;
  // Nothing is allowed unseen: while the arguments are only a preview, only Deny works.
  const unseen = row.needsFullInput;
  const editable = props.onAllowEdited && row.approval.live && !row.ended && !unseen ? (row.editable ?? null) : null;
  const edit = useDraftEdit(editable, props.memoryScope ? `${props.memoryScope}|approval:${row.approval.requestId}` : null);
  const changed = Object.keys(edit.changed).length > 0;
  const textField = editable?.fields.find((field) => field.multiline) ?? null;
  // Editing or edited, the text shows below at full width (the editor, or your words against the Bot's), not as the target.
  const editShown = editable !== null && (edit.editing || changed);
  const answer = (decision: ApprovalDecision) => (changed && decision === "accept" && props.onAllowEdited ? props.onAllowEdited(edit.changed) : props.onRespond(decision));
  const { visible, more } = splitApprovalActions(row.ended ? [] : waits ? row.actions.filter((action) => action.decision === "decline") : row.actions);
  const offer = !waits && props.alwaysAllow && !props.alwaysAllow.next && !row.ended ? props.alwaysAllow : null;
  // "Allow for this site" is a button beside Allow once; any other rule is a "⋯" item.
  const always = offer?.button ? null : offer;
  const sideButton = offer?.button ? offer : null;
  const label = (action: ApprovalAction) => (busy === action.decision ? `${action.label}…` : action.label);
  const blocks = (action: ApprovalAction) => disabled || (unseen && action.decision !== "decline" && action.decision !== "cancel");
  const Detail = row.detailIsCommand ? "code" : "span";
  // Whole, credentials masked (bot-kit `shownApprovalTarget`); View full request has the exact text.
  const shown = row.detail ? shownApprovalTarget(row.detail, { prose: row.connector }) : null;
  // Allow once is always the primary (v0.7: Grok's card, T3's Approve); Deny sits before it, a pill.
  const primary = "accept";
  const decisionButton = (action: ApprovalAction) => (
    <ChatCardButton
      // Phones: one button a row, Allow once first (§7).
      className={cn(action.decision === primary && "max-md:order-first")}
      data-decision={action.decision}
      data-edited={(changed && action.decision === "accept") || undefined}
      disabled={blocks(action)}
      key={action.decision}
      onClick={() => void run(action.decision, () => answer(action.decision))}
      title={action.warning ?? undefined}
      // Deny is as easy as Allow: a pill of the same height, never in "⋯" (§6 row 2).
      tone={action.decision === primary ? "primary" : "secondary"}
    >
      {action.warning ? <TriangleAlertIcon aria-hidden="true" className="size-3 shrink-0" /> : null}
      {label(action)}
    </ChatCardButton>
  );
  // Edit sits beside View full request wherever that is (never a third button): the body line, or on a phone the target's line.
  const editButton = (size: string) =>
    editable !== null ? (
      <button
        aria-expanded={edit.editing}
        className={cn("text-muted-foreground hover:text-foreground disabled:opacity-40", size)}
        data-testid="draft-edit"
        disabled={disabled}
        onClick={() => edit.setEditing(!edit.editing)}
        type="button"
      >
        {edit.editing ? "Done editing" : "Edit"}
      </button>
    ) : null;
  // "⋯": beside the buttons on a desktop; on a phone beside View full request, so
  // Allow once and Deny each take the full width (§6 row 2, QA v0.4 bug 5).
  const phone = usePhoneWidth();
  const options =
    more.length > 0 || always !== null ? (
      <Menu>
        <MenuTrigger
          disabled={busy !== null}
          render={
            <ChatCardButton aria-label="More approval options" data-testid="approval-more" icon tone="secondary">
              <EllipsisIcon aria-hidden="true" className="size-4" />
            </ChatCardButton>
          }
        />
        {/* Sized to its rows, left-aligned (T3 #22566); a long scoped label still wraps on a phone. */}
        <MenuPopup align="end" className="max-w-[min(22rem,calc(100vw-2rem))]" side="top" width="content">
          {more.map((action) => (
            <MenuItem
              aria-description={action.warning ?? undefined}
              data-decision={action.decision}
              disabled={blocks(action)}
              key={action.decision}
              onClick={() => void run(action.decision, () => props.onRespond(action.decision))}
            >
              {action.warning ? <TriangleAlertIcon aria-hidden="true" className="size-3 text-warning" /> : null}
              <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">{label(action)}</span>
            </MenuItem>
          ))}
          {always !== null ? <AlwaysAllowItem disabled={busy !== null || unseen || !row.approval.live} offer={always} onSelect={() => void run("always", always.onAlwaysAllow)} testId="approval-always-allow" /> : null}
        </MenuPopup>
      </Menu>
    ) : null;
  return (
    <div aria-labelledby={titleId} className="grid gap-1.5" data-request-id={row.approval.requestId} data-testid="approval-card" role="group">
      <ComposerBanner.Row layout="approval">
        <ComposerBanner.Icon>
          <Icon />
        </ComposerBanner.Icon>
        <ComposerBanner.Content>
          <span className="flex min-w-0 flex-1 flex-col items-start gap-1">
            <span className="flex w-full min-w-0 items-center gap-2 text-xs text-muted-foreground max-md:text-13">
              {/* The card's question, at the handoff card's title size: the strongest words in it (design-2). */}
              <span className="shrink-0 text-13.5 font-semibold text-strong max-md:text-14.5" data-testid="approval-title" id={titleId}>
                {row.title}
              </span>
              {row.subtitle ? <span className="min-w-0 truncate">{row.subtitle}</span> : null}
              {row.app ? <AppChip app={row.app} /> : null}
              {props.position && props.position.count > 1 ? (
                <span className="ms-auto shrink-0 tabular-nums" data-testid="dock-count">
                  {dockPositionLabel(props.position)}
                </span>
              ) : null}
            </span>
            {row.meta ? <span className="text-12.5 text-muted-foreground">{row.meta}</span> : null}
            {row.detail && !editShown ? (
              // Phones: "⋯" sits beside the target's View full request line, not on a row of its own,
              // and over it only: the target keeps the card's full width (QA v0.6: a long command wrapped
              // at ~28 characters beside a column kept clear for it).
              <span className="relative flex w-full min-w-0 flex-col items-stretch gap-0.5" data-testid="approval-target-row">
                {/* The exact target, whole and selectable (T3 #26255): never cut, it scrolls after ~8 lines
                    (on a phone with the keyboard up, less: the dock's room keeps Deny and Allow once in view). */}
                <Detail
                  className={cn(
                    "block w-full min-w-0 overflow-auto rounded-sm text-13 text-foreground select-text! [scrollbar-width:thin] focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none focus-visible:ring-inset max-md:text-14",
                    row.detailIsCommand
                      ? "max-h-40 font-mono text-xs leading-5 whitespace-pre-wrap wrap-anywhere max-md:max-h-[min(10rem,max(3.75rem,calc(var(--dock-room,24rem)-12rem)))] max-md:text-12.5"
                      : "max-h-20 whitespace-pre-line [overflow-wrap:anywhere]",
                  )}
                  data-approval-detail="complete"
                  data-testid="approval-target"
                  dir="auto"
                  tabIndex={0}
                >
                  {shown!.text}
                </Detail>
                {/* Phones: View full request (and Edit beside it, as on a desktop) is one 44px line under
                    the target, ⋯ at its end (simplify §0's phone count): Allow once and Deny then close the card. */}
                {phone ? (
                  <span className={cn("flex w-full min-w-0 items-center gap-x-4", options !== null && "pe-12")} data-testid="approval-target-line">
                    <button
                      aria-controls={full ? requestId : undefined}
                      aria-expanded={full}
                      className="flex min-h-11 min-w-0 cursor-pointer items-center rounded-sm text-start text-xs text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none"
                      data-testid="approval-target-toggle"
                      onClick={() => setFull(!full)}
                      type="button"
                    >
                      <span data-testid="approval-view-request">{full ? "Hide request" : "View full request"}</span>
                    </button>
                    {editButton("min-h-11 text-xs")}
                  </span>
                ) : null}
                {phone && options !== null ? (
                  <span className="absolute end-0 bottom-0" data-testid="approval-more-slot">
                    {options}
                  </span>
                ) : null}
              </span>
            ) : null}
            {props.leadsTo && row.detail ? <LeadsTo place={props.leadsTo} /> : null}
            {held !== null ? <HeldEditLine className="w-full text-xs text-muted-foreground max-md:text-13" held={held} /> : null}
            {row.reason ? <ApprovalReason className="line-clamp-2" reason={row.reason} /> : null}
            {row.fullAccess ? <FullAccessWhy fullAccess={row.fullAccess} /> : null}
          </span>
        </ComposerBanner.Content>
        <ComposerBanner.Actions className="max-md:grid max-md:grid-cols-1 max-md:gap-2">
          {/* One decision row (FLOW-WALK A9): "⋯", Deny, a site rule, then Allow once (the primary) last. */}
          {phone ? null : options}
          {visible.filter((action) => action.decision !== primary).map(decisionButton)}
          {sideButton?.button ? (
            <ChatCardButton
              aria-description={`Saves a rule for exactly: ${maskedText(sideButton.exact)}`}
              className="max-md:order-last"
              data-decision="always"
              data-testid={sideButton.button.testId}
              disabled={busy !== null || unseen || !row.approval.live}
              onClick={() => void run("always", sideButton.onAlwaysAllow)}
              // Enter never saves a rule (simplify §6 tests): a click, a tap or Space only.
              onKeyDown={refuseEnter}
              title={`Saves a rule for exactly: ${maskedText(sideButton.exact)}`}
              tone="secondary"
            >
              {`${sideButton.button.label}${busy === "always" ? "…" : ""}`}
            </ChatCardButton>
          ) : null}
          {visible.filter((action) => action.decision === primary).map(decisionButton)}
          {waits && held?.takeBack ? (
            <ChatCardButton data-testid="held-edit-take-back" onClick={held.takeBack} tone="secondary">
              Take it back
            </ChatCardButton>
          ) : null}
        </ComposerBanner.Actions>
      </ComposerBanner.Row>
      <ComposerBanner.Body className="grid gap-1 pe-1 text-xs text-muted-foreground max-md:ps-1 max-md:text-13">
        {editShown && editable !== null && textField !== null ? (
          <div className="grid gap-0.5 text-13 text-foreground max-md:text-14" data-edited={changed || undefined}>
            {edit.editing ? (
              <DraftEditFields disabled={disabled} editable={editable} state={edit} />
            ) : (
              <p className="max-h-40 cursor-text overflow-auto" data-testid="draft-diff" onClick={disabled ? undefined : () => edit.setEditing(true)}>
                <DiffText after={edit.values[textField.key]!} before={textField.value} />
              </p>
            )}
            {changed ? <EditedLine disabled={disabled} onReset={edit.reset} /> : null}
          </div>
        ) : null}
        {shown !== null && shown.hidden > 0 && !editShown ? (
          <p data-testid="approval-hidden">{shown.hidden === 1 ? "A key in it is hidden here." : `${shown.hidden} keys in it are hidden here.`} View full request shows the exact text.</p>
        ) : null}
        {/* "The server doesn't send the file's new content…" is under View full request (§1.7); any other note says why the card is as it is. */}
        {row.note && row.note !== FILE_CONTENT_NOTE ? <p data-testid="approval-note">{row.note}</p> : null}
        {sideButton?.button ? (
          <p data-testid="approval-always-exact">
            {sideButton.button.label} saves a rule for exactly <span className="font-mono break-all text-foreground">{maskedText(sideButton.exact)}</span>, and nothing else.
            {sideButton.note ? <> {sideButton.note}</> : null}
          </p>
        ) : null}
        {unseen ? (
          <p data-testid="approval-unseen" role={props.fullFailed ? "alert" : undefined}>
            {props.fullFailed ? "Couldn't load the whole request, so it can't be allowed yet. " : "Loading the whole request before it can be allowed…"}
            {props.fullFailed && props.onRetryFull ? (
              <button className="font-medium text-foreground underline underline-offset-2 touch:min-h-11" onClick={props.onRetryFull} type="button">
                Retry
              </button>
            ) : null}
          </p>
        ) : null}
        {row.ended ? <EndedLine detail="nothing was allowed or denied" text={row.ended} /> : null}
        <div className="flex flex-wrap items-center gap-x-3">
          {phone && row.detail && !editShown ? null : (
            <button
              aria-controls={full ? requestId : undefined}
              aria-expanded={full}
              className="text-xs text-muted-foreground hover:text-foreground touch:min-h-11 max-md:text-13"
              data-testid="approval-view-request"
              onClick={() => setFull(!full)}
              type="button"
            >
              {full ? "Hide request" : "View full request"}
            </button>
          )}
          {phone && row.detail && !editShown ? null : editButton("text-xs touch:min-h-11 max-md:text-13")}
          {props.waiting}
          {phone && options !== null && (!row.detail || editShown) ? <span className="ms-auto">{options}</span> : null}
        </div>
        {full ? (
          <ComposerBanner.Scroll>
            <div className="grid gap-2.5 pb-1" data-testid="approval-request" id={requestId}>
              {row.note === FILE_CONTENT_NOTE ? <p data-testid="approval-note">{row.note}</p> : null}
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-12.5">
                {request.why ? (
                  <>
                    <dt className="text-muted-foreground">Why</dt>
                    <dd className="text-foreground" data-testid="approval-why">
                      {request.why}
                    </dd>
                  </>
                ) : null}
                {request.tool ? (
                  <>
                    <dt className="text-muted-foreground">Tool</dt>
                    <dd className="font-mono break-all text-foreground">{request.tool}</dd>
                  </>
                ) : null}
                <dt className="text-muted-foreground">Kind</dt>
                <dd className="font-mono text-foreground">{request.kind}</dd>
                {request.prompt ? (
                  <>
                    <dt className="text-muted-foreground">Prompt</dt>
                    <dd className="whitespace-pre-wrap break-words text-foreground" dir="auto">
                      {request.prompt}
                    </dd>
                  </>
                ) : null}
              </dl>
              {request.input !== null ? (
                <div className="grid gap-1">
                  <div className="text-12 text-muted-foreground">
                    {request.inputLabel}
                    {changed ? " · with your edit" : null}
                    {request.inputTruncated ? (props.fullFailed ? " (preview: couldn't load the rest)" : props.loadingFull ? " (preview, loading the rest…)" : " (preview)") : null}
                  </div>
                  <pre className="rounded-lg bg-control px-2.5 py-2 font-mono text-12 leading-relaxed whitespace-pre-wrap break-all text-foreground" data-testid="approval-input">
                    {/* Once edited: what will go, the Bot's arguments with your text in place. */}
                    {changed && editable !== null ? editedInputText(editable, edit.changed) : request.input}
                  </pre>
                </div>
              ) : (
                <p className="text-12.5 text-muted-foreground">The provider sent no arguments with this request.</p>
              )}
            </div>
          </ComposerBanner.Scroll>
        ) : null}
        <CardError error={error} />
      </ComposerBanner.Body>
    </div>
  );
});
