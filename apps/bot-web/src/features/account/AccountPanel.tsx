import { appsNeedingAttention } from "@open-bots/bot-kit/connectors";
import { providerRows, providersLine, safetyCheckNeedingLook } from "@open-bots/bot-kit/readiness";
import { useTheme, type ThemePreference } from "@open-bots/bot-ui/hooks/useTheme";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { useAtomValue } from "@effect/atom-react";
import { BotIcon, ChevronRightIcon, ClipboardCheckIcon, MonitorIcon, MoonIcon, PlugIcon, Settings2Icon, SunIcon } from "lucide-react";
import type { ReactNode } from "react";

import { ConnectionNotice } from "../connection/ConnectionNotice";
import { hostInitials, hostOf, shortHostLabel, useActiveServer } from "../connection/health";
import { HealthDot } from "../connection/ui";
import { useReadiness } from "../onboarding/useReadiness";
import { t3 } from "../../connection/client";
import { useConnectorCatalog, useConnectorsOverview, useExecutor } from "../../lib/connectors";
import { useIsPhoneCredential } from "../../connection/control";
import type { CatalogApp } from "@open-bots/bot-kit/control";
import { AppMark } from "../connectors/parts";

/**
 * The mockup's `.me` circle: the server's initials, with the connection as a status dot.
 * `dot: "problems"` (the desktop account row, simplify-v04 change 4): the dot only while the
 * connection isn't healthy, so a green dot doesn't sit there saying nothing.
 */
export function HostAvatar(props: { readonly size: "row" | "bar" | "lg"; readonly dot?: "always" | "problems"; readonly className?: string }) {
  const { environment, health } = useActiveServer();
  const dot = props.dot !== "problems" || health.state !== "connected";
  return (
    <span
      className={cn(
        "relative grid shrink-0 place-items-center rounded-full font-semibold text-muted-foreground",
        props.size === "row" && "size-6.5 border border-border bg-control text-[10.5px]",
        props.size === "bar" && "size-11 bg-surface text-[13px] shadow-float",
        props.size === "lg" && "size-10 border border-border bg-control text-[13px] max-md:size-13 max-md:text-[16px]",
        props.className,
      )}
    >
      {hostInitials(environment?.label)}
      {dot ? (
        <span className="contents" data-testid="health-dot">
          <HealthDot className={cn("absolute end-[-1px] bottom-[-1px] ring-2 ring-canvas", props.size === "row" ? "size-2" : "size-2.5")} state={health.state} />
        </span>
      ) : null}
    </span>
  );
}

/** Light / dark / system, persisted (bot-ui's `openbots:theme`). */
export function AppearanceControl(props: { readonly className?: string }) {
  const theme = useTheme();
  const options: ReadonlyArray<[ThemePreference, string, ReactNode]> = [
    ["light", "Light", <SunIcon key="light" />],
    ["dark", "Dark", <MoonIcon key="dark" />],
    ["system", "System", <MonitorIcon key="system" />],
  ];
  return (
    <div aria-label="Appearance" className={cn("inline-flex shrink-0 rounded-lg bg-control p-0.5", props.className)} data-testid="appearance-control" role="group">
      {options.map(([value, label, icon]) => (
        <button
          aria-label={label}
          aria-pressed={theme.preference === value}
          className={cn(
            "grid h-6 w-7 place-items-center rounded-md text-muted-foreground transition-colors max-md:size-11 [&_svg]:size-3.5 max-md:[&_svg]:size-4",
            theme.preference === value ? "bg-surface text-strong shadow-row" : "hover:text-foreground",
          )}
          key={value}
          onClick={() => theme.setPreference(value)}
          title={label}
          type="button"
        >
          {icon}
        </button>
      ))}
    </div>
  );
}

const ROW =
  "grid w-full grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-lg px-2 py-1.75 text-start max-md:min-h-14 max-md:py-2.5 [&_.ico]:grid [&_.ico]:place-items-center [&_.ico]:text-muted-foreground";

function RowText(props: { readonly title: ReactNode; readonly detail: ReactNode }) {
  return (
    <span className="min-w-0">
      <b className="block truncate text-[13px] font-medium text-strong max-md:text-[15.5px]">{props.title}</b>
      <span className="block truncate text-[12px] text-muted-foreground max-md:text-[13.5px]">{props.detail}</span>
    </span>
  );
}

/**
 * Readiness, only while it has something to say (simplify-v04 change 2): something keeps Bots from
 * running, or a safety check warns although they can (Bash unsandboxed, apps unconfined: design
 * review of M1). While Bots can't run it opens the setup wizard; a safety warning opens Settings › Safety.
 */
