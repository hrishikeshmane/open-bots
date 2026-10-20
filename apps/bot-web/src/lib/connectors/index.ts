/**
 * `~/lib/connectors`: connectors (apps through Executor) for every feature: the Connect apps page,
 * a Bot's Apps editor and details section, the account row, the create flow and the chat. All
 * of it goes through the launcher's control API (`@open-bots/bot-kit/control`): bot-web never
 * talks to Executor and never sees its key.
 *
 * Read (cached per active launcher, shared by every component; `refreshConnectors()` re-reads)
 *   useExecutor()               Executor status (configured, reachable, key file, protection…)
 *   useConnectorCatalog()       grantable apps: requirements, linked accounts, classed tools
 *   useConnectorsOverview()     every Bot's grant (Connect apps' "which Bots use each")
 *   useBotConnectors(slug)      one Bot's allowlist and manifest
 *   useBotConnectorCatalog(slug) the Bot's manifest as the chat's ConnectorCatalog (or null)
 *   useBotAudit(slug, limit)    the Bot's connector audit, newest first
 *   useBotAccess(slug)          the Bot's "Can access" line (bot-kit botAccess), or null
 *   revealAppsSection(open)     opens the details pane at its Apps section (a "Can access" tap)
 *
 * Write (each refreshes what it changed; every action returns { ok, value | error })
 *   saveBotGrants(slug, drafts)  apply a grant end to end (launcher: allowlist, rules bundle,
 *                                .mcp.json, managed rules); an empty grant revokes all
 *   revokeBotGrants(slug)        revoke every app of the Bot
 *   startConnect(app, req)       an Executor connect link (open it), then pollConnection(id)
 *   disconnectAccount(app, req, account)
 *   turnOnApps()                 set apps up: the launcher installs and starts Executor (then poll useExecutor)
 *   ensureAppsOn()               the first Connect or Add: apps on already, or set up now (one tap)
 *   connectRemoteComputer(host)  "Use another computer" (user@host): coming soon
 *   addCatalogApp(entry)         add an app from Executor's catalog (useAvailableApps lists it)
 *   addCustomApp(name, url)      add a custom app from an MCP server URL
 *   Neither add grants anything: a Bot gets an app only from its Apps page or a chat's card.
 */
import { connectorCatalogFromManifest, type ConnectorCatalog } from "@open-bots/bot-kit/chat";
import { botAccessFromOverview, draftFromAllowlist, toAllowlist, type BotAccess, type GrantDraft } from "@open-bots/bot-kit/connectors";
import type {
  AddedApp,
  RemovedApp,
  AvailableApps,
  CatalogApp,
  ConnectionLink,
  ConnectionState,
  ConnectorAuditPage,
  ConnectorsOverview,
  ConnectorsState,
  ControlClient,
  ControlResult,
  DisconnectResult,
  ExecutorCatalog,
  ExecutorStatus,
  ExecutorTurnOn,
  GrantResult,
  RemoteExecutorResult,
  RevokeResult,
} from "@open-bots/bot-kit/control";
import { useEffect, useMemo, useSyncExternalStore } from "react";

import { launcherControlClient, readLauncherControl, useLauncherControl } from "../../connection/control";

export type Loadable<A> =
  | { readonly status: "no-control" }
  | { readonly status: "loading"; readonly value: A | null }
  | { readonly status: "ready"; readonly value: A; readonly at: number }
  | { readonly status: "error"; readonly value: A | null; readonly error: string; readonly httpStatus: number };

export type ActionResult<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly error: string; readonly status: number; readonly code?: string };

interface Entry {
  state: Loadable<unknown>;
  inflight: Promise<void> | null;
  /** The launcher (url + token) this entry was loaded from. */
  owner: string | null;
}

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const ownerOf = (control: ReturnType<typeof useLauncherControl>) => (control === null ? null : `${control.environmentId} ${control.url}`);

function entry(key: string): Entry {
  let current = entries.get(key);
  if (!current) {
    current = { state: { status: "loading", value: null }, inflight: null, owner: null };
    entries.set(key, current);
  }
  return current;
}

/** Loads `key` with `load` unless it is loading; keeps the last value while it reloads. */
/**
 * `force` (a refresh after a write): a load already in flight may have started before the write,
 * so wait for it and fetch again instead of reusing its answer (C-001: a connected app stayed
 * under "Not connected").
 */
