/**
 * Connect apps (v0.4 M10; calm-ui §1.7: Grok's apps dialog in T3's Dialog). The sidebar footer's
 * pill opens it over the page you are on (`ConnectAppsDialog`); `/apps` is the same content as a
 * page (the palette, deep links, phones). Always the grid (2026-10-20, one tap): the first Connect
 * or Add sets apps up in the background (AppsSetup.tsx), with one quiet progress line, and a
 * computer that can't run them gets "Use another computer". The grid: the apps in Executor, the account each is
 * signed in with, which Bots use it, Connect or "Connected" (Disconnect and Remove in its "⋯"), and Add an app
 * (Executor's own catalog, or a custom MCP server). Executor's own details are the header's "⋯".
 * Connecting opens Executor's own page (its one-use connect link); OpenBots never sees a password
 * or token. Granting an app to a Bot is the Bot's Apps page (or a chat's card); adding one grants
 * nothing.
 */
import { appAttention, appsPower, botsUsingApp, canTurnOn, CODEX_NO_APPS, GOOGLE_KEY_GUIDE_URL, GOOGLE_KEY_LINE, needsGoogleKey, SIGN_INS_LINE } from "@open-bots/bot-kit/connectors";
import type { CatalogApp, ConnectorsOverview, ExecutorStatus } from "@open-bots/bot-kit/control";
import { Badge } from "@open-bots/bot-ui/components/badge";
import { Button } from "@open-bots/bot-ui/components/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@open-bots/bot-ui/components/input-group";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Menu, MenuGroup, MenuGroupLabel, MenuItem, MenuPopup, MenuTrigger } from "@open-bots/bot-ui/components/menu";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { toast } from "~/lib/toast";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { CircleCheckIcon, EllipsisIcon, ExternalLinkIcon, PlusIcon, RefreshCwIcon, SearchIcon, Trash2Icon, UnplugIcon } from "lucide-react";
import { AddApps, AppsSetupLine, HeldApps } from "./AppsSetup";
import { useEffect, useState } from "react";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { useIsPhoneCredential } from "../../connection/control";
import { useBotDirectory } from "../../lib/bots";
import { disconnectAccount, executorDashboardLink, refreshConnectors, removeApp, turnOnApps, useConnectorCatalog, useConnectorsOverview, useExecutor } from "../../lib/connectors";
import { AppMark, ExecutorGate, executorLine, LINK_TAP, PHONE_TAP, Section, SmallButton } from "./parts";
import { resetConnectFlow, useConnectFlow } from "./useConnectFlow";

/** The page: the same content under the shell's header (Back on a phone). */
export function ConnectAppsPage() {
  const executor = useExecutor();
  const status = "value" in executor ? executor.value : null;
  return (
    <>
      <PageHeader actions={status?.configured ? <ExecutorMenu status={status} /> : null} noDetailsToggle title="Connect apps" />
      <PageBody>
        <ConnectAppsContent />
      </PageBody>
    </>
  );
}

/** The dialog over the current page (the sidebar footer's pill): Grok's apps dialog. */
export function ConnectAppsDialog(props: { readonly open: boolean; readonly onOpenChange: (open: boolean) => void }) {
  const executor = useExecutor();
  const status = "value" in executor ? executor.value : null;
  return (
    <Dialog onOpenChange={props.onOpenChange} open={props.open}>
      <DialogPopup bottomStickOnMobile className="max-w-3xl" data-testid="connect-apps-dialog">
        <DialogHeader className="flex-row items-center gap-3 pe-14">
          <DialogTitle className="min-w-0 flex-1 text-xl font-semibold">Connect apps</DialogTitle>
          {status?.configured ? <ConnectedSummary /> : null}
          {status?.configured ? <ExecutorMenu status={status} /> : null}
        </DialogHeader>
        <DialogDescription className="sr-only">Connect your apps; then give each Bot only the ones it needs.</DialogDescription>
        {/* T3's scrolling dialog body (DialogPanel: ScrollArea with its fade). */}
        <DialogPanel>
          <ConnectAppsContent />
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

/** "3 connected" with the apps' icons (Grok's header summary). */
function ConnectedSummary() {
  const catalog = useConnectorCatalog();
  const connected = ("value" in catalog ? (catalog.value?.apps ?? []) : []).filter((app) => app.state === "connected");
  if (connected.length === 0) return null;
  return (
    <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground" data-testid="apps-connected-summary">
      <span aria-hidden="true" className="flex -space-x-1">
        {connected.slice(0, 4).map((app) => (
          <AppMark className="rounded-[5px] ring-2 ring-popover" key={app.id} size={16} slug={app.slug} />
        ))}
      </span>
      {connected.length} connected
    </span>
  );
}

/** Executor's own details, out of the way: where it runs, Refresh, its dashboard. */
function ExecutorMenu(props: { readonly status: ExecutorStatus }) {
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    await refreshConnectors();
    setRefreshing(false);
  };
  const realExecutor = props.status.mode !== "fake" && props.status.reachable;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button aria-label="Apps options" className={PHONE_TAP} data-testid="apps-menu" size="icon-sm" variant="ghost">
            {refreshing ? <Spinner className="size-4" /> : <EllipsisIcon />}
          </Button>
        }
      />
      <MenuPopup align="end">
        <MenuGroup>
          <MenuGroupLabel data-testid="executor-line">{executorLine(props.status)}</MenuGroupLabel>
          <MenuItem aria-label="Refresh" data-testid="apps-refresh" disabled={refreshing} onClick={() => void refresh()}>
            <RefreshCwIcon /> Refresh
          </MenuItem>
          {realExecutor ? (
            <MenuItem onClick={() => void openExecutorDashboard("/apps")}>
              <ExternalLinkIcon /> Open the apps dashboard
            </MenuItem>
          ) : null}
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}

