import { codexWarningsOf, isProviderCheck, type ReadinessCheck, type ReadinessReport, type ReadinessWarning } from "@open-bots/bot-kit/readiness";
import { Button } from "@open-bots/bot-ui/components/button";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon, RefreshCwIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";


import { launcherInfo, recheck, refreshLauncher, setUpBots } from "../connection/launcher";
import { CommandLine, PHONE_TAP, StatusGlyph } from "../connection/ui";
import { readinessSummary } from "./readinessText";
import { settingsLink } from "../settings/sections";
import { McpPanel, SandboxPanel, SettingsFilePanel, WarningList } from "./BotsRuntime";
import { recheckCodexBots, setUpCodexBots } from "../../lib/codexBots";
import { useReadiness } from "./useReadiness";


// The providers' checks (the Bots' Claude and Codex, the server's own) are Settings › Models and usage'.
const GROUPS: ReadonlyArray<{ readonly id: ReadinessCheck["group"]; readonly title: string; readonly note?: string }> = [
  { id: "server", title: "Server" },
  { id: "bots", title: "Bots runtime" },
  { id: "next", title: "Next" },
];

/** Rows that open on their own: what blocks or is still to do. Warnings stay folded (their summary says enough). */
const opensItself = (item: ReadinessCheck) => item.status === "error" || item.status === "todo";

/** Re-check: T3 re-probes the bots instance (login, models) and the launcher is read again. */
export function useRecheck(environmentId: EnvironmentId | null) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async () => {
    setBusy(true);
    setError(null);
    const result = await recheck(environmentId);
    setBusy(false);
    if (!result.ok) setError(result.error);
  }, [environmentId]);
  return { busy, error, run };
}

export function ActionButton(props: { readonly item: ReadinessCheck; readonly environmentId: EnvironmentId | null; readonly httpBaseUrl: string | null }) {
  const { item, environmentId } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const check = useRecheck(environmentId);
  const setUp = async () => {
    if (environmentId === null) return;
    setBusy(true);
    setError(null);
    const result = await setUpBots(environmentId);
    setBusy(false);
    if (!result.ok) setError(result.error);
  };
  const setUpCodex = async () => {
    if (environmentId === null) return;
    setBusy(true);
    setError(null);
    const result = await setUpCodexBots(environmentId);
    // As after the Claude Set up: the launcher's report (text generation, Bot folders) from now.
    if (result.ok) await refreshLauncher();
    setBusy(false);
    if (!result.ok) setError(result.error);
  };
  const recheckCodex = async () => {
    setBusy(true);
    setError(null);
    const result = await recheckCodexBots(environmentId);
    setBusy(false);
    if (!result.ok) setError(result.error);
  };
  let button: React.ReactNode = null;
  switch (item.action) {
    case "connect":
      button = (
        <Button className={PHONE_TAP} render={<Link to="/connect" />} size="xs">
          {item.status === "todo" ? "Connect" : "Connect again"}
        </Button>
      );
      break;
    case "pair-control":
      button = (
        <Button className={PHONE_TAP} render={<Link to="/connect" />} size="xs" variant="outline">
          Connect with a link
        </Button>
      );
      break;
    case "ensure-bots":
      button = (
        <Button className={PHONE_TAP} data-testid="readiness-setup-bots" disabled={busy || environmentId === null} onClick={() => void setUp()} size="xs">
          {busy ? "Setting up…" : "Set up"}
        </Button>
      );
      break;
    // Codex is the second provider: its Set up is outlined, so with neither set up Claude's Connect
    // stays the one filled button in view (calm-shots "one primary").
    case "ensure-codex-bots":
      button = (
        <Button className={PHONE_TAP} data-testid="readiness-setup-codex-bots" disabled={busy || environmentId === null} onClick={() => void setUpCodex()} size="xs" variant="outline">
          {busy ? "Setting up…" : "Set up"}
        </Button>
      );
      break;
    case "refresh-codex-bots":
      button = (
        <Button className={PHONE_TAP} data-testid="readiness-recheck-codex" disabled={busy || environmentId === null} onClick={() => void recheckCodex()} size="xs" variant="outline">
          <RefreshCwIcon className={busy ? "motion-safe:animate-spin" : undefined} />
          {busy ? "Re-checking…" : "Re-check"}
        </Button>
      );
      break;
    case "refresh-bots":
      button = (
        <Button className={PHONE_TAP} busy={check.busy} data-testid="readiness-recheck-login" disabled={environmentId === null} onClick={() => void check.run()} size="xs" variant="outline">
          <RefreshCwIcon className={check.busy ? "motion-safe:animate-spin" : undefined} />
          {check.busy ? "Re-checking…" : "Re-check"}
        </Button>
      );
      break;
    // Claude refused the sign-in T3 still reads as there: Settings' Claude row, its Sign in again focused.
    case "sign-in-again":
      button = (
        <Button className={PHONE_TAP} data-testid="readiness-sign-in-again" render={<Link {...settingsLink("claude")} />} size="xs">
          Sign in again
        </Button>
      );
      break;
    case "create-bot":
      button = (
        <Button className={PHONE_TAP} data-testid="readiness-create-bot" render={<Link to="/bots/new" />} size="xs">
          Create a Bot
        </Button>
      );
      break;
    case "connect-apps":
      button = (
        <Button className={PHONE_TAP} data-testid="readiness-connect-apps" render={<Link to="/apps" />} size="xs" variant="outline">
          Connect apps
        </Button>
      );
      break;
    case "notifications":
      button = (
        <Button className={PHONE_TAP} data-testid="readiness-push" render={<Link hash="notifications" to="/settings" />} size="xs" variant="outline">
          {item.status === "off" ? "Set up push" : "Push settings"}
        </Button>
      );
      break;
    default:
      button = null;
  }
  const shown = error ?? check.error;
  if (button === null && shown === null) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {button}
      {shown ? (
        <span className="text-xs text-destructive-foreground" role="alert">
          {shown}
        </span>
      ) : null}
    </div>
  );
}

