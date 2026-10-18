/**
 * `/apps` (Connect apps): from nothing to a Bot that reads your mail, in the web app (v0.4 M10).
 * Before Executor runs: what apps are, the three steps and Turn on apps (AppsStart). Then the apps
 * in Executor, the account each is signed in with, which Bots use it, connect / disconnect, and
 * Add an app (Executor's own catalog, or a custom MCP server). Connecting opens Executor's own
 * page (its one-use connect link); OpenBots never sees a password or token. Granting an app to a
 * Bot is the Bot's Apps page (or a chat's card); adding one grants nothing.
 */
import { appAttention, appsSetupSteps, botsUsingApp, CODEX_NO_APPS } from "@open-bots/bot-kit/connectors";
import type { CatalogApp, ConnectorsOverview, ExecutorStatus } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { CircleCheckIcon, ExternalLinkIcon, PlusIcon, RefreshCwIcon } from "lucide-react";
import { AddApps, AppsStart, AppsSteps, HeldApps, TurnOnApps } from "./AppsStart";
import { useState } from "react";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { useBotDirectory } from "../../lib/bots";
import { disconnectAccount, executorDashboardLink, refreshConnectors, useConnectorCatalog, useConnectorsOverview, useExecutor } from "../../lib/connectors";
import { AppMark, ExecutorGate, ExecutorProblems, executorLine, LINK_TAP, PHONE_TAP, Section, SmallButton } from "./parts";
import { resetConnectFlow, useConnectFlow } from "./useConnectFlow";

export function ConnectAppsPage() {
  const executor = useExecutor();
  const status = "value" in executor ? executor.value : null;
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    await refreshConnectors();
    setRefreshing(false);
  };
  return (
    <>
      <PageHeader
        actions={
          status?.configured ? (
            <>
              <Button aria-label="Refresh" className={PHONE_TAP} disabled={refreshing} onClick={() => void refresh()} size="icon-sm" variant="ghost">
                <RefreshCwIcon className={refreshing ? "motion-safe:animate-spin" : undefined} />
              </Button>
            </>
          ) : null
        }
        noDetailsToggle
        subtitle={status?.configured ? executorLine(status) : "Any app with an MCP server"}
        title="Connect apps"
      />
      <PageBody className="max-w-3xl">
        <ExecutorGate executor={executor} notConfigured={(off) => <ConnectAppsStart status={off} />}>
          {(ready) => <ConnectAppsBody status={ready} />}
        </ExecutorGate>
      </PageBody>
    </>
  );
}

/** Apps aren't on yet: the empty state with its three steps and Turn on apps. */
function ConnectAppsStart(props: { readonly status: ExecutorStatus }) {
  const overview = useConnectorsOverview();
  const { steps, current } = appsSetupSteps({ status: props.status, apps: null, overview: "value" in overview ? (overview.value ?? null) : null });
  return <AppsStart current={current} status={props.status} steps={steps} />;
}

/** Opens Executor's dashboard at its catalog (a one-use pairing link) to add apps there. */
function AddInExecutor(props: { readonly label?: string; readonly path?: "/apps/add" | "/apps" } = {}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = async () => {
    const tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    setBusy(true);
    const link = await executorDashboardLink(props.path ?? "/apps/add");
    setBusy(false);
    if (!link.ok) {
      tab?.close();
      setError(link.error);
      return;
    }
    if (tab) tab.location.href = link.value.url;
  };
  return (
    <>
      <Button className={PHONE_TAP} data-testid="add-in-executor" disabled={busy} onClick={() => void open()} size="sm" title={error ?? "Add apps from Executor's catalog (opens Executor)"} variant="ghost">
        <PlusIcon /> {props.label ?? "Add apps"} <ExternalLinkIcon className="size-3 opacity-60" />
      </Button>
    </>
  );
}