function ReadinessRow(props: { readonly onNavigate?: (() => void) | undefined }) {
  const { report } = useReadiness();
  const safety = safetyCheckNeedingLook(report);
  // Set up is the computer's (a phone's token can't change the runtime).
  if (useIsPhoneCredential() || (report.ready && safety === null)) return null;
  const detail = report.ready && safety !== null ? `Bots can run · ${safety.title}: ${safety.summary}` : `${report.attention} need${report.attention === 1 ? "s" : ""} you`;
  return (
    <Link className={cn(ROW, "hover:bg-row-hover")} data-testid="account-readiness" onClick={props.onNavigate} {...(report.ready ? { hash: "safety", to: "/settings" } : { to: "/welcome" })}>
      <span className="ico">
        <ClipboardCheckIcon className="size-3.5 text-warning max-md:size-4" />
      </span>
      <RowText detail={detail} title="Readiness" />
      <ChevronRightIcon className="size-3 text-faint" />
    </Link>
  );
}

/** One line for the providers ("Claude signed in", "Sign in to Claude"): opens Settings › Providers. */
function ProvidersRow(props: { readonly onNavigate?: (() => void) | undefined }) {
  const { report, environment } = useReadiness();
  const environmentId = environment?.environmentId ?? null;
  const claude = useAtomValue(t3.bots.providerStatusAtom(environmentId));
  const codex = useAtomValue(t3.bots.codexProviderStatusAtom(environmentId));
  // The providers are the computer's (a phone's token can't set them up).
  if (useIsPhoneCredential() || environment === null) return null;
  const rows = providerRows(report, { claude, codex });
  const needsYou = rows.some((row) => row.needsYou);
  return (
    <Link className={cn(ROW, "hover:bg-row-hover")} data-testid="account-providers" hash="providers" onClick={props.onNavigate} to="/settings">
      <span className="ico">
        <BotIcon className={cn("size-3.5 max-md:size-4", needsYou && "text-warning")} />
      </span>
      <RowText detail={providersLine(rows)} title="Providers" />
      <ChevronRightIcon className="size-3 text-faint" />
    </Link>
  );
}

/** "Gmail, Calendar · 2 connected", … for the Connect apps row (`~/lib/connectors`). */
function useConnectAppsDetail(): { readonly detail: string; readonly attention: ReadonlyArray<string>; readonly connected: ReadonlyArray<CatalogApp>; readonly signedOut: ReadonlyArray<string> } {
  const executor = useExecutor();
  const catalog = useConnectorCatalog();
  const overview = useConnectorsOverview();
  const status = "value" in executor ? executor.value : null;
  if (executor.status === "no-control") return { detail: "Gmail, Calendar, Notion and more", attention: [], connected: [], signedOut: [] };
  if (status !== null && !status.configured) return { detail: "Connect apps", attention: [], connected: [], signedOut: [] };
  if (status !== null && !status.reachable) return { detail: "Apps aren't running", attention: [], connected: [], signedOut: [] };
  const apps = "value" in catalog ? (catalog.value?.apps ?? []) : [];
  // Apps a Bot is granted that don't work now: flagged like the roster flags Bots that need you (C-007).
  const attention = appsNeedingAttention(apps, "value" in overview ? (overview.value ?? null) : null);
  const connected = apps.filter((app) => app.state === "connected" || app.status === "signed_out");
  // Signed out (apps-v2 §2.3): the amber dot too, and the pill's accessible name says it.
  const signedOut = apps.filter((app) => app.status === "signed_out").map((app) => app.name);
  if (attention.length > 0) return { detail: `${attention.join(", ")} ${attention.length === 1 ? "needs" : "need"} attention`, attention, connected, signedOut };
  if (connected.length === 0) return { detail: apps.length > 0 ? `${apps.length} to connect` : "Gmail, Calendar, Notion and more", attention, connected, signedOut };
  const names = connected.slice(0, 2).map((app) => app.name).join(", ");
  return { detail: `${names}${connected.length > 2 ? ` +${connected.length - 2}` : ""} · ${connected.length} connected`, attention, connected, signedOut };
}

/**
 * The sidebar footer's "Connect apps" pill (Grok, calm-ui §1.1): always there on the computer, with
 * the connected apps' icons at its end, and an amber count while an app a Bot uses needs attention.
 */
