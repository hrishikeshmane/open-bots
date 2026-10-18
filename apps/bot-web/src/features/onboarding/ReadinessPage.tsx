import { codexWarningsOf, type ReadinessCheck, type ReadinessReport, type ReadinessWarning } from "@open-bots/bot-kit/readiness";
import { Button } from "@open-bots/bot-ui/components/button";
import { Kbd } from "@open-bots/bot-ui/components/kbd";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRightIcon, RefreshCwIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { useShell } from "../../app/shell/ShellContext";
import { formatChord } from "../../app/shell/shortcuts";
import { useLauncherControl } from "../../connection/control";
import { writePrefs } from "../../lib/prefs";
import { launcherInfo, recheck, refreshLauncher, setUpBots } from "../connection/launcher";
import { CommandLine, PHONE_TAP, StatusGlyph } from "../connection/ui";
import { readinessSummary, readinessVerdict } from "./readinessText";
import { McpPanel, SandboxPanel, SettingsFilePanel, WarningList } from "./BotsRuntime";
import { recheckCodexBots, setUpCodexBots } from "../../lib/codexBots";
import { useReadiness } from "./useReadiness";

export { readinessSummary, readinessVerdict } from "./readinessText";

const GROUPS: ReadonlyArray<{ readonly id: ReadinessCheck["group"]; readonly title: string; readonly note?: string }> = [
  { id: "server", title: "Server" },
  { id: "providers", title: "Built-in providers", note: "The server's own, which Bots never use: OpenBots keeps them off. Bots use their own instance below." },
  { id: "bots", title: "Bots runtime" },
  { id: "next", title: "Next" },
];

/** Rows that open on their own: what blocks or is still to do. Warnings stay folded (their summary says enough). */
const opensItself = (item: ReadinessCheck) => item.status === "error" || item.status === "todo";