function ConnectAppsBody(props: { readonly status: ExecutorStatus }) {
  const catalog = useConnectorCatalog();
  const overview = useConnectorsOverview();
  const directory = useBotDirectory();
  const apps = "value" in catalog ? (catalog.value?.apps ?? null) : null;
  const names = new Map(directory.records.map((record) => [record.slug, record.spec?.name ?? record.slug]));
  const connected = (apps ?? []).filter((app) => app.state === "connected");
  const toConnect = (apps ?? []).filter((app) => app.state === "not_connected");
  const unavailable = (apps ?? []).filter((app) => app.state !== "connected" && app.state !== "not_connected");
  const used = "value" in overview ? (overview.value ?? null) : null;
  const [added, setAdded] = useState<{ readonly name: string; readonly needsAccount: boolean; readonly note?: string | undefined } | null>(null);
  const { steps, current } = appsSetupSteps({ status: props.status, apps, overview: used });

  const policy = used?.policy ?? null;
  return (
    <div className="grid gap-7" data-testid="connect-apps-page">
      <HeldApps status={props.status} />
      <ExecutorProblems status={props.status} turnOn={<TurnOnApps size="sm" status={props.status} />} />
      {/* The way from here to a Bot that uses an app, until every step is done. */}
      {apps !== null && current !== null && props.status.reachable ? (
        <div className="rounded-xl border border-border-soft bg-surface px-4 py-3.5 shadow-card">
          <AppsSteps compact current={current} steps={steps} />
        </div>
      ) : null}
      {added ? (
        <p className="enter-fade px-1 text-[13px] text-success-foreground max-md:text-[14px]" data-testid="app-added" role="status">
          <CircleCheckIcon aria-hidden="true" className="me-1 inline size-3.5 align-[-2px]" />
          Added {added.name}. {added.needsAccount ? "Connect it below to sign in." : "It needs no sign-in."} No Bot can use it until you give it access.{added.note ? ` ${added.note}` : ""}
        </p>
      ) : null}
      {apps === null ? (
        catalog.status === "error" ? (
          <p className="px-1 text-[13px] text-destructive-foreground" role="alert">
            {catalog.error}
          </p>
        ) : (
          <p className="inline-flex items-center gap-2 px-1 text-sm text-muted-foreground">
            <Spinner className="size-4" /> Loading apps
          </p>
        )
      ) : apps.length === 0 ? (
        <p className="px-1 text-[13px] text-muted-foreground" data-testid="no-apps">
          No apps in Executor yet. Add one below, then connect your account.
        </p>
      ) : null}
      {connected.length > 0 ? (
        <Section description="Signed in. A Bot uses an app only after you grant it on the Bot's Apps page." testId="connected-apps" title="Connected">
          {connected.map((app) => (
            <AppRow app={app} botNames={names} canOpenExecutor={props.status.mode !== "fake" && props.status.reachable} key={app.id} overview={used} />
          ))}
        </Section>
      ) : null}
      {toConnect.length > 0 ? (
        <Section description="Connecting opens Executor's own sign-in page: OpenBots never sees your password or token." testId="unconnected-apps" title="Not connected">
          {toConnect.map((app) => (
            <AppRow app={app} botNames={names} canOpenExecutor={props.status.mode !== "fake" && props.status.reachable} key={app.id} overview={used} />
          ))}
        </Section>
      ) : null}
      {unavailable.length > 0 ? (
        <Section testId="unavailable-apps" title="Needs attention">
          {unavailable.map((app) => (
            <AppRow app={app} botNames={names} canOpenExecutor={props.status.mode !== "fake" && props.status.reachable} key={app.id} overview={used} />
          ))}
        </Section>
      ) : null}
      {props.status.reachable ? <AddApps existing={(apps ?? []).flatMap((app) => [app.name, app.slug])} onAdded={(name, needsAccount, note) => setAdded({ name, needsAccount, note })} status={props.status} /> : null}
      <p className="px-1 text-[12px] text-faint">
        Connections live in Executor on this server ({executorLine(props.status)}). Bots reach your apps only through what you grant them, and every
        send, change or delete they make asks you first{policy?.sandboxed === false ? "; without the sandbox, an approved shell command is not held to that" : ""}. {CODEX_NO_APPS}
      </p>
    </div>
  );
}

