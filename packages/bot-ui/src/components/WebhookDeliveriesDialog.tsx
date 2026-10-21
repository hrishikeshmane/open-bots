// Adapted from T3 Code apps/web/src/components/settings/ScheduledTasksSettings.tsx @ 88d104a35f (see ../../SYNC.md)
// (WebhookDeliveriesDialog, DeliveryBlock, DELIVERY_OUTCOME_LABELS, deliveryOutcomeVariant): the
// markup, classes and states as upstream; the data (T3's environment queries) and every word are
// props, so a wrapper loads the deliveries and names things in its own words. Defaults are T3's.
import type { ReactNode } from "react";

import { Badge } from "./badge";
import { Button } from "./button";
import { Dialog, DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "./dialog";
import { Label } from "./label";

export interface WebhookDeliverySummary {
  readonly id: string;
  readonly receivedAt: string;
  readonly method: string;
  readonly outcome: string;
  readonly signatureVerified: boolean;
  readonly missingFields: ReadonlyArray<string>;
  readonly error: string | null;
}

export interface WebhookDelivery extends WebhookDeliverySummary {
  readonly query: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly bodyTruncated: boolean;
  readonly renderedPrompt: string | null;
}

export interface WebhookDeliveriesCopy {
  readonly title: string;
  readonly description: string;
  readonly loadingOne: string;
  readonly loadingAll: string;
  readonly none: string;
  readonly signatureVerified: string;
  readonly prompt: string;
  readonly noRun: string;
  readonly emptyPlaceholders: (fields: ReadonlyArray<string>) => string;
  readonly headers: string;
  readonly query: string;
  readonly body: (truncated: boolean) => string;
  readonly emptyBody: string;
  readonly back: string;
  readonly refresh: string;
  readonly done: string;
  readonly outcomes: Readonly<Record<string, string>>;
}

export const DELIVERY_OUTCOME_LABELS: Readonly<Record<string, string>> = {
  accepted: "Ran",
  dispatch_failed: "Run failed",
  rejected_signature: "Bad signature",
  disabled: "Task paused",
  rate_limited: "Rate limited",
  expired: "Too old",
};

export const T3_DELIVERIES_COPY = (taskTitle: string): WebhookDeliveriesCopy => ({
  title: `Deliveries · ${taskTitle}`,
  description: "Recent requests to this task's webhook URL.",
  loadingOne: "Loading delivery…",
  loadingAll: "Loading deliveries…",
  none: "No requests yet.",
  signatureVerified: "Signature verified",
  prompt: "Prompt sent to the agent",
  noRun: "No run was started for this request.",
  emptyPlaceholders: (fields) => `Empty placeholders: ${fields.join(", ")}`,
  headers: "Headers",
  query: "Query",
  body: (truncated) => (truncated ? "Body (truncated)" : "Body"),
  emptyBody: "(empty)",
  back: "Back",
  refresh: "Refresh",
  done: "Done",
  outcomes: DELIVERY_OUTCOME_LABELS,
});

export function deliveryOutcomeVariant(outcome: string) {
  if (outcome === "accepted") return "success";
  if (outcome === "disabled" || outcome === "rate_limited" || outcome === "expired") {
    return "warning";
  }
  return "error";
}

export function WebhookDeliveriesDialog({
  copy,
  deliveries,
  selectedId,
  selected,
  error,
  pending,
  relative,
  onSelect,
  onRefresh,
  onClose,
  showHeaders = true,
  rowLabel = (delivery) => delivery.method,
  ...rest
}: {
  readonly copy: WebhookDeliveriesCopy;
  /** null while loading. */
  readonly deliveries: ReadonlyArray<WebhookDeliverySummary> | null;
  readonly selectedId: string | null;
  /** null while the selected one loads. */
  readonly selected: WebhookDelivery | null;
  readonly error: string | null;
  readonly pending: boolean;
  /** "2 minutes ago" for an ISO time (T3's ScheduledRelativeLabel). */
  readonly relative: (iso: string) => ReactNode;
  readonly onSelect: (id: string | null) => void;
  readonly onRefresh: () => void;
  readonly onClose: () => void;
  /** The request's headers block (T3 shows it). */
  readonly showHeaders?: boolean;
  /** A row's (and the detail's) name for a request: its method by default, as upstream. */
  readonly rowLabel?: (delivery: WebhookDeliverySummary) => ReactNode;
  readonly "data-testid"?: string;
}) {
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogPopup className="max-w-2xl" data-testid={rest["data-testid"]}>
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          {selectedId !== null && selected === null && error === null ? (
            <p className="text-sm text-muted-foreground" role="status">
              {copy.loadingOne}
            </p>
          ) : selected ? (
            <div className="space-y-4" data-delivery={selected.id} data-testid="delivery-detail">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Badge variant={deliveryOutcomeVariant(selected.outcome)}>
                  {copy.outcomes[selected.outcome] ?? selected.outcome}
                </Badge>
                <span>
                  {rowLabel(selected)} · {relative(selected.receivedAt)}
                </span>
                {selected.signatureVerified ? (
                  <span className="text-muted-foreground">{copy.signatureVerified}</span>
                ) : null}
              </div>
              {selected.error ? <p className="text-sm text-destructive">{selected.error}</p> : null}
              <DeliveryBlock title={copy.prompt}>
                {selected.renderedPrompt ?? copy.noRun}
              </DeliveryBlock>
              {selected.missingFields.length > 0 ? (
                <p className="text-sm text-muted-foreground">
                  {copy.emptyPlaceholders(selected.missingFields)}
                </p>
              ) : null}
              {showHeaders ? (
                <DeliveryBlock title={copy.headers}>
                  {Object.entries(selected.headers)
                    .map(([name, value]) => `${name}: ${value}`)
                    .join("\n")}
                </DeliveryBlock>
              ) : null}
              {selected.query ? (
                <DeliveryBlock title={copy.query}>{selected.query}</DeliveryBlock>
              ) : null}
              <DeliveryBlock title={copy.body(selected.bodyTruncated)}>
                {selected.body || copy.emptyBody}
              </DeliveryBlock>
            </div>
          ) : selectedId !== null ? null : deliveries === null ? (
            <p className="text-sm text-muted-foreground" role="status">
              {copy.loadingAll}
            </p>
          ) : deliveries.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="deliveries-none">{copy.none}</p>
          ) : (
            <ul className="divide-y divide-border" data-testid="deliveries-list">
              {deliveries.map((delivery) => (
                <li key={delivery.id}>
                  <button
                    type="button"
                    className="flex w-full flex-wrap items-center gap-2 py-2 text-left text-sm hover:bg-accent/40"
                    data-delivery={delivery.id}
                    data-outcome={delivery.outcome}
                    data-testid="delivery-row"
                    onClick={() => onSelect(delivery.id)}
                  >
                    <Badge variant={deliveryOutcomeVariant(delivery.outcome)}>
                      {copy.outcomes[delivery.outcome] ?? delivery.outcome}
                    </Badge>
                    <span>{rowLabel(delivery)}</span>
                    <span className="text-muted-foreground">
                      {relative(delivery.receivedAt)}
                    </span>
                    {delivery.missingFields.length > 0 ? (
                      <span className="text-muted-foreground">
                        {delivery.missingFields.length} empty placeholder
                        {delivery.missingFields.length === 1 ? "" : "s"}
                      </span>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </DialogPanel>
        <DialogFooter>
          {selectedId !== null ? (
            <Button variant="outline" size="sm" onClick={() => onSelect(null)}>
              {copy.back}
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={onRefresh}
            >
              {copy.refresh}
            </Button>
          )}
          <DialogClose render={<Button size="sm" />}>{copy.done}</DialogClose>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function DeliveryBlock({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <Label>{title}</Label>
      <pre className="max-h-64 overflow-auto rounded-md bg-muted p-2 text-xs whitespace-pre-wrap break-all">
        {children}
      </pre>
    </div>
  );
}