function load<A>(key: string, client: ControlClient | null, owner: string | null, fetch: (client: ControlClient) => Promise<ControlResult<A>>, { force = false } = {}): Promise<void> {
  const current = entry(key);
  if (client === null) {
    current.state = { status: "no-control" };
    current.owner = null;
    emit();
    return Promise.resolve();
  }
  if (current.inflight && current.owner === owner) {
    return force ? current.inflight.then(() => load(key, client, owner, fetch)) : current.inflight;
  }
  const previous = current.owner === owner && "value" in current.state ? (current.state.value as A | null) : null;
  if (current.owner !== owner || current.state.status === "no-control") {
    current.state = { status: "loading", value: previous };
    emit();
  }
  current.owner = owner;
  const promise = fetch(client).then((result) => {
    if (entry(key).owner !== owner) return;
    current.state = result.ok
      ? { status: "ready", value: result.value, at: Date.now() }
      : { status: "error", value: previous, error: result.error, httpStatus: result.status };
    emit();
  });
  current.inflight = promise.finally(() => {
    if (current.inflight === promise || current.owner === owner) current.inflight = null;
  });
  return current.inflight;
}

const STALE_MS = 20_000;

const NO_CONTROL: Loadable<never> = { status: "no-control" };
const LOADING: Loadable<never> = { status: "loading", value: null };

/**
 * A cached control-API read for the active launcher, loaded on mount and when stale. The store's
 * snapshot is the entry's state object itself (replaced on every change, stable otherwise), so a
 * change re-renders without any memo the compiler could cache.
 */
function useResource<A>(key: string | null, fetch: (client: ControlClient) => Promise<ControlResult<A>>, { refreshMs }: { readonly refreshMs?: number } = {}): Loadable<A> {
  const control = useLauncherControl();
  const owner = ownerOf(control);
  const state = useSyncExternalStore(subscribe, () => {
    if (key === null || owner === null) return NO_CONTROL;
    const current = entries.get(key);
    return current === undefined || current.owner !== owner ? LOADING : current.state;
  });
  useEffect(() => {
    if (key === null) return;
    const current = entry(key);
    const stale = current.owner !== owner || current.state.status !== "ready" || Date.now() - current.state.at > STALE_MS;
    if (stale) void load(key, launcherControlClient(control), owner, fetch);
    if (refreshMs === undefined) return;
    const timer = setInterval(() => void load(key, launcherControlClient(control), owner, fetch), refreshMs);
    return () => clearInterval(timer);
    // fetch is a stable function of key for every caller.
  }, [key, owner, refreshMs]);
  return state as Loadable<A>;
}

/** Re-reads every cached connector resource (all, or those whose key starts with `prefix`). */
export function refreshConnectors(prefix = ""): Promise<void> {
  const control = readLauncherControl();
  const client = launcherControlClient(control);
  const owner = ownerOf(control);
  return Promise.all(
    [...entries.keys()].filter((key) => key.startsWith(prefix)).map((key) => {
      const fetcher = fetchers.get(key);
      return fetcher ? load(key, client, owner, fetcher, { force: true }) : Promise.resolve();
    }),
  ).then(() => undefined);
}

let freshCatalogAt = 0;
/**
 * Executor's catalog read fresh (past the launcher's cache), at most once a minute: after a
 * connector call failed in a chat, so a Reconnect card shows as soon as Executor knows.
 */
export function refreshCatalogFresh(): Promise<void> {
  if (Date.now() - freshCatalogAt < 60_000) return Promise.resolve();
  freshCatalogAt = Date.now();
  const control = readLauncherControl();
  return load("catalog", launcherControlClient(control), ownerOf(control), (client) => client.executorCatalog({ fresh: true }), { force: true });
}

/** The fetch function behind each key, so a refresh outside React can re-run it. */
const fetchers = new Map<string, (client: ControlClient) => Promise<ControlResult<unknown>>>();
function keyed<A>(key: string, fetch: (client: ControlClient) => Promise<ControlResult<A>>) {
  fetchers.set(key, fetch as (client: ControlClient) => Promise<ControlResult<unknown>>);
  return fetch;
}

// ---- reads ---------------------------------------------------------------------------------

export function useExecutor(): Loadable<ExecutorStatus> {
  return useResource("executor", keyed("executor", (client) => client.executor()), { refreshMs: 30_000 });
}