/** Re-check: T3 re-probes the bots instance (login, models) and the launcher is read again. */
function useRecheck(environmentId: EnvironmentId | null) {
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

function ActionButton(props: { readonly item: ReadinessCheck; readonly environmentId: EnvironmentId | null; readonly httpBaseUrl: string | null }) {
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
    if (result.ok) await refreshLauncher({ fresh: true });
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
          {item.status === "todo" ? "Connect" : "Pair again"}
        </Button>
      );
      break;
    case "pair-control":
      button = (
        <Button className={PHONE_TAP} render={<Link to="/connect" />} size="xs" variant="outline">
          Pair with a link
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
    case "ensure-codex-bots":
      button = (
        <Button className={PHONE_TAP} data-testid="readiness-setup-codex-bots" disabled={busy || environmentId === null} onClick={() => void setUpCodex()} size="xs">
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
        <Button className={PHONE_TAP} data-testid="readiness-recheck-login" disabled={check.busy || environmentId === null} onClick={() => void check.run()} size="xs" variant="outline">
          <RefreshCwIcon className={check.busy ? "motion-safe:animate-spin" : undefined} />
          {check.busy ? "Re-checking…" : "Re-check"}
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

function CheckRow(props: {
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
          <span className="block text-[13.5px] font-medium text-strong max-md:text-[15.5px]">{item.title}</span>
          <span className="block text-[12.5px] break-words text-muted-foreground max-md:text-[14px]">{item.summary}</span>
        </span>
        {expandable ? <ChevronRightIcon className={cn("mt-1 size-3.5 text-muted-foreground transition-transform", open && "rotate-90")} /> : <span />}
      </button>
      {expandable && open ? (
        <div className="grid gap-2.5 ps-[42px] pe-3.5 pb-3.5 max-md:ps-3.5" data-testid={`check-${item.id}-detail`}>
          {item.hint ? <p className="text-[12.5px] text-foreground max-md:text-[14px]">{item.hint}</p> : null}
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

/** The grouped checklist. */
export function ReadinessChecklist(props: { readonly report: ReadinessReport; readonly info: ReturnType<typeof launcherInfo>; readonly environmentId: EnvironmentId | null; readonly httpBaseUrl: string | null }) {
  const codexWarnings = codexWarningsOf(props.report.warnings);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5" data-testid="readiness-checklist">
      {GROUPS.map((group) => {
        const items = props.report.checks.filter((item) => item.group === group.id);
        if (items.length === 0) return null;
        return (
          <section className="grid gap-1.5" data-testid={`readiness-group-${group.id}`} key={group.id}>
            <div className="flex items-baseline gap-2 px-1">
              <h2 className="text-[11.5px] font-medium text-muted-foreground max-md:text-[13px]">{group.title}</h2>
              {group.note ? <span className="truncate text-[11.5px] text-faint max-md:hidden">{group.note}</span> : null}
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

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

/** /welcome: first-run readiness. Skippable at any time (Esc); re-open from Settings or ⌘K. */
export function ReadinessPage() {
  const navigate = useNavigate();
  const { mode } = useShell();
  const { report, probe, environment, health } = useReadiness();
  const info = launcherInfo(probe);
  const environmentId = environment?.environmentId ?? null;
  const check = useRecheck(environmentId);
  const runCheck = check.run;
  const finish = useCallback(() => {
    writePrefs({ welcome: { seenAt: new Date().toISOString() } });
    void navigate({ to: "/" });
  }, [navigate]);

  // Keyboard: ↑/↓ (or j/k) move between rows from anywhere on the page, Enter opens, R re-checks, Esc skips.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return;
      // Dialogs and popovers handle their own keys.
      if (document.querySelector("[role=dialog],[role=alertdialog]") !== null) return;
      const key = event.key;
      if (key === "Escape") {
        event.preventDefault();
        finish();
      } else if (key === "r" || key === "R") {
        event.preventDefault();
        void runCheck();
      } else if (key === "ArrowDown" || key === "ArrowUp" || key === "j" || key === "k") {
        const toggles = [...document.querySelectorAll<HTMLButtonElement>("[data-check-toggle]:not(:disabled)")];
        if (toggles.length === 0) return;
        event.preventDefault();
        const index = toggles.indexOf(document.activeElement as HTMLButtonElement);
        const down = key === "ArrowDown" || key === "j";
        const next = index === -1 ? (down ? 0 : toggles.length - 1) : Math.max(0, Math.min(toggles.length - 1, index + (down ? 1 : -1)));
        toggles[next]?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [finish, runCheck]);

  // Once everything has answered, start on the first row that blocks (the keyboard is then already there).
  const focused = useRef(false);
  const hasToken = useLauncherControl(environmentId) !== null;
  const settled =
    health.state === "connected"
      ? probe.state === "ok" || probe.state === "unreachable" || probe.state === "unauthorized" || probe.state === "error" || (probe.state === "missing" && !hasToken)
      : health.state !== "connecting" && health.state !== "syncing";
  const firstBlocking = report.checks.find((item) => opensItself(item) && item.blocking)?.id ?? report.checks.find(opensItself)?.id ?? null;
  useEffect(() => {
    if (focused.current || !settled || firstBlocking === null) return;
    focused.current = true;
    document.querySelector<HTMLButtonElement>(`[data-testid="check-${firstBlocking}"] [data-check-toggle]`)?.focus({ preventScroll: true });
  }, [firstBlocking, settled]);

  const phone = mode === "phone";
  return (
    <>
      <PageHeader
        actions={
          <>
            <Button
              className={PHONE_TAP}
              data-testid="readiness-recheck"
              disabled={check.busy}
              onClick={() => void check.run()}
              size={phone ? "sm" : "xs"}
              title="Re-check: the server probes the bots instance again (R)"
              variant="ghost"
            >
              <RefreshCwIcon className={check.busy ? "motion-safe:animate-spin" : undefined} />
              <span className="max-md:hidden">{check.busy ? "Re-checking…" : "Re-check"}</span>
            </Button>
            <Button className={PHONE_TAP} data-testid="readiness-skip" onClick={finish} size={phone ? "sm" : "xs"} variant={report.ready ? "default" : "outline"}>
              {report.ready ? "Done" : "Skip for now"}
              <Kbd className="ms-0.5 max-md:hidden">Esc</Kbd>
            </Button>
          </>
        }
        noDetailsToggle
        subtitle={phone ? (report.attention > 0 ? `${report.attention} need${report.attention === 1 ? "s" : ""} you` : "All set") : readinessSummary(report)}
        title="Get ready"
      />
      <PageBody narrow>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5" data-ready={report.ready || undefined} data-testid="readiness">
          <div className="grid gap-2 px-1">
            <p className="text-[15px] font-medium text-strong max-md:text-[17px]" data-testid="readiness-verdict">
              {readinessVerdict(report)}
            </p>
            <div aria-hidden="true" className="flex h-1 gap-0.5 overflow-hidden rounded-full">
              {report.checks
                .filter((item) => item.status !== "off")
                .map((item) => (
                  <span
                    className={cn(
                      "flex-1",
                      item.status === "ok"
                        ? "bg-success"
                        : item.status === "error"
                          ? "bg-destructive"
                          : item.status === "warning" || item.status === "unknown"
                            ? "bg-warning"
                            : "bg-control",
                    )}
                    key={item.id}
                  />
                ))}
            </div>
            {check.error ? (
              <p className="text-xs text-destructive-foreground" role="alert">
                Re-check failed: {check.error}
              </p>
            ) : null}
          </div>
          <ReadinessChecklist environmentId={environmentId} httpBaseUrl={environment?.httpBaseUrl ?? null} info={info} report={report} />
          <p className="px-1 text-xs text-muted-foreground max-md:hidden">
            <Kbd>↑</Kbd> <Kbd>↓</Kbd> move · <Kbd>Enter</Kbd> open · <Kbd>R</Kbd> re-check · <Kbd>Esc</Kbd> skip. Re-open any time from Settings or{" "}
            <Kbd>{formatChord("mod+k")}</Kbd>.
          </p>
        </div>
      </PageBody>
    </>
  );
}