export function CheckRow(props: {
  readonly item: ReadinessCheck;
  readonly info: ReturnType<typeof launcherInfo>;
  readonly environmentId: EnvironmentId | null;
  readonly httpBaseUrl: string | null;
  /** The Codex warnings (readiness codexWarningsOf), shown under the Codex approvals row. */
  readonly codexWarnings: ReadonlyArray<ReadinessWarning>;
}) {
  const { item, info } = props;
  const opens = opensItself(item);
  const [open, setOpen] = useState(opens);
  const wasOpening = useRef(opens);
  useEffect(() => {
    // Open a row when it starts blocking; leave the user's own toggling alone otherwise.
    if (opens && !wasOpening.current) setOpen(true);
    wasOpening.current = opens;
  }, [opens]);
  const settingsIssues = item.id === "bots-instance" && info !== null;
  const codexWarnings = item.id === "codex-approvals" ? props.codexWarnings : [];
  const expandable = item.hint !== null || item.commands.length > 0 || item.action !== null || item.id === "sandbox" || item.id === "mcp" || settingsIssues || codexWarnings.length > 0;
  return (
    <li className="border-b border-border-soft last:border-b-0" data-status={item.status} data-testid={`check-${item.id}`}>
      <button
        aria-expanded={expandable ? open : undefined}
        className={cn(
          "grid w-full grid-cols-[16px_minmax(0,1fr)_auto] items-start gap-x-3 px-3.5 py-2.5 text-start outline-none focus-visible:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset max-md:min-h-14 max-md:py-3",
          expandable && "hover:bg-row-hover",
        )}
        data-check-toggle=""
        data-opens={opens || undefined}
        disabled={!expandable}
        onClick={() => setOpen((value) => !value)}
        type="button"
      >
        <StatusGlyph className="mt-0.5" status={item.status} />
        <span className="min-w-0">
          <span className="block text-13.5 font-medium text-strong max-md:text-15.5">{item.title}</span>
          <span className="block text-12.5 break-words text-muted-foreground max-md:text-14">{item.summary}</span>
        </span>
        {expandable ? <ChevronRightIcon className={cn("mt-1 size-3.5 text-muted-foreground transition-transform motion-reduce:transition-none", open && "rotate-90")} /> : <span />}
      </button>
      {expandable && open ? (
        <div className="grid gap-2.5 ps-[42px] pe-3.5 pb-3.5 max-md:ps-3.5" data-testid={`check-${item.id}-detail`}>
          {item.hint ? <p className="text-12.5 text-foreground max-md:text-14">{item.hint}</p> : null}
          {item.guide ? (
            <a className="flex w-fit items-center rounded-md text-12.5 text-muted-foreground underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:text-14 touch:min-h-11" data-testid={`check-${item.id}-guide`} href={item.guide} rel="noreferrer" target="_blank">
              See the steps in the guide
            </a>
          ) : null}
          {item.commands.length > 0 ? (
            <div className="grid max-w-lg gap-1.5">
              {item.commands.map((command) => (
                <CommandLine command={command} key={command} />
              ))}
            </div>
          ) : null}
          <ActionButton environmentId={props.environmentId} httpBaseUrl={props.httpBaseUrl} item={item} />
          {item.id === "sandbox" && info !== null ? <SandboxPanel info={info} /> : null}
          {item.id === "mcp" && info !== null ? <McpPanel info={info} /> : null}
          {settingsIssues ? <SettingsFilePanel info={info} /> : null}
          {codexWarnings.length > 0 ? <WarningList testId="codex-warnings" warnings={codexWarnings} /> : null}
        </div>
      ) : null}
    </li>
  );
}