/** Executor's own catalog of apps to add (Connect apps' "Add an app"). */
export function useAvailableApps(enabled = true): Loadable<AvailableApps> {
  return useResource(enabled ? "available" : null, keyed("available", (client) => client.availableApps()));
}

export function useConnectorCatalog(): Loadable<ExecutorCatalog> {
  return useResource("catalog", keyed("catalog", (client) => client.executorCatalog()));
}

/** The catalog read now, past the launcher's cache (a one-tap Connect finds the app it just added), or null. */
export async function readConnectorCatalog(): Promise<ExecutorCatalog | null> {
  const client = launcherControlClient();
  if (client === null) return null;
  const result = await client.executorCatalog({ fresh: true });
  void refreshConnectors("catalog");
  return result.ok ? result.value : null;
}

export function useConnectorsOverview(): Loadable<ConnectorsOverview> {
  return useResource("overview", keyed("overview", (client) => client.connectorsOverview()));
}

export function useBotConnectors(slug: string | null): Loadable<ConnectorsState> {
  const key = slug === null ? null : `bot:${slug}`;
  return useResource(key, key === null ? () => Promise.reject(new Error("no slug")) : keyed(key, (client) => client.connectors(slug!)));
}

/** The Bot's rules manifest as the chat's ConnectorCatalog: cards follow connectors-mcp's classes. */
export function useBotConnectorCatalog(slug: string | null): ConnectorCatalog | null {
  const state = useBotConnectors(slug);
  const manifest = "value" in state ? (state.value?.manifest ?? null) : null;
  return useMemo(() => (manifest === null ? null : connectorCatalogFromManifest(manifest)), [manifest]);
}

export function useBotAudit(slug: string | null, limit = 8, refreshMs?: number): Loadable<ConnectorAuditPage> {
  const key = slug === null ? null : `audit:${slug}:${limit}`;
  return useResource(key, key === null ? () => Promise.reject(new Error("no slug")) : keyed(key, (client) => client.connectorAudit(slug!, limit)), refreshMs === undefined ? {} : { refreshMs });
}

/**
 * The Bot's "Can access" line (bot-kit `botAccess`: "Can access: Gmail (read, drafts, asks before
 * sending)", "No apps", "Apps paused: sandbox off") from the launcher's overview and Executor's
 * catalog, shared by every surface that shows the Bot; null until the overview is known.
 */
export function useBotAccess(slug: string | null): BotAccess | null {
  const overview = useConnectorsOverview();
  const catalog = useConnectorCatalog();
  const value = "value" in overview ? overview.value : null;
  const apps = "value" in catalog ? (catalog.value?.apps ?? null) : null;
  return useMemo(() => (slug === null || value === null ? null : botAccessFromOverview(value, slug, apps)), [slug, value, apps]);
}

/**
 * Opens the details pane (sheet on phones) and brings its "Apps" section into view, focused:
 * what tapping a "Can access" line does. Waits up to 2 s for the pane to render it.
 */
export function revealAppsSection(setDetailsOpen: (open: boolean) => void): void {
  revealDetailsSection(setDetailsOpen, "connectors.apps");
}

/** The section a reveal is bringing into view (`revealDetailsSection`), until it holds or gives up. */
let revealTarget: string | null = null;
const revealListeners = new Set<(sectionId: string) => void>();

/** Calls `listener` with each section a reveal targets, now (one under way) and later; returns the unsubscribe. */
export function onDetailsReveal(listener: (sectionId: string) => void): () => void {
  revealListeners.add(listener);
  if (revealTarget !== null) listener(revealTarget);
  return () => revealListeners.delete(listener);
}

/**
 * Opens the details pane (sheet on phones) and brings one of its sections (`data-section`, the
 * registered id, e.g. `details.rules`) into view, focused: what a tap on the chat header's safety
 * line does. Waits up to 2 s for the pane to render it.
 */