/** Opens Executor's dashboard (a one-use pairing link) in a new tab, opened during the click. */
async function openExecutorDashboard(path: "/apps/add" | "/apps"): Promise<string | null> {
  const tab = window.open("about:blank", "_blank");
  if (tab) tab.opener = null;
  const link = await executorDashboardLink(path);
  if (!link.ok) {
    tab?.close();
    return link.error;
  }
  if (tab) tab.location.href = link.value.url;
  return null;
}

/** What the page and the dialog show: the grid, set up or not (the first Connect sets apps up). */
function ConnectAppsContent() {
  const executor = useExecutor();
  return (
    <ExecutorGate executor={executor} notConfigured={(off) => <ConnectAppsBody status={off} />}>
      {(ready) => <ConnectAppsBody status={ready} />}
    </ExecutorGate>
  );
}

/** Once a page load: apps set up here but not answering start again by themselves, quietly. */
let restartTried = false;

/** Opens Executor's dashboard at its catalog to add apps there. */
function AddInExecutor(props: { readonly label?: string; readonly path?: "/apps/add" | "/apps" } = {}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = async () => {
    setBusy(true);
    setError(await openExecutorDashboard(props.path ?? "/apps/add"));
    setBusy(false);
  };
  return (
    <Button className={PHONE_TAP} data-testid="add-in-executor" disabled={busy} onClick={() => void open()} size="sm" title={error ?? "Set it up in the apps dashboard (opens in a new tab)"} variant="ghost">
      <PlusIcon /> {props.label ?? "Add apps"} <ExternalLinkIcon className="size-3 opacity-60" />
    </Button>
  );
}

