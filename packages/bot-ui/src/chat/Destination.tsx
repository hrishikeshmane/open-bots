/**
 * Where a draft goes, at the top of its card (research 16 §6 #4): the account it sends as, the
 * recipients, channel, repo or guests resolved from the tool input, and the risky cases flagged.
 * A risky one needs a tap on the destination ("Tap to confirm: #exec-team in Acme") before Send
 * works; one the app doesn't show needs "View full request" opened first. Props only: the view
 * is bot-kit's `assessDestination`, the card owns `confirmed` and `reviewed`.
 */
import type { DestinationView } from "@open-bots/bot-kit/chat";
import { CheckIcon, EyeIcon, TriangleAlertIcon } from "lucide-react";
import { Fragment, useSyncExternalStore } from "react";

import { cn } from "../lib/utils";

/** Addressed people shown before "+N more" (the full list is in View full request). */
const SHOWN_ITEMS = 6;

const FINE_POINTER = "(hover: hover) and (pointer: fine)";
const finePointerQuery = () => (typeof window === "undefined" || !window.matchMedia ? null : window.matchMedia(FINE_POINTER));
const subscribeFinePointer = (listener: () => void) => {
  const query = finePointerQuery();
  query?.addEventListener?.("change", listener);
  return () => query?.removeEventListener?.("change", listener);
};
/** A mouse or trackpad: the confirm says Click; a finger's says Tap (FLOW-WALK A9). */
const useFinePointer = () => useSyncExternalStore(subscribeFinePointer, () => finePointerQuery()?.matches === true, () => false);

function Badge(props: { readonly children: string; readonly testId: string }) {
  return (
    <span className="shrink-0 rounded-[5px] bg-warning-surface px-1 text-[11px] leading-4 font-medium text-warning-foreground max-md:text-[12px]" data-testid={props.testId}>
      {props.children}
    </span>
  );
}

/** Why the full request must be read, one line each. */
function ReviewReasons(props: { readonly reasons: ReadonlyArray<string> }) {
  return (
    <ul className="mt-1 grid gap-0.5 text-muted-foreground" data-testid="destination-review-reasons">
      {props.reasons.map((reason) => (
        <li className="[overflow-wrap:anywhere]" dir="auto" key={reason}>
          {reason}
        </li>
      ))}
    </ul>
  );
}

