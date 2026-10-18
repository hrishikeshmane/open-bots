/**
 * The details pane's "Apps" section for a Bot: what it may do in which app (from the launcher's
 * allowlist), and its latest connector calls from the connectors-mcp audit (time, action, class,
 * how it went), with links to manage the apps and to the full log.
 */
import { auditRow, CLASS_ORDER, connectorApp, connectorSupport, draftFromAllowlist } from "@open-bots/bot-kit/connectors";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";

import type { DetailsSectionProps } from "../../app/registry/types";
import { useServerInfo } from "../../connection/hooks";
import { runtimeConfig } from "../../connection/runtimeConfig";
import { useBotRecord } from "../../lib/bots";
import { useBotAudit, useBotConnectors, useConnectorCatalog, useConnectorsOverview, useExecutor } from "../../lib/connectors";
import { AppMark, ClassChips, LINK_TAP } from "./parts";

const devBuild = () => import.meta.env.DEV || runtimeConfig().allowAnyBotProvider === true;
const TONE: Readonly<Record<string, string>> = {
  neutral: "text-muted-foreground",
  good: "text-success-foreground",
  warning: "text-warning-foreground",
  bad: "text-destructive-foreground",
};

export function formatAuditTime(iso: string, now = Date.now()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const sameDay = new Date(now).toDateString() === date.toDateString();
  return sameDay ? date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** The details pane's block heading (F3's sections draw theirs the same way: same size, colour, rhythm). */
const HEADING = "mb-1.5 flex min-h-6 items-center text-xs font-medium text-faint max-md:text-[13px]";

export function AppsDetails(props: DetailsSectionProps) {
  const slug = props.selection.kind === "bot" ? props.selection.slug : null;
  return slug === null ? null : (
    <div aria-labelledby="details-apps-heading" role="group">
      <div className={HEADING}>
        <h2 id="details-apps-heading">Apps</h2>
      </div>
      <BotApps slug={slug} />
    </div>
  );
}