function AppRow(props: {
  readonly app: CatalogApp;
  readonly overview: ConnectorsOverview | null;
  readonly botNames: ReadonlyMap<string, string>;
  /** Executor's own dashboard can be opened (a real, reachable Executor). */
  readonly canOpenExecutor: boolean;
}) {
  const { app } = props;
  const bots = botsUsingApp(props.overview, app.slug);
  const requirement = app.requirements[0] ?? null;
  const account = app.accounts[0] ?? null;
  const { flow, start, cancel, reset } = useConnectFlow(app, requirement?.name ?? null);
  const [confirm, setConfirm] = useState(false);
  const tools = app.tools.length;
  // Needs attention: what is wrong in words (never Executor's tag) and only the action that fixes it.
  const attention = app.state === "connected" || app.state === "not_connected" ? null : appAttention(app);
  // The "Connected" moment plays once, on the row that landed under Connected (it remounts
  // there), when you can see it: a one-time glow, the line fades in, its check pops. Until the
  // refreshed list moves the row, the line shows in place without it (and no Connect button).
  const done = flow.status === "done" && flow.seen ? flow : null;
  const landed = done !== null && app.state === "connected";
  return (
    // Full-bleed in the section's card (it clips the corners), so the glow has no radius of its own.
    <div className={cn("grid grid-cols-[28px_minmax(0,1fr)] items-start gap-3 px-4 py-3 max-md:py-3.5", landed && "fresh-highlight")} data-app={app.slug} data-state={app.state} data-testid="app-row">
      <AppMark className="mt-0.5" slug={app.slug} size={20} />
      <div className="grid min-w-0 gap-1.5">
        <div className="flex min-w-0 items-center gap-3 max-sm:flex-wrap">
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13.5px] font-medium text-strong max-md:text-[15px]">{app.name}</div>
            <div className="truncate text-[12px] text-muted-foreground max-md:text-[13.5px]">
              {app.state === "connected" ? (
                <>
                  <span className="font-medium text-success-foreground" data-testid="app-connected">
                    Connected
                  </span>
                  {account ? (
                    // Desktop: inline, the full label on hover; phones: its own wrapping line below (C-008).
                    <span className="max-md:hidden">
                      {" · "}
                      <span className="text-foreground" data-testid="app-account" title={account.label}>
                        {account.label}
                      </span>
                    </span>
                  ) : null}
                  {/* The count is detail: on a phone the account matters more. */}
                  <span className="max-sm:hidden">{` · ${tools} tool${tools === 1 ? "" : "s"}`}</span>
                  {requirement && requirement.providerName !== app.name ? ` · ${requirement.providerName}` : ""}
                </>
              ) : app.state === "not_connected" ? (
                `Sign in with ${requirement?.providerName ?? app.name}`
              ) : (
                <span data-testid="app-attention">{attention?.line}</span>
              )}
            </div>
            {app.state === "connected" && account ? (
              <div className="break-all text-[13px] text-foreground md:hidden" data-testid="app-account-phone">
                {account.label}
              </div>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {flow.status === "waiting" || flow.status === "starting" ? (
              <>
                <span className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground" data-testid="connect-waiting">
                  <Spinner className="size-3.5" />
                  {flow.status === "starting" ? "Opening Executor…" : flow.url ? "Finish in the Executor tab" : "Connecting…"}
                </span>
                <SmallButton onClick={() => void cancel()} variant="ghost">
                  Cancel
                </SmallButton>
              </>
            ) : flow.status === "done" && app.state !== "connected" ? null : app.state === "connected" && account ? (
              // Quiet here: a connected app is good news; red is for the confirm.
              <SmallButton data-testid="disconnect-app" onClick={() => setConfirm(true)} variant="ghost">
                Disconnect
              </SmallButton>
            ) : requirement && app.state === "not_connected" ? (
              <SmallButton data-testid="connect-app" onClick={() => void start()}>
                Connect
              </SmallButton>
            ) : requirement && attention?.action === "reconnect" ? (
              <SmallButton data-testid="connect-app" onClick={() => void start()} variant="outline">
                Reconnect
              </SmallButton>
            ) : attention?.action === "add-in-executor" && props.canOpenExecutor ? (
              <AddInExecutor label="Add in Executor" path="/apps/add" />
            ) : null}
          </div>
        </div>
        {flow.status === "failed" ? (
          <p className="text-[12px] text-destructive-foreground" role="alert">
            {flow.error}{" "}
            <button className="underline underline-offset-2" onClick={reset} type="button">
              Dismiss
            </button>
          </p>
        ) : done !== null ? (
          <p className={cn("text-[12px] text-success-foreground", landed && "enter-fade")} data-testid="connect-done" role="status">
            <CircleCheckIcon aria-hidden="true" className={cn("me-1 inline size-3.5 align-[-2px]", landed && "enter-pop")} />
            Connected{done.account ? ` as ${done.account.label}` : ""}. Bots granted {app.name} get its tools in their next conversation.
          </p>
        ) : null}
        {bots.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-muted-foreground" data-testid="app-bots">
            <span>Used by</span>
            {bots.map((slug) => (
              <Link className={cn("rounded-md bg-control px-1.5 py-px text-[11.5px] font-medium text-foreground hover:bg-row-hover max-md:px-3 max-md:text-[13.5px]", LINK_TAP)} key={slug} params={{ slug }} to="/bots/$slug/apps">
                {props.botNames.get(slug) ?? slug}
              </Link>
            ))}
          </div>
        ) : null}
      </div>
      {account && requirement ? <DisconnectDialog account={account.label} accountId={account.id} app={app} bots={bots.map((slug) => props.botNames.get(slug) ?? slug)} onOpenChange={setConfirm} open={confirm} requirement={requirement.name} /> : null}
    </div>
  );
}