export function DraftDestinationPanel(props: {
  readonly view: DestinationView;
  readonly confirmed: boolean;
  readonly onConfirm: () => void;
  readonly reviewed: boolean;
  /** Opens the full request and, for a full (not preview) input, counts as reviewing it. */
  readonly onReview: () => void;
  /** The full request is open below (it may have been opened on a preview, before this input). */
  readonly requestOpen?: boolean | undefined;
  readonly disabled?: boolean | undefined;
}) {
  const { view } = props;
  const fine = useFinePointer();
  const reviewButton = (
    <button
      aria-pressed={props.reviewed}
      className="mt-1 inline-flex items-center gap-1.5 font-medium text-foreground underline underline-offset-2 disabled:opacity-40 max-md:min-h-11"
      data-testid="destination-review"
      disabled={props.disabled}
      onClick={props.onReview}
      type="button"
    >
      <EyeIcon aria-hidden="true" className="size-3.5" />
      {props.reviewed ? "Reviewed: Send is on" : props.requestOpen ? "I've reviewed the full request" : "View full request"}
    </button>
  );
  if (view.status !== "resolved") {
    const loading = view.status === "truncated";
    return (
      <div
        className="mx-3.5 mt-2.5 rounded-[10px] border border-dashed border-border px-3 py-2 text-[12.5px] max-md:text-[13.5px]"
        data-state={loading ? "loading" : props.reviewed ? "reviewed" : "review"}
        data-testid="draft-destination"
      >
        <p className={cn("flex items-start gap-1.5", loading ? "text-muted-foreground" : "text-warning-foreground")} data-kind={view.flags[0]?.kind} data-testid="destination-flag">
          {loading ? null : <TriangleAlertIcon aria-hidden="true" className="mt-[3px] size-3 shrink-0" />}
          {view.flags[0]?.text}
        </p>
        {view.review.length > 0 ? <ReviewReasons reasons={view.review} /> : null}
        {loading ? null : reviewButton}
      </div>
    );
  }
  const unshared = (label: string) => label === "From" || label === "As" || label === "Also in the request";
  const addressed = view.rows.filter((row) => !unshared(row.label)).flatMap((row) => row.items);
  // "New" per item only tells something when some are new and some aren't (the flag says the rest).
  const fresh = addressed.filter((item) => item.isNew).length;
  const badgeNew = fresh > 0 && fresh < addressed.length;
  // Up to SHOWN_ITEMS addressed items across rows (To, Cc, Bcc…), then "+N more"; the account
  // always shows, and what the card couldn't account for gets its own (larger) allowance.
  let budget = SHOWN_ITEMS;
  const rows = view.rows.map((row) => {
    if (row.label === "From" || row.label === "As") return { row, items: row.items, hidden: 0 };
    if (row.label === "Also in the request") return { row, items: row.items.slice(0, 8), hidden: Math.max(0, row.items.length - 8) };
    const items = row.items.slice(0, Math.max(0, budget));
    budget -= items.length;
    return { row, items, hidden: row.items.length - items.length };
  });
  return (
    <div
      className={cn("mx-3.5 mt-2.5 rounded-[10px] border px-3 py-2 text-[12.5px] max-md:text-[13.5px]", (view.needsConfirm && !props.confirmed) || (view.needsReview && !props.reviewed) ? "border-warning/40" : "border-border-soft")}
      data-review={view.needsReview ? (props.reviewed ? "reviewed" : "required") : undefined}
      data-state={view.needsConfirm ? (props.confirmed ? "confirmed" : "confirm") : "clear"}
      data-testid="draft-destination"
    >
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
        {rows.map(({ row, items, hidden }) => {
          return (
            <Fragment key={row.label}>
              <dt className="text-faint">{row.label}</dt>
              <dd className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5" data-testid="destination-row">
                {items.map((item) => (
                  <span className="inline-flex max-w-full flex-wrap items-baseline gap-x-1.5" key={`${item.primary}:${item.secondary ?? ""}`}>
                    {/* The address, channel or repo itself, in full (it wraps, never cut): never a display name in its place. */}
                    <b className="font-medium [overflow-wrap:anywhere] text-strong" dir="ltr">
                      {item.primary}
                    </b>
                    {item.secondary ? (
                      <span className="min-w-0 max-w-full truncate text-muted-foreground" dir="auto">
                        {item.secondary}
                      </span>
                    ) : null}
                    {item.external ? <Badge testId="destination-external">External</Badge> : null}
                    {item.isNew && badgeNew ? <Badge testId="destination-new">New</Badge> : null}
                  </span>
                ))}
                {hidden > 0 ? <span className="text-muted-foreground">+{hidden} more</span> : null}
              </dd>
            </Fragment>
          );
        })}
      </dl>
      {view.flags.length > 0 ? (
        <ul className="mt-2 grid gap-0.5">
          {view.flags.map((flag) => (
            <li className="flex items-start gap-1.5 text-warning-foreground" data-kind={flag.kind} data-testid="destination-flag" key={flag.kind}>
              <TriangleAlertIcon aria-hidden="true" className="mt-[3px] size-3 shrink-0" />
              <span className="min-w-0 [overflow-wrap:anywhere]" dir="auto">
                {flag.text}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {view.needsReview ? (
        // Fail closed: what the card can't vouch for, and the one way past it.
        <div className="mt-2 rounded-lg border border-dashed border-warning/40 px-2.5 py-1.5" data-testid="destination-review-box">
          <p className="font-medium text-warning-foreground">Read the full request before sending</p>
          <ReviewReasons reasons={view.review} />
          {reviewButton}
        </div>
      ) : null}
      {view.needsConfirm ? (
        <button
          aria-checked={props.confirmed}
          className={cn(
            "mt-2 flex w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-start font-medium transition-colors disabled:opacity-40 max-md:min-h-11",
            props.confirmed ? "border-border-soft bg-control text-strong" : "border-warning/40 bg-warning-surface text-warning-foreground hover:border-warning/60",
          )}
          data-testid="destination-confirm"
          disabled={props.disabled}
          onClick={props.onConfirm}
          role="checkbox"
          type="button"
        >
          <span
            aria-hidden="true"
            className={cn("grid size-4 shrink-0 place-items-center rounded-[4px] border", props.confirmed ? "border-primary bg-primary text-primary-foreground" : "border-current")}
          >
            {props.confirmed ? <CheckIcon className="size-3" strokeWidth={3} /> : null}
          </span>
          <span className="min-w-0 truncate" dir="auto">
            {props.confirmed ? `Confirmed: ${view.summary}` : `${fine ? "Click" : "Tap"} to confirm: ${view.summary}`}
          </span>
        </button>
      ) : null}
    </div>
  );
}