export function revealDetailsSection(setDetailsOpen: (open: boolean) => void, sectionId: string): void {
  // A section under the panel's "More" fold opens it first (DetailsPane): told now, and again when
  // the pane mounts (a phone's sheet renders after this call), until the reveal is done.
  revealTarget = sectionId;
  for (const listener of revealListeners) listener(sectionId);
  setDetailsOpen(true);
  const started = performance.now();
  let steadySince: number | null = null;
  const reveal = (section: HTMLElement, smooth: boolean) => {
    section.scrollIntoView({ block: "start", behavior: smooth ? "smooth" : "auto" });
    // Focus for screen readers and the next Tab; a whole section is no control, so no ring.
    if (!section.hasAttribute("tabindex")) {
      section.setAttribute("tabindex", "-1");
      section.style.outline = "none";
    }
    section.focus({ preventScroll: true });
  };
  /** In view and focused: the reveal held. */
  const holds = (section: HTMLElement) => {
    const box = section.getBoundingClientRect();
    return document.activeElement === section && box.top >= -1 && box.top < window.innerHeight - 48;
  };
  let first = true;
  const tick = () => {
    // The page went away under the timer (a test's DOM torn down): nothing to reveal.
    if (typeof document === "undefined") return done();
    const section = document.querySelector<HTMLElement>(`[data-section="${CSS.escape(sectionId)}"]`);
    if (section) {
      // The phone sheet opening sets its own focus and scroll after the first reveal (QA R3-004):
      // keep revealing (instantly) until it stays in view and focused for a moment.
      if (first) reveal(section, !window.matchMedia("(prefers-reduced-motion: reduce)").matches && window.innerWidth >= 768);
      else if (!holds(section)) {
        reveal(section, false);
        steadySince = null;
      }
      first = false;
      if (holds(section)) steadySince ??= performance.now();
      if (steadySince !== null && performance.now() - steadySince > 400) return done();
    }
    if (performance.now() - started < 2_500) window.setTimeout(tick, 50);
    else done();
  };
  const done = () => {
    if (revealTarget === sectionId) revealTarget = null;
  };
  // After the pane opens (its sections mount in the next frame).
  window.requestAnimationFrame(tick);
}

// ---- writes --------------------------------------------------------------------------------

const missing = { ok: false, status: 0, error: "This browser has no launcher token: pair with a link from the pair command." } as const;

const afterWrite = (slug?: string) =>
  Promise.all([refreshConnectors("overview"), refreshConnectors("catalog"), refreshConnectors("executor"), ...(slug ? [refreshConnectors(`bot:${slug}`), refreshConnectors(`audit:${slug}`)] : [refreshConnectors("bot:")])]).then(() => undefined);

/** Applies a Bot's grant (the launcher writes and installs everything). An empty grant revokes all. */
export async function saveBotGrants(slug: string, drafts: ReadonlyArray<GrantDraft>): Promise<ActionResult<GrantResult | RevokeResult>> {
  const control = launcherControlClient();
  if (control === null) return missing;
  const result = await control.applyGrants(slug, toAllowlist(drafts));
  await afterWrite(slug);
  return result.ok ? { ok: true, value: result.value } : { ok: false, error: result.error, status: result.status, ...(result.code === undefined ? {} : { code: result.code }) };
}

/**
 * One app's entry of a Bot's grant, saved over the grant as the launcher has it now (read again
 * first, never a copy this tab loaded earlier): the other apps and their account pins stay as
 * they are. A grant that can't be read changes nothing (connect-from-chat review F1).
 */
export async function saveAppGrant(slug: string, entry: GrantDraft): Promise<ActionResult<GrantResult | RevokeResult>> {
  const control = launcherControlClient();
  if (control === null) return missing;
  const current = await control.connectors(slug);
  if (!current.ok && current.status !== 404) return { ok: false, error: `Couldn't read the Bot's apps just now (${current.error}): nothing was changed. Try again.`, status: current.status };
  const fresh = draftFromAllowlist(current.ok ? current.value.allowlist : null);
  const next = fresh.some((draft) => draft.slug === entry.slug) ? fresh.map((draft) => (draft.slug === entry.slug ? entry : draft)) : [...fresh, entry];
  return saveBotGrants(slug, next);
}

/**
 * Allows (with the launcher's `confirm`) or stops allowing grants that write, send or delete
 * while Bash runs without the sandbox. Paused Bots start again at once when allowed.
 */