export function ConnectAppsPill(props: { readonly onOpen: () => void }) {
  const { detail, attention, connected, signedOut } = useConnectAppsDetail();
  if (useIsPhoneCredential()) return null;
  const flagged = new Set([...attention, ...signedOut]);
  const label = ["Connect apps", connected.length > 0 ? `${connected.length} connected` : null, ...signedOut.map((name) => `${name} is signed out`)].filter(Boolean).join(", ");
  return (
    <button
      aria-label={label}
      className="press flex h-9 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-control px-3.5 text-[13px] font-medium text-strong hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      data-attention={flagged.size > 0 || undefined}
      data-testid="connect-apps"
      onClick={props.onOpen}
      title={detail}
      type="button"
    >
      <span className="truncate">Connect apps</span>
      {connected.length > 0 ? (
        <span aria-hidden="true" className="flex shrink-0 -space-x-1">
          {connected.slice(0, 3).map((app) => (
            <AppMark className="rounded-[5px] ring-2 ring-control" icons={app.icons} key={app.id} size={16} slug={app.slug} />
          ))}
        </span>
      ) : null}
      {flagged.size > 0 ? (
        <span className="inline-flex shrink-0 items-center gap-1 text-[11.5px] font-medium text-warning-foreground" data-testid="connect-apps-attention">
          <span aria-hidden="true" className="size-1.5 rounded-full bg-warning" />
          {flagged.size}
        </span>
      ) : null}
    </button>
  );
}

/** The account sheet's "Connect apps" row: opens /apps. */
export function ConnectAppsRow(props: { readonly onNavigate?: (() => void) | undefined }) {
  const { detail, attention } = useConnectAppsDetail();
  // Apps are connected on the computer (a phone's token can't).
  if (useIsPhoneCredential()) return null;
  const flag =
    attention.length > 0 ? (
      <span className="inline-flex shrink-0 items-center gap-1 text-[11.5px] font-medium text-warning-foreground" data-testid="connect-apps-attention">
        <span aria-hidden="true" className="size-1.5 rounded-full bg-warning" />
        {attention.length}
        <span className="sr-only"> {attention.length === 1 ? "app needs" : "apps need"} attention</span>
      </span>
    ) : null;
  return (
    <Link className={cn(ROW, "hover:bg-row-hover")} data-testid="connect-apps" onClick={props.onNavigate} to="/apps">
      <span className="ico">
        <PlugIcon className="size-3.5 max-md:size-4" />
      </span>
      <RowText detail={detail} title="Connect apps" />
      {flag}
      <ChevronRightIcon className="size-3 text-faint" />
    </Link>
  );
}

/**
 * The account sheet's content (mockup `.acct-inner`): who and where, then Connect apps, Providers
 * (one line; the plan card is Settings › Providers'), `extraRows` (other features' footer rows on
 * phones, e.g. Hidden Bots), Appearance, Readiness and Settings.
 */
export function AccountPanel(props: {
  readonly onNavigate?: (() => void) | undefined;
  readonly extraRows?: ReactNode;
  readonly className?: string | undefined;
}) {
  const { environment, health } = useActiveServer();
  const host = hostOf(environment?.httpBaseUrl);
  return (
    <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-4 max-md:gap-5.5", props.className)} data-testid="account-panel">
      <div className="flex min-w-0 items-center gap-3" data-slot="account-identity">
        <HostAvatar size="lg" />
        <div className="min-w-0">
          <b className="block truncate text-[15px] font-semibold text-strong max-md:text-[18px]" data-testid="account-host" title={environment?.label}>
            {environment ? shortHostLabel(environment.label) : "No server"}
          </b>
          <span className="block truncate text-[12.5px] text-muted-foreground max-md:text-[14px]">
            {/* No server version here: plumbing (Settings › About has it; simplify-v04 change 2). */}
            {environment ? `${host ?? ""}${health.state === "connected" ? "" : ` · ${health.label}`}` : "Pair this browser with a server"}
          </span>
        </div>
      </div>
      <ConnectionNotice showNone />
      <div className="-mx-2 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-0.5">
        <ConnectAppsRow onNavigate={props.onNavigate} />
        <ProvidersRow onNavigate={props.onNavigate} />
        {props.extraRows}
        <div className={ROW}>
          <span className="ico">
            <SunIcon className="size-3.5 max-md:size-4" />
          </span>
          <RowText detail="Light, dark or follow the system" title="Appearance" />
          <AppearanceControl />
        </div>
        <ReadinessRow onNavigate={props.onNavigate} />
        <Link className={cn(ROW, "hover:bg-row-hover")} data-testid="account-settings" onClick={props.onNavigate} to="/settings">
          <span className="ico">
            <Settings2Icon className="size-3.5 max-md:size-4" />
          </span>
          <RowText detail="Default model, notifications, sandbox, servers" title="Settings" />
          <ChevronRightIcon className="size-3 text-faint" />
        </Link>
      </div>
    </div>
  );
}