function ConnectAppsBody(props: { readonly status: ExecutorStatus }) {
  const on = props.status.configured && props.status.reachable;
  const catalog = useConnectorCatalog();
  const overview = useConnectorsOverview();
  const directory = useBotDirectory();
  const phone = useIsPhoneCredential();
  const [query, setQuery] = useState("");
  // Before apps are set up there are no apps yet: the grid is the one-tap apps and Add.
  const all = !on ? [] : "value" in catalog ? (catalog.value?.apps ?? null) : null;
  const down = props.status.configured && props.status.mode === "managed" && !props.status.reachable && appsPower(props.status) === "down" && canTurnOn(props.status);
  useEffect(() => {
    if (!down || phone || restartTried) return;
    restartTried = true;
    void turnOnApps();
  }, [down, phone]);
  const needle = query.trim().toLowerCase();
  const apps = all === null ? null : all.filter((app) => needle === "" || `${app.name} ${app.slug}`.toLowerCase().includes(needle));
  const names = new Map(directory.records.map((record) => [record.slug, record.spec?.name ?? record.slug]));
  const connected = (apps ?? []).filter((app) => app.state === "connected");
  const toConnect = (apps ?? []).filter((app) => app.state === "not_connected");
  const unavailable = (apps ?? []).filter((app) => app.state !== "connected" && app.state !== "not_connected");
  const used = "value" in overview ? (overview.value ?? null) : null;
  const [added, setAdded] = useState<{ readonly name: string; readonly needsAccount: boolean; readonly note?: string | undefined } | null>(null);
  const canOpenExecutor = props.status.mode !== "fake" && props.status.reachable;
  const policy = used?.policy ?? null;
  // Grants name apps by slug: two apps on one slug (Executor's dashboard allows it) share their Bots.
  const twinsOf = (app: CatalogApp) => (all ?? []).filter((other) => other.slug === app.slug && other.id !== app.id).map((other) => other.name);
  const tiles = (list: ReadonlyArray<CatalogApp>) => list.map((app) => <AppRow app={app} botNames={names} canOpenExecutor={canOpenExecutor} key={app.id} overview={used} twins={twinsOf(app)} />);
  return (
    <div className="grid gap-6" data-testid="connect-apps-page">
      <HeldApps status={props.status} />
      <AppsSetupLine status={props.status} />
      {/* No diagnostics here (the keys file, the launcher's findings): Settings › Advanced › Apps has them. */}
      {/* One search for the apps here and the catalog below (T3's InputGroup), always there. */}
      <InputGroup className="rounded-full">
        <InputGroupAddon>
          <SearchIcon aria-hidden="true" />
        </InputGroupAddon>
        <InputGroupInput aria-label="Search apps" data-testid="apps-search" onChange={(event) => setQuery(event.currentTarget.value)} placeholder="Search apps" value={query} />
      </InputGroup>
      {added ? (
        <p className="enter-fade px-1 text-xs text-success-foreground" data-testid="app-added" role="status">
          <CircleCheckIcon aria-hidden="true" className="me-1 inline size-3.5 align-[-2px]" />
          Added {added.name}. {added.needsAccount ? "Connect it below to sign in." : "It needs no sign-in."} No Bot can use it until you give it access.{added.note ? ` ${added.note}` : ""}
        </p>
      ) : null}
      {apps === null ? (
        catalog.status === "error" && on ? (
          <p className="px-1 text-xs text-destructive-foreground" role="alert">
            {catalog.error}
          </p>
        ) : (
          <p className="inline-flex items-center gap-2 px-1 text-sm text-muted-foreground">
            <Spinner className="size-4" /> Loading apps
          </p>
        )
      ) : null}
      {connected.length > 0 ? (
        <Section grid testId="connected-apps" title="Connected">
          {tiles(connected)}
        </Section>
      ) : null}
      {toConnect.length > 0 ? (
        <Section grid testId="unconnected-apps" title="Not connected">
          {tiles(toConnect)}
        </Section>
      ) : null}
      {unavailable.length > 0 ? (
        <Section grid testId="unavailable-apps" title="Needs attention">
          {tiles(unavailable)}
        </Section>
      ) : null}
      <AddApps existing={(all ?? []).flatMap((app) => [app.name, app.slug])} onAdded={(name, needsAccount, note) => setAdded({ name, needsAccount, note })} query={query} status={props.status} />
      {/* Grok's one quiet line under it all; where apps run is the header's "⋯". */}
      <p className="px-1 text-xs text-muted-foreground" data-testid="apps-trust-line" title={SIGN_INS_LINE}>
        A Bot gets an app only when you give it one, and asks before it sends or changes anything
        {policy?.sandboxed === false ? " (without the sandbox, an approved shell command is not held to that)" : ""}. {CODEX_NO_APPS}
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
  /** Other apps on this app's slug: a Remove takes it from their Bots too. */
  readonly twins?: ReadonlyArray<string>;
}) {
  const { app } = props;
  const bots = botsUsingApp(props.overview, app.slug);
  const requirement = app.requirements[0] ?? null;
  const account = app.accounts[0] ?? null;
  const { flow, failure, start, cancel, reset } = useConnectFlow(app, requirement?.name ?? null);
  // The sign-in page failed for want of the user's own Google sign-in key: say how, once, on this tile.
  const googleKey = app.state !== "connected" && needsGoogleKey(app, failure);
  const [confirm, setConfirm] = useState(false);
  const [removing, setRemoving] = useState(false);
  const tools = app.tools.length;
  // Needs attention: what is wrong in words (never Executor's tag) and only the action that fixes it.
  const attention = app.state === "connected" || app.state === "not_connected" ? null : appAttention(app);
  // The "Connected" moment plays once, on the tile that landed under Connected (it remounts
  // there), when you can see it: a one-time glow, the line fades in, its check pops. Until the
  // refreshed list moves the tile, the line shows in place without it (and no Connect button).
  const done = flow.status === "done" && flow.seen ? flow : null;
  const landed = done !== null && app.state === "connected";
  return (
    // Grok's tile: a 40px icon, the name and one line, and the state or the one action at the end.
    <div className={cn("grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-xl py-2.5", landed && "fresh-highlight")} data-app={app.slug} data-state={app.state} data-testid="app-row">
      <AppMark className="rounded-xl" slug={app.slug} size={40} />
      <div className="min-w-0">
        <div className="truncate text-sm font-medium text-strong">{app.name}</div>
        <div className="truncate text-xs text-muted-foreground" title={app.state === "connected" ? `${account?.label ?? ""} · ${tools} tool${tools === 1 ? "" : "s"}` : undefined}>
          {app.state === "connected" ? (
            <>
              {account ? (
                <span className="text-foreground" data-testid="app-account">
                  {account.label}
                </span>
              ) : (
                `${tools} tool${tools === 1 ? "" : "s"}`
              )}
              {bots.length > 0 ? (
                <span data-testid="app-bots">
                  {" · "}
                  {bots.map((slug, index) => (
                    <span key={slug}>
                      {index > 0 ? ", " : null}
                      <Link className={cn("hover:text-foreground hover:underline", LINK_TAP)} params={{ slug }} to="/bots/$slug/apps">
                        {props.botNames.get(slug) ?? slug}
                      </Link>
                    </span>
                  ))}
                </span>
              ) : null}
            </>
          ) : app.state === "not_connected" ? (
            `Sign in with ${requirement?.providerName ?? app.name}`
          ) : (
            <span data-testid="app-attention">{attention?.line}</span>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {flow.status === "waiting" || flow.status === "starting" ? (
          <>
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="connect-waiting">
              <Spinner className="size-3.5" />
              {flow.status === "starting" ? "Opening sign-in…" : flow.url && flow.tabOpened ? "Finish signing in in the new tab" : flow.url ? null : "Connecting…"}
            </span>
            {/* The one-tap Connect went on after apps were set up: no click left to open a tab with. */}
            {flow.status === "waiting" && flow.url && !flow.tabOpened ? (
              <SmallButton className="rounded-full" data-testid="open-sign-in" render={<a href={flow.url} rel="noopener noreferrer" target="_blank" />} variant="secondary">
                Sign in <ExternalLinkIcon className="size-3 opacity-60" />
              </SmallButton>
            ) : null}
            <SmallButton onClick={() => void cancel()} variant="ghost">
              Cancel
            </SmallButton>
          </>
        ) : flow.status === "done" && app.state !== "connected" ? null : app.state === "connected" ? (
          <>
            {/* Neutral, as Grok's (T3's outline Badge): a connected app is a fact, not an alert. */}
            <Badge data-testid="app-connected" size="sm" variant="outline">
              Connected
            </Badge>
            <AppMenu app={app} onDisconnect={account && requirement ? () => setConfirm(true) : null} onRemove={() => setRemoving(true)} />
          </>
        ) : requirement && app.state === "not_connected" ? (
          <SmallButton className="rounded-full" data-testid="connect-app" onClick={() => void start()} variant="secondary">
            Connect
          </SmallButton>
        ) : requirement && attention?.action === "reconnect" ? (
          <SmallButton className="rounded-full" data-testid="connect-app" onClick={() => void start()} variant="secondary">
            Reconnect
          </SmallButton>
        ) : attention?.action === "add-in-executor" && props.canOpenExecutor ? (
          <AddInExecutor label="Set up" path="/apps/add" />
        ) : null}
        {/* An app with no sign-in (a custom one) that isn't connected keeps its way out too. */}
        {app.state !== "connected" && requirement === null && flow.status !== "waiting" && flow.status !== "starting" ? <AppMenu app={app} onDisconnect={null} onRemove={() => setRemoving(true)} /> : null}
      </div>
      {googleKey ? (
        <p className="col-span-2 col-start-2 text-xs text-muted-foreground" data-testid="google-key-line">
          {GOOGLE_KEY_LINE}{" "}
          <a className={cn("font-medium text-foreground underline underline-offset-2", LINK_TAP)} href={GOOGLE_KEY_GUIDE_URL} rel="noopener noreferrer" target="_blank">
            How
          </a>
        </p>
      ) : null}
      {flow.status === "failed" ? (
        <p className="col-span-2 col-start-2 text-xs text-destructive-foreground" role="alert">
          {flow.error}{" "}
          <button className="underline underline-offset-2" onClick={reset} type="button">
            Dismiss
          </button>
        </p>
      ) : done !== null ? (
        <p className={cn("col-span-2 col-start-2 text-xs text-success-foreground", landed && "enter-fade")} data-testid="connect-done" role="status">
          <CircleCheckIcon aria-hidden="true" className={cn("me-1 inline size-3.5 align-[-2px]", landed && "enter-pop")} />
          Connected{done.account ? ` as ${done.account.label}` : ""}. Bots granted {app.name} get its tools in their next conversation.
        </p>
      ) : null}
      <RemoveAppDialog app={app} botNames={props.botNames} bots={bots.map((slug) => props.botNames.get(slug) ?? slug)} onOpenChange={setRemoving} open={removing} twins={props.twins ?? []} />
      {account && requirement ? <DisconnectDialog account={account.label} accountId={account.id} app={app} bots={bots.map((slug) => props.botNames.get(slug) ?? slug)} onOpenChange={setConfirm} open={confirm} requirement={requirement.name} /> : null}
    </div>
  );
}

/** A tile's "⋯": Disconnect (an app signed in with an account), Remove (every app it is shown for). */
function AppMenu(props: { readonly app: CatalogApp; readonly onDisconnect: (() => void) | null; readonly onRemove: () => void }) {
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button aria-label={`${props.app.name} options`} className={PHONE_TAP} data-testid="app-more" size="icon-xs" variant="ghost">
            <EllipsisIcon />
          </Button>
        }
      />
      <MenuPopup align="end">
        {props.onDisconnect ? (
          <MenuItem data-testid="disconnect-app" onClick={props.onDisconnect} variant="destructive">
            <UnplugIcon /> Disconnect
          </MenuItem>
        ) : null}
        <MenuItem data-testid="remove-app" onClick={props.onRemove} variant="destructive">
          <Trash2Icon /> Remove
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

/** "Chief of Staff and Scout" (Bot names for ids). */
const botList = (ids: ReadonlyArray<string>, names: ReadonlyMap<string, string>) => {
  const list = ids.map((id) => names.get(id) ?? id);
  return list.length <= 1 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
};

export function RemoveAppDialog(props: { readonly app: CatalogApp; readonly bots: ReadonlyArray<string>; readonly botNames: ReadonlyMap<string, string>; readonly twins: ReadonlyArray<string>; readonly open: boolean; readonly onOpenChange: (open: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    const result = await removeApp(props.app);
    setBusy(false);
    if (!result.ok) {
      // Executor's delete failed after the Bots lost it (the launcher fails closed): say who.
      const lost = "lost" in result ? result.lost : undefined;
      const took = lost && lost.bots.length > 0 ? ` ${botList(lost.bots, props.botNames)} lost it already.` : "";
      const none = lost && lost.failed.length > 0 ? ` ${botList(lost.failed, props.botNames)} ${lost.failed.length === 1 ? "has" : "have"} no apps until you give them again.` : "";
      return setError(`${result.error}${took}${none}`);
    }
    resetConnectFlow(props.app);
    props.onOpenChange(false);
    // A Bot whose grant couldn't be applied without the app keeps no apps at all until it is (the launcher's fail-closed).
    if (result.value.failed.length > 0) {
      const ids = result.value.failed.map((entry) => entry.botId);
      toast({ type: "error", title: `${props.app.name} is removed. ${botList(ids, props.botNames)} ${ids.length === 1 ? "has" : "have"} no apps until you give them again on ${ids.length === 1 ? "its" : "their"} Apps page.` });
    }
  };
  return (
    <Dialog onOpenChange={props.onOpenChange} open={props.open}>
      <DialogPopup data-testid="remove-app-dialog">
        <DialogHeader>
          <DialogTitle className="text-lg">Remove {props.app.name}?</DialogTitle>
          <DialogDescription>
            {props.bots.length > 0
              ? `${props.bots.join(", ")} ${props.bots.length === 1 ? "loses" : "lose"} it now. The app and its tools are deleted; adding it back grants it to no Bot.`
              : "The app and its tools are deleted. No Bot has it."}
            {props.twins.length > 0 ? <span data-testid="remove-app-twins">{` ${props.twins.join(", ")} ${props.twins.length === 1 ? "has" : "have"} the same name (${props.app.slug}), so ${props.twins.length === 1 ? "its" : "their"} Bots lose it too.`}</span> : null}
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p className="px-6 text-xs text-destructive-foreground" data-testid="remove-app-error" role="alert">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button onClick={() => props.onOpenChange(false)} type="button" variant="ghost">
            Cancel
          </Button>
          <Button className={cn(busy && "opacity-80")} data-testid="confirm-remove-app" disabled={busy} onClick={() => void run()} variant="destructive">
            {busy ? <Spinner className="size-4" /> : null} Remove
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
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
                ? `${props.bots.join(", ")} ${props.bots.length === 1 ? "loses" : "lose"} ${props.app.name} from their next call; their grants stay, and work again when you reconnect. The sign-in is deleted when no other app uses it.`
                : `The account is unlinked, and its sign-in deleted when no other app uses it.`}
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p className="px-6 text-xs text-destructive-foreground" role="alert">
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