function BotApps(props: { readonly slug: string }) {
  const { directory, record } = useBotRecord(props.slug);
  const info = useServerInfo(directory.environmentId);
  const executor = useExecutor();
  const connectors = useBotConnectors(props.slug);
  const catalog = useConnectorCatalog();
  const audit = useBotAudit(props.slug, 5, 15_000);
  const overview = useConnectorsOverview();
  if (directory.status === "no-control") {
    return <p className="px-1 text-[12.5px] text-muted-foreground">Pair with the launcher to see this Bot's apps.</p>;
  }
  // Its record or the server's providers aren't read yet (an offline load, the computer asleep):
  // nothing is known about its provider, so no "Pick a provider…" (QA pass 2, shot 85).
  if (record === null || info === null) {
    return (
      <p className="px-1 text-[12.5px] text-muted-foreground" data-testid="apps-details-pending">
        {directory.status === "error" ? "Shown once your computer answers." : "Checking…"}
      </p>
    );
  }
  const instanceId = record.state?.providerInstanceId ?? null;
  const driver = info?.providers.find((provider) => provider.instanceId === instanceId)?.driver ?? null;
  const support = connectorSupport({ driver, instanceId, dev: devBuild() });
  if (!support.ok) {
    return (
      <p className="px-1 text-[12.5px] text-muted-foreground" data-testid="apps-details-claude-only">
        {support.reason}
      </p>
    );
  }
  const status = "value" in executor ? executor.value : null;
  const grants = draftFromAllowlist("value" in connectors ? (connectors.value?.allowlist ?? null) : null);
  const apps = "value" in catalog ? (catalog.value?.apps ?? []) : [];
  const entries = "value" in audit ? (audit.value?.entries ?? []) : [];
  const archived = "value" in audit && audit.value?.archived === true;
  const paused = "value" in overview ? (overview.value?.bots.find((bot) => bot.botId === props.slug)?.paused ?? null) : null;
  const policy = "value" in overview ? (overview.value?.policy ?? null) : null;
  return (
    <div className="grid gap-4" data-testid="apps-details">
      <div className="-mx-2 grid gap-0.5">
        {status !== null && !status.configured ? (
          <Link className="grid grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-lg px-2 py-1.75 hover:bg-row-hover max-md:min-h-12" to="/apps">
            <AppMark size={16} slug="other" />
            <span className="min-w-0">
              <b className="block truncate text-[13px] font-medium text-strong">Connect apps</b>
              <span className="block truncate text-[12px] text-muted-foreground">Set up Executor first</span>
            </span>
            <ChevronRightIcon className="size-3 text-faint" />
          </Link>
        ) : grants.length === 0 ? (
          <Link className="grid grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-lg px-2 py-1.75 hover:bg-row-hover max-md:min-h-12" data-testid="apps-details-empty" params={{ slug: props.slug }} to="/bots/$slug/apps">
            <AppMark size={16} slug="other" />
            <span className="min-w-0">
              <b className="block truncate text-[13px] font-medium text-strong">No apps yet</b>
              <span className="block truncate text-[12px] text-muted-foreground">Give it Notion, Linear, Jira…</span>
            </span>
            <ChevronRightIcon className="size-3 text-faint" />
          </Link>
        ) : (
          grants.map((grant) => {
            const app = apps.find((candidate) => candidate.slug === grant.slug) ?? null;
            const connected = app?.state === "connected";
            return (
              <Link
                // The app's name gets the row: the account is in the editor (and the title here).
                className="grid grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-lg px-2 py-1.75 hover:bg-row-hover max-md:min-h-12"
                data-app={grant.slug}
                data-testid="apps-details-grant"
                key={grant.slug}
                params={{ slug: props.slug }}
                title={connected && app?.accounts[0] ? `${app.name} · ${app.accounts[0].label}` : undefined}
                to="/bots/$slug/apps"
              >
                <AppMark size={16} slug={grant.slug} />
                <span className="min-w-0">
                  <b className="block truncate text-[13px] font-medium text-strong">{app?.name ?? connectorApp(grant.slug).label}</b>
                  {/* In the Can access line's words for this app ("Read · Change · Post"). */}
                  <ClassChips classes={CLASS_ORDER.filter((cls) => grant.classes.includes(cls))} className="mt-0.5" kind={connectorApp(grant.slug).kind} />
                </span>
                {connected ? <span /> : <span className="text-[11.5px] text-warning-foreground">Connect</span>}
              </Link>
            );
          })
        )}
        {paused !== null && grants.length > 0 ? (
          <Link className="mx-2 mt-1 rounded-lg bg-warning-surface px-2 py-1.5 text-[12px] text-warning-foreground" data-testid="apps-details-paused" params={{ slug: props.slug }} to="/bots/$slug/apps">
            {paused === "sandbox"
              ? `Paused: its grant can act, and ${policy?.available === true && policy.required === false ? "the sandbox is not required" : "Bash runs without the sandbox"}. Nothing runs, reads included.`
              : paused === "above_ceiling"
                ? "Paused: above this Bot's allowed apps. Nothing runs, reads included."
                : paused === "app_held"
                  ? "Paused: an app in Executor took one of its apps' names. See Connect apps."
                : "Paused: its .mcp.json was edited by hand. Nothing runs, reads included; save its apps again."}
          </Link>
        ) : null}
      </div>
      {grants.length > 0 ? (
        <div>
          <div className={HEADING}>
            <h3>Recent activity</h3>
            <Link className={cn("ms-auto font-normal text-muted-foreground hover:text-foreground max-md:px-2", LINK_TAP)} data-testid="apps-activity-link" params={{ slug: props.slug }} to="/bots/$slug/apps/activity">
              Full log
            </Link>
          </div>
          {archived ? (
            // The calls here are an earlier grant's (its apps were removed, then granted again): not current (C-004).
            <p className="px-1 text-[12.5px] text-muted-foreground" data-testid="apps-activity-archived">
              No calls since its apps were granted again. Earlier ones are in the full log.
            </p>
          ) : entries.length === 0 ? (
            <p className="px-1 text-[12.5px] text-muted-foreground">No calls yet.</p>
          ) : (
            <ul className="-mx-2 grid gap-0.5" data-testid="apps-activity">
              {entries.map((entry, index) => {
                const row = auditRow(entry, index);
                return (
                  <li className="grid grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-lg px-2 py-1.5" data-outcome={row.outcome} data-testid="apps-activity-row" key={row.key}>
                    <AppMark size={16} slug={row.appSlug ?? "other"} />
                    <span className="min-w-0">
                      <b className="block truncate text-[13px] font-medium text-strong">
                        {row.action[0]?.toUpperCase()}
                        {row.action.slice(1)}
                      </b>
                      {/* One 18px line: the outcome always shows; a class chip that doesn't fit wraps out of sight. */}
                      <span className="flex h-[18px] min-w-0 flex-wrap content-start items-center gap-x-1.5 overflow-hidden">
                        <span className={cn("max-w-full truncate text-[12px] leading-[18px]", TONE[row.tone])}>{row.label}</span>
                        {row.cls === null ? null : <ClassChips classes={[row.cls]} className="leading-4" kind={row.appSlug === null ? undefined : connectorApp(row.appSlug).kind} />}
                      </span>
                    </span>
                    <time className="text-[11.5px] text-faint tabular-nums" dateTime={row.at}>
                      {formatAuditTime(row.at)}
                    </time>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
      {/* With no apps, the row above already opens the page. */}
      {grants.length > 0 ? (
        <Link className={cn("px-1 text-[12.5px] text-muted-foreground hover:text-foreground", LINK_TAP)} data-testid="apps-manage" params={{ slug: props.slug }} to="/bots/$slug/apps">
          Manage apps ›
        </Link>
      ) : null}
    </div>
  );
}