/** The grouped checklist: every check but the providers' (Settings › Models and usage). Settings › Advanced › Diagnostics. */
export function ReadinessChecklist(props: { readonly report: ReadinessReport; readonly info: ReturnType<typeof launcherInfo>; readonly environmentId: EnvironmentId | null; readonly httpBaseUrl: string | null }) {
  const codexWarnings = codexWarningsOf(props.report.warnings);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5" data-testid="readiness-checklist">
      {GROUPS.map((group) => {
        const items = props.report.checks.filter((item) => item.group === group.id && !isProviderCheck(item));
        if (items.length === 0) return null;
        return (
          <section className="grid gap-1.5" data-testid={`readiness-group-${group.id}`} key={group.id}>
            <div className="flex items-baseline gap-2 px-1">
              <h2 className="text-11.5 font-medium text-muted-foreground max-md:text-13">{group.title}</h2>
              {group.note ? <span className="truncate text-11.5 text-faint max-md:hidden">{group.note}</span> : null}
            </div>
            <ul className="overflow-hidden rounded-xl border border-border-soft bg-surface shadow-card">
              {items.map((item) => (
                <CheckRow codexWarnings={codexWarnings} environmentId={props.environmentId} httpBaseUrl={props.httpBaseUrl} info={props.info} item={item} key={item.id} />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/**
 * Settings › Advanced › Diagnostics: the checklist (the providers' checks are Settings › Models and usage),
 * with its Re-check (the setup wizard polls instead).
 */
export function Diagnostics() {
  const { report, probe, environment } = useReadiness();
  const environmentId = environment?.environmentId ?? null;
  const check = useRecheck(environmentId);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4" data-ready={report.ready || undefined} data-testid="readiness">
      <div className="flex items-center gap-3 px-1">
        <p className="min-w-0 flex-1 text-13 text-muted-foreground max-md:text-14" data-testid="readiness-summary">
          {readinessSummary(report)}
        </p>
        <Button className={PHONE_TAP} busy={check.busy} data-testid="readiness-recheck" onClick={() => void check.run()} size="xs" variant="outline">
          <RefreshCwIcon className={check.busy ? "motion-safe:animate-spin" : undefined} />
          {check.busy ? "Re-checking…" : "Re-check"}
        </Button>
      </div>
      {check.error ? (
        <p className="px-1 text-xs text-destructive-foreground" role="alert">
          Re-check failed: {check.error}
        </p>
      ) : null}
      <ReadinessChecklist environmentId={environmentId} httpBaseUrl={environment?.httpBaseUrl ?? null} info={launcherInfo(probe)} report={report} />
    </div>
  );
}