function DisconnectDialog(props: {
  readonly app: CatalogApp;
  readonly requirement: string;
  readonly account: string;
  readonly accountId: string;
  readonly bots: ReadonlyArray<string>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revocation, setRevocation] = useState<"manual" | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    const result = await disconnectAccount(props.app, props.requirement, props.accountId);
    setBusy(false);
    if (!result.ok) return setError(result.error);
    // No stale "Connected as …" on the row once its account is gone.
    resetConnectFlow(props.app);
    if (result.value.revocation === "manual") return setRevocation("manual");
    props.onOpenChange(false);
  };
  return (
    <Dialog onOpenChange={props.onOpenChange} open={props.open}>
      <DialogPopup data-testid="disconnect-dialog">
        <DialogHeader>
          <DialogTitle className="text-lg">
            Disconnect {props.app.name} ({props.account})?
          </DialogTitle>
          <DialogDescription>
            {revocation === "manual"
              ? `Disconnected. ${props.app.name} still lists OpenBots' access: revoke it in your ${props.app.requirements[0]?.providerName ?? props.app.name} account settings too.`
              : props.bots.length > 0
                ? `${props.bots.join(", ")} ${props.bots.length === 1 ? "loses" : "lose"} ${props.app.name} from their next call; their grants stay, and work again when you reconnect. Executor deletes the sign-in when no other app uses it.`
                : `Executor unlinks the account, and deletes the sign-in when no other app uses it.`}
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p className="px-6 text-[13px] text-destructive-foreground" role="alert">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button onClick={() => props.onOpenChange(false)} type="button" variant="ghost">
            {revocation ? "Done" : "Cancel"}
          </Button>
          {revocation ? null : (
            <Button className={cn(busy && "opacity-80")} data-testid="confirm-disconnect" disabled={busy} onClick={() => void run()} variant="destructive">
              {busy ? <Spinner className="size-4" /> : null} Disconnect
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