export async function setUnsandboxedConnectors(on: boolean, confirm?: string): Promise<ActionResult<null>> {
  const control = launcherControlClient();
  if (control === null) return missing;
  const result = await control.setBotsProviderOptions(on ? { unsandboxedConnectors: true, confirm: confirm ?? "" } : { unsandboxedConnectors: false });
  await afterWrite();
  return result.ok ? { ok: true, value: null } : { ok: false, error: result.error, status: result.status, ...(result.code === undefined ? {} : { code: result.code }) };
}

/** Revokes every app of a Bot (one click: new sessions get none; a running one is refused at once). */
export async function revokeBotGrants(slug: string): Promise<ActionResult<RevokeResult>> {
  const control = launcherControlClient();
  if (control === null) return missing;
  const result = await control.removeConnectors(slug);
  await afterWrite(slug);
  return result.ok ? { ok: true, value: result.value } : { ok: false, error: result.error, status: result.status };
}

/** An Executor connect link for one app requirement (null url: the fake Executor completes on the first poll). */
export async function startConnect(app: CatalogApp, requirement: string): Promise<ActionResult<ConnectionLink>> {
  const control = launcherControlClient();
  if (control === null) return missing;
  const scope = app.requirements.find((req) => req.name === requirement)?.scope ?? "user";
  const result = await control.startConnection({ app: app.id, requirement, scope });
  return result.ok ? { ok: true, value: result.value } : { ok: false, error: result.error, status: result.status };
}

/** One poll of a connection; a completed one refreshes the catalog and the Bots it unlocked. */
export async function pollConnection(id: string): Promise<ActionResult<ConnectionState>> {
  const control = launcherControlClient();
  if (control === null) return missing;
  const result = await control.connection(id);
  // Report first, then refresh (the refreshed catalog moves the row; the flow outlives it).
  if (result.ok && result.value.state !== "pending") void afterWrite().catch(() => undefined);
  return result.ok ? { ok: true, value: result.value } : { ok: false, error: result.error, status: result.status };
}

export async function cancelConnect(id: string): Promise<void> {
  await launcherControlClient()?.cancelConnection(id);
}

export async function disconnectAccount(app: CatalogApp, requirement: string, account: string): Promise<ActionResult<DisconnectResult>> {
  const control = launcherControlClient();
  if (control === null) return missing;
  const scope = app.requirements.find((req) => req.name === requirement)?.scope ?? "user";
  const result = await control.disconnectAccount({ app: app.id, requirement, account, scope });
  await afterWrite();
  return result.ok ? { ok: true, value: result.value } : { ok: false, error: result.error, status: result.status };
}

/** A one-use pairing link into Executor's own dashboard (add apps from its catalog). */
export async function executorDashboardLink(path: "/apps/add" | "/apps" | "/accounts" = "/apps/add"): Promise<ActionResult<{ readonly url: string }>> {
  const control = launcherControlClient();
  if (control === null) return missing;
  const result = await control.executorDashboardLink(path);
  return result.ok ? { ok: true, value: result.value } : { ok: false, error: result.error, status: result.status };
}

/**
 * Turn on apps: the launcher runs `executor setup` + `start` in the background. Resolves once it
 * is no longer starting (on, or failed with its reason), re-reading the status every 1.5 s.
 */
export async function turnOnApps({ timeoutMs = 180_000 }: { readonly timeoutMs?: number } = {}): Promise<ActionResult<ExecutorTurnOn>> {
  const control = launcherControlClient();
  if (control === null) return missing;
  const started = await control.turnOnExecutor();
  if (!started.ok) return { ok: false, error: started.error, status: started.status, ...(started.code === undefined ? {} : { code: started.code }) };
  await refreshConnectors("executor");
  const deadline = Date.now() + timeoutMs;
  let state: ExecutorTurnOn = started.value;
  while (state.state === "starting" && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    // Through the shared cache, so the page's "Setting up apps… N%" moves with it.
    let status: ExecutorStatus | null = null;
    if (fetchers.has("executor")) {
      await refreshConnectors("executor");
      const cached = entries.get("executor")?.state;
      status = cached && "value" in cached ? (cached.value as ExecutorStatus | null) : null;
    } else {
      const read = await control.executor();
      status = read.ok ? read.value : null;
    }
    if (status?.turnOn) state = status.turnOn;
  }
  await afterWrite();
  await refreshConnectors("available");
  if (state.state === "starting") return { ok: false, error: "Apps are still setting up. Try again in a minute.", status: 0 };
  return state.state === "failed" ? { ok: false, error: state.reason === "host" || state.reason === "install" ? "Apps couldn't be set up on this computer." : "Apps didn't start. Try again.", status: 0, code: `setup_${state.reason ?? "start"}` } : { ok: true, value: state };
}

