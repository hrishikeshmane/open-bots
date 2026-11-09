/**
 * `/bots/$slug/apps/activity`: the Bot's connector calls, newest first, from the connectors-mcp
 * audit (one line per call, refusals included; inputs are never logged, only their hash).
 */
import { auditRow } from "@open-bots/bot-kit/connectors";
import type { ConnectorAuditPage } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link, useParams } from "@tanstack/react-router";
import { RefreshCwIcon, ShieldCheckIcon, TriangleAlertIcon } from "lucide-react";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { useBotRecord } from "../../lib/bots";
import { refreshConnectors, useBotAudit } from "../../lib/connectors";
import { formatAuditTime } from "./AppsDetails";
import { AppMark, ClassChip, Notice, PHONE_TAP } from "./parts";

const TONE: Readonly<Record<string, string>> = {
  neutral: "text-muted-foreground",
  good: "text-success-foreground",
  warning: "text-warning-foreground",
  bad: "text-destructive-foreground",
};

export function ActivityPage() {
  const { slug } = useParams({ strict: false }) as { slug: string };
  const { record } = useBotRecord(slug);
  const audit = useBotAudit(slug, 200, 15_000);
  const page = "value" in audit ? audit.value : null;
  const name = record?.spec?.name ?? slug;
  return (
    <>
      <PageHeader
        actions={
          <>
            <Button aria-label="Refresh" className={PHONE_TAP} onClick={() => void refreshConnectors(`audit:${slug}`)} size="icon-sm" variant="ghost">
              <RefreshCwIcon />
            </Button>
            <Button className={PHONE_TAP} data-testid="activity-apps" render={<Link params={{ slug }} to="/bots/$slug/apps" />} size="sm" variant="ghost">
              Apps
            </Button>
          </>
        }
        noDetailsToggle
        subtitle="Every connector call, refusals included. Inputs are never logged."
        title={`${name} · Activity`}
      />
      <PageBody>
        {audit.status === "no-control" ? (
          <Notice action={<Button className={`rounded-full px-4 ${PHONE_TAP}`} render={<Link to="/connect" />} size="sm">Connect again</Button>} title="Connect this browser again">
            Connect this browser again to see its app activity.
          </Notice>
        ) : page === null ? (
          audit.status === "error" ? (
            <p className="px-1 text-[13px] text-destructive-foreground">{audit.error}</p>
          ) : (
            <p className="inline-flex items-center gap-2 px-1 text-sm text-muted-foreground">
              <Spinner className="size-4" /> Loading
            </p>
          )
        ) : page.entries.length === 0 ? (
          <Notice testId="activity-empty" title="No calls yet">
            {name} hasn't used an app yet. Calls show up here as they happen, the ones that were refused too.
          </Notice>
        ) : (
          <div className="grid gap-3" data-testid="activity-page">
            {page.archived ? (
              // An earlier grant's calls, never shown as current (C-004).
              <p className="rounded-xl border border-border-soft bg-surface px-4 py-3 text-[13px] text-muted-foreground" data-testid="activity-archived">
                <span className="font-medium text-strong">Earlier activity.</span> These calls are from before {name}'s apps were removed
                {page.archivedAt ? ` (${formatAuditTime(page.archivedAt)})` : ""}. Calls from its current apps show up here as it makes them.
              </p>
            ) : null}
            <div className="grid grid-cols-[minmax(0,1fr)] divide-y divide-border-soft overflow-hidden rounded-xl border border-border-soft bg-surface shadow-card">
              {page.entries.map((entry, index) => {
                const row = auditRow(entry, index);
                return (
                  <div className="grid grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-3 px-4 py-2.5 max-md:py-3" data-outcome={row.outcome} data-testid="activity-row" key={row.key}>
                    <AppMark size={16} slug={row.appSlug ?? "other"} />
                    <div className="min-w-0">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="text-[13px] font-medium text-strong max-md:text-[15px]">
                          {row.app}: {row.action}
                        </span>
                        <ClassChip cls={row.cls} />
                      </div>
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-[12px] max-md:text-[13px]">
                        <span className={cn(TONE[row.tone])}>{row.label}</span>
                        {row.durationMs !== null ? <span className="text-faint">{row.durationMs < 1000 ? `${row.durationMs} ms` : `${(row.durationMs / 1000).toFixed(1)} s`}</span> : null}
                        <code className="truncate font-mono text-[11px] text-faint" title={entry.tool}>
                          {entry.tool}
                        </code>
                      </div>
                    </div>
                    <time className="text-[12px] text-faint tabular-nums" dateTime={row.at} title={row.at}>
                      {formatAuditTime(row.at)}
                    </time>
                  </div>
                );
              })}
            </div>
            <ChainState chain={page.chain ?? null} />
            <p className="px-1 text-[12px] text-faint">
              {page.truncated ? `The newest ${page.entries.length} of a long log. ` : `${page.total} call${page.total === 1 ? "" : "s"}. `}
              The whole log is on the server at <code className="font-mono text-[11.5px]">{page.file}</code> (one JSON line per call).
            </p>
          </div>
        )}
      </PageBody>
    </>
  );
}

/** Whether the log is as it was written (its hash chain and the heads the launcher recorded). */
function ChainState(props: { readonly chain: NonNullable<ConnectorAuditPage["chain"]> | null }) {
  const { chain } = props;
  if (chain === null || chain.status === "too_large") return null;
  if (chain.status === "altered") {
    return (
      <div className="grid gap-1 rounded-xl border border-warning/30 bg-warning-surface px-4 py-3 text-[13px] text-warning-foreground" data-state="altered" data-testid="activity-chain" role="status">
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <TriangleAlertIcon className="size-4" /> Log altered
        </span>
        <span>{chain.breaks[0]}</span>
        <span className="text-[12px] opacity-90">
          Lines were changed or removed after they were written. The check catches edits by an agent or by accident, not by someone who can act as your user on the server.
        </span>
      </div>
    );
  }
  if (chain.status === "unchained") {
    return (
      <p className="px-1 text-[12px] text-faint" data-state="unchained" data-testid="activity-chain">
        These lines are from before the log was chained, so they can't be verified.
      </p>
    );
  }
  return (
    <p className="inline-flex items-center gap-1.5 px-1 text-[12px] text-muted-foreground" data-state="verified" data-testid="activity-chain">
      <ShieldCheckIcon className="size-3.5 text-success-foreground" /> Verified: no recorded line was changed
      {chain.unchained > 0 ? ` (${chain.unchained} older line${chain.unchained === 1 ? "" : "s"} from before chaining not checked)` : ""}.
    </p>
  );
}
