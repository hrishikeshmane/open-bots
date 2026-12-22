/**
 * The Bot panel's "Apps" section (under More, on T3's settings markup): what it may do in which
 * app (from the launcher's allowlist), and its latest connector calls from the connectors-mcp
 * audit (time, action, class, how it went), with links to manage the apps and to the full log.
 * Paused apps, or a granted app that isn't connected, open the fold and name it.
 */
import { auditRow, CLASS_ORDER, connectAppsRowLine, connectorApp, connectorSupport, draftFromAllowlist, noAppsYetLine, suggestedApps } from "@open-bots/bot-kit/connectors";
import { appName } from "@open-bots/bot-kit/bots";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { BlocksIcon, ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";

import type { DetailsSectionProps } from "../../app/registry/types";
import { useServerInfo } from "../../connection/hooks";
import { runtimeConfig } from "../../connection/runtimeConfig";
import { useBotRecord } from "../../lib/bots";
import { useBotAudit, useBotConnectors, useConnectorCatalog, useConnectorsOverview, useExecutor } from "../../lib/connectors";
import { useDetailsAttention } from "../details/fold";
import { PaneNote, PaneSection } from "../details/ui";
import { AppMark, ClassChips, LINK_TAP } from "./parts";

import { appLocale } from "@open-bots/bot-kit/locale";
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
  return sameDay ? date.toLocaleTimeString(appLocale(), { hour: "numeric", minute: "2-digit" }) : date.toLocaleDateString(appLocale(), { month: "short", day: "numeric" });
}

/** A row of the Apps card (ui.tsx's divided row: icon · title over a muted line · end). */
const ROW = "grid grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-3 px-3 py-3 hover:bg-row-hover sm:px-4 max-md:min-h-12";
/** Apps in general (Connect apps, no app yet): the section's own icon, never an app's letter tile. */
const AppsIcon = () => <BlocksIcon aria-hidden="true" className="size-4 text-muted-foreground" />;

/**
 * What about a Bot's apps needs you, in words for the panel's Needs you row ("Gmail isn't
 * connected", "Apps are paused"), else null: paused apps, or a granted app that isn't connected.
 */
export function useAppsAttention(slug: string): string | null {
  const { directory, record } = useBotRecord(slug);
  const info = useServerInfo(directory.environmentId);
  const executor = useExecutor();
  const connectors = useBotConnectors(slug);
  const catalog = useConnectorCatalog();
  const overview = useConnectorsOverview();
  const instanceId = record?.state?.providerInstanceId ?? null;
  const driver = info?.providers.find((provider) => provider.instanceId === instanceId)?.driver ?? null;
  const support = connectorSupport({ driver, instanceId, dev: devBuild() });
  const status = "value" in executor ? executor.value : null;
  const grants = draftFromAllowlist("value" in connectors ? (connectors.value?.allowlist ?? null) : null);
  const apps = "value" in catalog ? (catalog.value?.apps ?? []) : [];
  const paused = "value" in overview ? (overview.value?.bots.find((bot) => bot.botId === slug)?.paused ?? null) : null;
  const shown = directory.status !== "no-control" && record !== null && info !== null && support.ok && !(status !== null && !status.configured);
  if (!shown || grants.length === 0) return null;
  if (paused !== null) return "Apps are paused";
  if (!("value" in catalog) || catalog.value === null) return null;
  const off = grants.find((grant) => apps.find((app) => app.slug === grant.slug)?.state !== "connected");
  return off === undefined ? null : `${apps.find((app) => app.slug === off.slug)?.name ?? off.slug} isn't connected`;
}

/** The panel's report of the apps (DetailsAttentionContext), for its Needs you row. */
export function AppsAttention(props: { readonly slug: string }) {
  useDetailsAttention("connectors.apps", useAppsAttention(props.slug));
  return null;
}

export function AppsDetails(props: DetailsSectionProps) {
  const slug = props.selection.kind === "bot" ? props.selection.slug : null;
  return slug === null ? null : <BotApps slug={slug} />;
}