/**
 * One tap (2026-10-20): what the first Connect or Add calls before it goes on. Apps already
 * answering: at once. Otherwise the launcher sets them up in the background (the dialog shows
 * "Setting up apps… N%" from `useExecutor`) and this resolves once they answer, or with why not.
 */
export async function ensureAppsOn(): Promise<ActionResult<null>> {
  const control = launcherControlClient();
  if (control === null) return missing;
  const status = await control.executor();
  if (status.ok && status.value.configured && status.value.reachable) return { ok: true, value: null };
  const result = await turnOnApps();
  return result.ok ? { ok: true, value: null } : result;
}

/** "Use another computer": apps on another computer (user@host). Not built yet: the launcher answers `coming_soon`. */
export async function connectRemoteComputer(host: string): Promise<ActionResult<RemoteExecutorResult>> {
  const control = launcherControlClient();
  if (control === null) return missing;
  const result = await control.remoteExecutor(host);
  return result.ok ? { ok: true, value: result.value } : { ok: false, error: result.error, status: result.status, ...(result.code === undefined ? {} : { code: result.code }) };
}

const added = async (result: ControlResult<AddedApp>): Promise<ActionResult<AddedApp>> => {
  await Promise.all([refreshConnectors("available"), refreshConnectors("catalog")]);
  return result.ok ? { ok: true, value: result.value } : { ok: false, error: result.error, status: result.status, ...(result.code === undefined ? {} : { code: result.code }) };
};

/** Adds an app from Executor's catalog; no Bot gets it until you grant it. */
export async function addCatalogApp(entry: string, name?: string): Promise<ActionResult<AddedApp>> {
  const control = launcherControlClient();
  if (control === null) return missing;
  return added(await control.addCatalogApp(name === undefined ? { entry } : { entry, name }));
}

/** A held-back app's slug back, once the owner removed that app in Executor. */
export async function releaseHeldApp(slug: string): Promise<ActionResult<{ readonly released: string }>> {
  const control = launcherControlClient();
  if (control === null) return missing;
  const result = await control.releaseHeldApp(slug);
  await afterWrite();
  return result.ok ? { ok: true, value: result.value } : { ok: false, error: result.error, status: result.status, ...(result.code === undefined ? {} : { code: result.code }) };
}

/** The Bots a Remove took the app from (`bots`) and those left with no apps (`failed`), from its answer or its refusal's `detail`. */
export interface RemoveLost {
  readonly bots: ReadonlyArray<string>;
  readonly failed: ReadonlyArray<string>;
}

const botIds = (value: unknown, pick: (entry: unknown) => unknown = (entry) => entry): ReadonlyArray<string> =>
  Array.isArray(value) ? value.map(pick).filter((entry): entry is string => typeof entry === "string") : [];

/**
 * Removes an app from Executor (its tile's "⋯"); every Bot granted it loses it first. A refusal after
 * the Bots lost it (Executor's delete failed) still says who (`lost`).
 */
export async function removeApp(app: CatalogApp): Promise<ActionResult<RemovedApp> & { readonly lost?: RemoveLost }> {
  const control = launcherControlClient();
  if (control === null) return missing;
  const result = await control.removeApp(app.id);
  await Promise.all([afterWrite(), refreshConnectors("available"), refreshConnectors("catalog")]);
  if (result.ok) return { ok: true, value: result.value };
  const detail = result.detail;
  const lost = detail === undefined ? undefined : { bots: botIds(detail.bots), failed: botIds(detail.failed, (entry) => (entry !== null && typeof entry === "object" ? (entry as { botId?: unknown }).botId : null)) };
  return { ok: false, error: result.error, status: result.status, ...(result.code === undefined ? {} : { code: result.code }), ...(lost === undefined ? {} : { lost }) };
}

/** Adds a custom app from an MCP server URL (the launcher checks it again); no Bot gets it until you grant it. */
export async function addCustomApp(name: string, url: string): Promise<ActionResult<AddedApp>> {
  const control = launcherControlClient();
  if (control === null) return missing;
  return added(await control.addCustomApp({ name: name.trim(), url: url.trim() }));
}