function BotApps(props: { readonly slug: string }) {
  const { directory, record } = useBotRecord(props.slug);
  const info = useServerInfo(directory.environmentId);
  const executor = useExecutor();
  const connectors = useBotConnectors(props.slug);
  const catalog = useConnectorCatalog();
  const audit = useBotAudit(props.slug, 5, 15_000);
  const overview = useConnectorsOverview();
  const instanceId = record?.state?.providerInstanceId ?? null;
  const driver = info?.providers.find((provider) => provider.instanceId === instanceId)?.driver ?? null;
  const support = connectorSupport({ driver, instanceId, dev: devBuild() });
  const status = "value" in executor ? executor.value : null;
  const grants = draftFromAllowlist("value" in connectors ? (connectors.value?.allowlist ?? null) : null);
  const apps = "value" in catalog ? (catalog.value?.apps ?? []) : [];
  const entries = "value" in audit ? (audit.value?.entries ?? []) : [];
  const archived = "value" in audit && audit.value?.archived === true;
  const paused = "value" in overview ? (overview.value?.bots.find((bot) => bot.botId === props.slug)?.paused ?? null) : null;
  const policy = "value" in overview ? (overview.value?.policy ?? null) : null;
  const connectLine = connectAppsRowLine(status);
  // Under More (the Bot panel's fold): paused apps, or a granted app that isn't connected, need you.
  const section = (children: ReactNode, action?: ReactNode) => (
    <PaneSection headerAction={action} title="Apps">
      {children}
    </PaneSection>
  );
  if (directory.status === "no-control") return section(<PaneNote>Connect this browser again to see this Bot's apps.</PaneNote>);
  // Its record or the server's providers aren't read yet (an offline load, the computer asleep):
  // nothing is known about its provider, so no "Pick a provider…" (QA pass 2, shot 85).
  if (record === null || info === null) {
    return section(<PaneNote data-testid="apps-details-pending">{directory.status === "error" ? "Shown once your computer answers." : "Checking…"}</PaneNote>);
  }
  if (!support.ok) return section(<PaneNote data-testid="apps-details-claude-only">{support.reason}</PaneNote>);
  return (
    <div className="flex flex-col gap-6">
      {section(
        <div className="grid [&>*+*]:border-t [&>*+*]:border-border/50" data-testid="apps-details">
          {connectLine !== null ? (
            <Link className={ROW} data-testid="apps-details-connect" to="/apps">
              <AppsIcon />
              <span className="min-w-0 space-y-0.5">
                <b className="block truncate text-sm font-medium text-foreground">Connect apps</b>
                <span className="block text-xs text-muted-foreground">{connectLine}</span>
              </span>
              <ChevronRightIcon className="size-4 text-muted-foreground" />
            </Link>
          ) : grants.length === 0 ? (
            <Link className={ROW} data-testid="apps-details-empty" params={{ slug: props.slug }} to="/bots/$slug/apps">
              <AppsIcon />
              <span className="min-w-0 space-y-0.5">
                <b className="block truncate text-sm font-medium text-foreground">No apps yet</b>
                {/* Its own suggested apps (its template's), named as its template names them; not anyone's. */}
                <span className="block truncate text-xs text-muted-foreground">{noAppsYetLine(suggestedApps(record.spec, apps, []).map((app) => app.app?.name ?? appName(app.slug)))}</span>
              </span>
              <ChevronRightIcon className="size-4 text-muted-foreground" />
            </Link>
          ) : (
            grants.map((grant) => {
              const app = apps.find((candidate) => candidate.slug === grant.slug) ?? null;
              const connected = app?.state === "connected";
              return (
                <Link
                  // The app's name gets the row: the account is in the editor (and the title here).
                  className={ROW}
                  data-app={grant.slug}
                  data-testid="apps-details-grant"
                  key={grant.slug}
                  params={{ slug: props.slug }}
                  title={connected && app?.accounts[0] ? `${app.name} · ${app.accounts[0].label}` : undefined}
                  to="/bots/$slug/apps"
                >
                  <AppMark icons={app?.icons} size={16} slug={grant.slug} />
                  <span className="min-w-0 space-y-0.5">
                    <b className="block truncate text-sm font-medium text-foreground">{app?.name ?? connectorApp(grant.slug).label}</b>
                    {/* In the Can access line's words for this app ("Read · Change · Post"). */}
                    <ClassChips classes={CLASS_ORDER.filter((cls) => grant.classes.includes(cls))} kind={connectorApp(grant.slug).kind} />
                  </span>
                  {connected ? <span /> : <span className="text-xs text-warning-foreground">Connect</span>}
                </Link>
              );
            })
          )}
          {paused !== null && grants.length > 0 ? (
            <Link className="bg-warning-surface px-3 py-3 text-xs text-warning-foreground sm:px-4" data-testid="apps-details-paused" params={{ slug: props.slug }} to="/bots/$slug/apps">
              {paused === "sandbox"
                ? `Paused: its grant can act, and ${policy?.available === true && policy.required === false ? "the sandbox is not required" : policy?.required === true ? "the sandbox isn't ready" : "Bash runs without the sandbox"}. Nothing runs, reads included.`
                : paused === "above_ceiling"
                  ? "Paused: above this Bot's allowed apps. Nothing runs, reads included."
                  : paused === "app_held"
                    ? "Paused: another app took one of its apps' names. See Connect apps."
                  : "Paused: its .mcp.json was edited by hand. Nothing runs, reads included; save its apps again."}
            </Link>
          ) : null}
        </div>,
        // With no apps, the row above already opens the page.
        grants.length > 0 ? (
          <Link className={cn("text-xs text-muted-foreground hover:text-foreground", LINK_TAP, "max-md:-my-2")} data-testid="apps-manage" params={{ slug: props.slug }} to="/bots/$slug/apps">
            Manage
          </Link>
        ) : undefined,
      )}
      {grants.length > 0 ? (
        <PaneSection
          headerAction={
            <Link className={cn("text-xs text-muted-foreground hover:text-foreground", LINK_TAP, "max-md:-my-2")} data-testid="apps-activity-link" params={{ slug: props.slug }} to="/bots/$slug/apps/activity">
              Full log
            </Link>
          }
          title="Recent activity"
        >
          {archived ? (
            // The calls here are an earlier grant's (its apps were removed, then granted again): not current (C-004).
            <PaneNote data-testid="apps-activity-archived">No calls since its apps were granted again. Earlier ones are in the full log.</PaneNote>
          ) : entries.length === 0 ? (
            <PaneNote>No calls yet.</PaneNote>
          ) : (
            <ul className="grid [&>*+*]:border-t [&>*+*]:border-border/50" data-testid="apps-activity">
              {entries.map((entry, index) => {
                const row = auditRow(entry, index);
                return (
                  <li className="grid grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2.5 sm:px-4" data-outcome={row.outcome} data-testid="apps-activity-row" key={row.key}>
                    <AppMark icons={apps.find((app) => app.slug === row.appSlug)?.icons} size={16} slug={row.appSlug ?? "other"} />
                    <span className="min-w-0 space-y-0.5">
                      <b className="block truncate text-sm font-medium text-foreground">
                        {row.action[0]?.toUpperCase()}
                        {row.action.slice(1)}
                      </b>
                      {/* One line: the outcome always shows; a class chip that doesn't fit wraps out of sight. */}
                      <span className="flex h-4.5 min-w-0 flex-wrap content-start items-center gap-x-1.5 overflow-hidden">
                        <span className={cn("max-w-full truncate text-xs leading-4.5", TONE[row.tone])}>{row.label}</span>
                        {row.cls === null ? null : <ClassChips classes={[row.cls]} className="leading-4" kind={row.appSlug === null ? undefined : connectorApp(row.appSlug).kind} />}
                      </span>
                    </span>
                    <time className="text-xs text-muted-foreground tabular-nums" dateTime={row.at}>
                      {formatAuditTime(row.at)}
                    </time>
                  </li>
                );
              })}
            </ul>
          )}
        </PaneSection>
      ) : null}
    </div>
  );
}
