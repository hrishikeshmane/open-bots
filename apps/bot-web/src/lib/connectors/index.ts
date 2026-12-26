/**
 * `~/lib/connectors`: connectors (apps through Executor) for every feature: the Connect apps page,
 * a Bot's Apps editor and details section, the account row, the create flow and the chat. All
 * of it goes through the launcher's control API (`@open-bots/bot-kit/control`): bot-web never
 * talks to Executor and never sees its key.
 *
 * Read (cached per active launcher, shared by every component; `refreshConnectors()` re-reads; a
 * key with a beat has one beat however many components read it, and an equal answer re-renders nothing)
 *   useExecutor()               Executor status (configured, reachable, key file, protection…), live
 *                               from the launcher's stream (an older launcher: every 30 s)
 *   useConnectorCatalog()       grantable apps: requirements, linked accounts, classed tools
 *   useConnectorsOverview()     every Bot's grant (Connect apps' "which Bots use each"), live from the stream
 *   useBotConnectors(slug)      one Bot's allowlist and manifest, live from the stream
 *   useBotConnectorCatalog(slug) the Bot's manifest as the chat's ConnectorCatalog (or null)
 *   useBotAudit(slug, limit)    the Bot's connector audit, newest first
 *   useBotAccess(slug)          the Bot's "Can access" line (bot-kit botAccess), or null
 *   revealAppsSection(nav, s)   opens Bot settings › Apps (a "Can access" tap)
 *
 * Write (each refreshes what it changed; every action returns { ok, value | error })
 *   saveBotGrants(slug, drafts)  apply a grant end to end (launcher: allowlist, rules bundle,
 *                                .mcp.json, managed rules); an empty grant revokes all
 *   revokeBotGrants(slug)        revoke every app of the Bot
 *   startSignIn(app, req, opts)  sign in inside OpenBots (a popup to the service, back to /apps/callback;
 *                                a key form; the sign-in key card), then the connection on the launcher's stream as the fallback
 *   completeSignIn(url)          the return page's URL → the account; submitSignIn(…) a key
 *   saveSignInKey / removeSignInKey / useSignInKeys   the owner's Google / Microsoft sign-in key
 *   renameAccount(id, label), disconnectAccount(app, req, account)
 *   useAppsLive()                the launcher's live feed (one stream per tab): the catalog re-reads on a change
 *   turnOnApps()                 set apps up: the launcher installs and starts Executor (then poll useExecutor)
 *   ensureAppsOn()               the first Connect or Add: apps on already, or set up now (one tap)
 *   connectRemoteComputer(host)  "Use another computer" (user@host): coming soon
 *   addCatalogApp(entry)         add an app from Executor's catalog (useAvailableApps lists it)
 *   addCustomApp(name, url, o)   add your own API: an OpenAPI spec or an MCP server, with its key if it needs one
 *   handOverDraftEdit(slug, edit) a card's text edited in place, handed to the launcher before its Allow
 *   dropDraftEdit(slug, edit)     …and dropped again when that Allow failed
 *   Neither add grants anything: a Bot gets an app only from its Apps page or a chat's card.
 */
import { connectorCatalogFromManifest, type ConnectorCatalog } from "@open-bots/bot-kit/chat";
import { APPS_PORT_LINE, botAccessFromOverview, draftFromAllowlist, toAllowlist, type BotAccess, type GrantDraft } from "@open-bots/bot-kit/connectors";
import type {
  AddedApp,
  AddedCustomApp,
  CustomApiKind,
  RemovedApp,
  AvailableApps,
  CatalogApp,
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
  SignInDone,
  SignInKey,
  SignInStart,
} from "@open-bots/bot-kit/control";
import { useEffect, useMemo, useSyncExternalStore } from "react";

import { launcherControlClient, readLauncherControl, useLauncherControl } from "../../connection/control";
import { launcherFetch, onLauncherBack } from "../../connection/launcherGate";
import { wantPlace } from "../../connection/launcherPlaces";
import { followTopic } from "../../connection/launcherEvents";

export type Loadable<A> =
  | { readonly status: "no-control" }
  | { readonly status: "loading"; readonly value: A | null }
  | { readonly status: "ready"; readonly value: A; readonly at: number }
  | { readonly status: "error"; readonly value: A | null; readonly error: string; readonly httpStatus: number };

export type ActionResult<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly error: string; readonly status: number; readonly code?: string; readonly reason?: string };

interface Entry {
  state: Loadable<unknown>;
  inflight: Promise<void> | null;
  /** The launcher (url + token) this entry was loaded from. */
  owner: string | null;
  /** The last answer's JSON: an equal one keeps `state` (and every reader) as it is. */
  json: string | null;
  /** When the value was last confirmed (the staleness check), equal answers included. */
  loadedAt: number;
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
    current = { state: { status: "loading", value: null }, inflight: null, owner: null, json: null, loadedAt: 0 };
    entries.set(key, current);
  }
  return current;
}

/** An answer into the entry: readers hear of it only when it differs from what they have. */
function settle<A>(current: Entry, result: ControlResult<A>, previous: A | null) {
  current.loadedAt = Date.now();
  const json = JSON.stringify(result);
  if (json === current.json && current.state.status !== "loading" && current.state.status !== "no-control") return;
  current.json = json;
  current.state = result.ok ? { status: "ready", value: result.value, at: current.loadedAt } : { status: "error", value: previous, error: result.error, httpStatus: result.status };
  emit();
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
    settle(current, result, previous);
  });
  current.inflight = promise.finally(() => {
    if (current.inflight === promise || current.owner === owner) current.inflight = null;
  });
  return current.inflight;
}

const STALE_MS = 20_000;

const NO_CONTROL: Loadable<never> = { status: "no-control" };
const LOADING: Loadable<never> = { status: "loading", value: null };

/** One beat per key and launcher while any component reads it (16 read Executor's status). */
const beats = new Map<string, { readers: number; readonly stop: () => void }>();

function joinBeat(id: string, start: () => () => void): () => void {
  let beat = beats.get(id);
  if (beat === undefined) beats.set(id, (beat = { readers: 0, stop: start() }));
  beat.readers += 1;
  return () => {
    beat.readers -= 1;
    if (beat.readers > 0) return;
    beat.stop();
    beats.delete(id);
  };
}

/** Re-reads `key` every `refreshMs`, or follows `topic` on the launcher's stream when it can watch it (`onChange`: it said something new). */
function startBeat<A>(key: string, control: ReturnType<typeof useLauncherControl>, owner: string | null, fetch: (client: ControlClient) => Promise<ControlResult<A>>, refreshMs: number, topic: string | undefined, onChange: (() => void) | undefined): () => void {
  let timer: ReturnType<typeof setInterval> | null = null;
  const poll = () => {
    timer ??= setInterval(() => void load(key, launcherControlClient(control), owner, fetch), refreshMs);
  };
  const follow =
    topic === undefined
      ? null
      : followTopic(
          topic,
          (result) => {
            const current = entry(key);
            if (current.owner !== owner) return;
            const before = "value" in current.state ? (current.state.value as A | null) : null;
            settle(current, result as ControlResult<A>, before);
            if (before !== null && result.ok && JSON.stringify(result.value) !== JSON.stringify(before)) onChange?.();
          },
          poll,
          control,
        );
  if (follow === null) poll();
  return () => {
    follow?.stop();
    if (timer !== null) clearInterval(timer);
  };
}

/**
 * A cached control-API read for the active launcher, loaded on mount and when stale. The store's
 * snapshot is the entry's state object itself (replaced on every change, stable otherwise), so a
 * change re-renders without any memo the compiler could cache.
 */
function useResource<A>(key: string | null, fetch: (client: ControlClient) => Promise<ControlResult<A>>, { refreshMs, staleMs = STALE_MS, topic, onChange }: { readonly refreshMs?: number; readonly staleMs?: number; readonly topic?: string; readonly onChange?: () => void } = {}): Loadable<A> {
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
    const stale = current.owner !== owner || current.state.status !== "ready" || Date.now() - current.loadedAt > staleMs;
    if (stale) void load(key, launcherControlClient(control), owner, fetch);
    if (refreshMs === undefined) return;
    return joinBeat(`${key}\n${owner}`, () => startBeat(key, control, owner, fetch, refreshMs, topic, onChange));
    // fetch is a stable function of key for every caller.
  }, [key, owner, refreshMs]);
  return state as Loadable<A>;
}

// What failed comes back with the launcher: a resource with no beat of its own would keep its error.
onLauncherBack(() => {
  const control = readLauncherControl();
  if (listeners.size === 0 || control === null) return;
  for (const [key, current] of entries) {
    const fetcher = fetchers.get(key);
    if (current.state.status === "error" && current.state.httpStatus === 0 && fetcher !== undefined) void load(key, launcherControlClient(control), ownerOf(control), fetcher);
  }
});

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
  return useResource("executor", keyed("executor", (client) => client.executor()), { refreshMs: 30_000, topic: "/v1/executor" });
}

/** Executor's own catalog of apps to add (Connect apps' "Add an app"). */
export function useAvailableApps(enabled = true): Loadable<AvailableApps> {
  // The whole feed (~1,800 apps): read once a few minutes; the live feed re-reads it after a change.
  return useResource(enabled ? "available" : null, keyed("available", (client) => client.availableApps()), { staleMs: 5 * 60_000 });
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

/**
 * A grant is often changed on another screen (given on the computer, asked for on the phone): it is
 * followed on the launcher's stream (an older launcher: read each minute), and an app given there
 * was likely connected there too, so the apps are read again with it.
 */
const GRANTS_MS = 60_000;
const appsChanged = () => void refreshConnectors("catalog");

export function useConnectorsOverview(): Loadable<ConnectorsOverview> {
  return useResource("overview", keyed("overview", (client) => client.connectorsOverview()), { refreshMs: GRANTS_MS, topic: "/v1/connectors", onChange: appsChanged });
}

export function useBotConnectors(slug: string | null): Loadable<ConnectorsState> {
  const key = slug === null ? null : `bot:${slug}`;
  return useResource(key, key === null ? () => Promise.reject(new Error("no slug")) : keyed(key, (client) => client.connectors(slug!)), slug === null ? {} : { refreshMs: GRANTS_MS, topic: `/v1/connectors/${encodeURIComponent(slug)}`, onChange: appsChanged });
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
 * The Bot's "Can access" line (bot-kit `botAccess`: "Can access: Gmail (reads freely; can change and
 * send)", "No apps", "Apps paused: sandbox off") from the launcher's overview and Executor's
 * catalog, shared by every surface that shows the Bot; null until the overview is known.
 */
export function useBotAccess(slug: string | null): BotAccess | null {
  const overview = useConnectorsOverview();
  const catalog = useConnectorCatalog();
  const value = "value" in overview ? overview.value : null;
  const apps = "value" in catalog ? (catalog.value?.apps ?? null) : null;
  return useMemo(() => (slug === null || value === null ? null : botAccessFromOverview(value, slug, apps)), [slug, value, apps]);
}

/** Bot settings › Apps: what tapping a "Can access" line does. */
export function revealAppsSection(navigate: OpenBotSettings, slug: string): void {
  revealDetailsSection(navigate, slug, "connectors.apps");
}

/** A router `navigate` (TanStack's), as far as opening Bot settings needs it. */
export type OpenBotSettings = (options: { readonly to: "/bots/$slug/edit"; readonly params: { readonly slug: string }; readonly search: { readonly section: string }; readonly replace?: boolean }) => unknown;

/** The Bot panel's old section ids (before shell design §5), as Bot settings pages. */
const SETTINGS_PAGE_OF: Readonly<Record<string, string>> = {
  "details.identity": "profile",
  "details.rules": "rules",
  "connectors.apps": "apps",
  "details.overview": "usage",
  "details.routines": "routines",
  "details.memory": "memory",
  "files.section": "files",
  "details.chats": "chats",
};

/** The Bot settings page a section id names ("details.rules" → "rules"; a page id stays). */
export const botSettingsPageOf = (sectionId: string): string => SETTINGS_PAGE_OF[sectionId] ?? sectionId;

/**
 * Opens "{Name} settings" (the route modal over the Bot's chat) at one of its pages: what the panel's
 * safety foot, its Needs you row and the profile's "Asks first" line do. `sectionId` is a page
 * ("rules", "apps"…) or a panel section's old id ("details.rules", "connectors.apps"). Already in the
 * modal, the page replaces the entry (one visit, one history entry; Back closes it).
 */
export function revealDetailsSection(navigate: OpenBotSettings, slug: string, sectionId: string, options: { readonly replace?: boolean } = {}): void {
  void navigate({ to: "/bots/$slug/edit", params: { slug }, search: { section: botSettingsPageOf(sectionId) }, ...(options.replace ? { replace: true } : {}) });
}

// ---- writes --------------------------------------------------------------------------------

const missing = { ok: false, status: 0, error: "Connect this browser again with a new link." } as const;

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

/** An app's tools turned off for every Bot (Executor tool names; empty turns them all back on). Its Bots are regenerated. */
export async function setAppToolsOff(slug: string, off: ReadonlyArray<string>): Promise<ActionResult<{ readonly refreshed: ReadonlyArray<string>; readonly failed: ReadonlyArray<{ readonly botId: string; readonly error: string }> }>> {
  const control = launcherControlClient();
  if (control === null) return missing;
  const result = await control.setToolsOff(slug, off);
  await afterWrite();
  return result.ok ? { ok: true, value: result.value } : failure(result, "Turn tools off");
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

/**
 * A send's or a write's text edited in place (research 25 §5 row 7): handed to the launcher BEFORE
 * the card's Allow, bound to the Bot, the tool and the call's original arguments. The Bot's
 * connectors adapter sends the owner's text when exactly that call arrives, once.
 */
export async function handOverDraftEdit(slug: string, edit: { readonly tool: string; readonly input: Readonly<Record<string, unknown>>; readonly fields: Readonly<Record<string, string>> }): Promise<ActionResult<{ readonly expiresAt: string }>> {
  const control = launcherControlClient();
  if (control === null) return missing;
  const result = await control.handOverDraftEdit(slug, edit);
  return result.ok ? { ok: true, value: { expiresAt: result.value.expiresAt } } : { ok: false, error: result.error, status: result.status, ...(result.code === undefined ? {} : { code: result.code }) };
}

/** Drops a handed-over edit (its Allow failed): the next identical call goes as the Bot wrote it. */
export async function dropDraftEdit(slug: string, edit: { readonly tool: string; readonly input: Readonly<Record<string, unknown>> }): Promise<void> {
  await launcherControlClient()?.dropDraftEdit(slug, edit);
}

/** Revokes every app of a Bot (one click: new sessions get none; a running one is refused at once). */
export async function revokeBotGrants(slug: string): Promise<ActionResult<RevokeResult>> {
  const control = launcherControlClient();
  if (control === null) return missing;
  const result = await control.removeConnectors(slug);
  await afterWrite(slug);
  return result.ok ? { ok: true, value: result.value } : { ok: false, error: result.error, status: result.status };
}

/** Executor's own words of the last refusals (Settings › Advanced › Diagnostics, "Copy details"); never on the page itself. */
const rawErrors: Array<{ readonly at: string; readonly what: string; readonly code: string | undefined; readonly raw: string }> = [];
const rawListeners = new Set<() => void>();
export function recordRawError(what: string, result: { readonly code?: string | undefined; readonly error: string; readonly detail?: Readonly<Record<string, unknown>> | undefined }): string {
  const raw = typeof result.detail?.raw === "string" ? result.detail.raw : result.error;
  rawErrors.unshift({ at: new Date().toISOString(), what, code: result.code, raw });
  rawErrors.splice(20);
  for (const listener of rawListeners) listener();
  return `${what}: ${result.code ?? "error"}: ${raw}`;
}
let rawSnapshot: ReadonlyArray<(typeof rawErrors)[number]> = [];
export function useRawErrors(): ReadonlyArray<(typeof rawErrors)[number]> {
  return useSyncExternalStore(
    (listener) => {
      const wrapped = () => {
        rawSnapshot = [...rawErrors];
        listener();
      };
      rawListeners.add(wrapped);
      return () => rawListeners.delete(wrapped);
    },
    () => rawSnapshot,
  );
}

const failure = <A,>(result: Extract<ControlResult<A>, { ok: false }>, what: string): ActionResult<never> & { readonly raw?: string } => {
  const raw = result.code === undefined || result.code === "unreachable" ? undefined : recordRawError(what, result);
  return { ok: false, error: result.error, status: result.status, ...(result.code === undefined ? {} : { code: result.code }), ...(raw === undefined ? {} : { raw }) };
};

/**
 * Starts signing in to one app requirement (apps-v2 §2): the launcher answers `redirect` (open the
 * service's page; it returns to /apps/callback on this origin), `completed`, `fields` (the key
 * form) or `client-required` (the sign-in key card). `account`: sign that account in again.
 */
export async function startSignIn(app: Pick<CatalogApp, "id" | "name">, requirement: string, options: { readonly method?: string; readonly account?: string } = {}): Promise<ActionResult<SignInStart> & { readonly raw?: string }> {
  const control = launcherControlClient();
  if (control === null) return missing;
  const result = await control.signIn({ app: app.id, requirement, ...options, origin: window.location.origin });
  if (result.ok && result.value.kind === "completed") void afterWrite().catch(() => undefined);
  return result.ok ? { ok: true, value: result.value } : failure(result, `Sign in to ${app.name}`);
}

/** The return page: its own URL to the launcher, which finishes the sign-in. */
export async function completeSignIn(callbackUrl: string): Promise<ActionResult<SignInDone> & { readonly raw?: string; readonly detail?: Readonly<Record<string, unknown>> }> {
  const control = launcherControlClient();
  if (control === null) return missing;
  const result = await control.completeSignIn(callbackUrl);
  if (result.ok) void afterWrite().catch(() => undefined);
  return result.ok ? { ok: true, value: result.value } : { ...failure(result, "Finish signing in"), ...(result.detail === undefined ? {} : { detail: result.detail }) };
}

/** A key or credentials (checked with the service first, unless `check: false`: Connect anyway). */
export async function submitSignIn(input: { readonly appName: string; readonly connection: string; readonly method: string; readonly fields: Readonly<Record<string, string>>; readonly check?: boolean }): Promise<ActionResult<SignInDone> & { readonly raw?: string }> {
  const control = launcherControlClient();
  if (control === null) return missing;
  const result = await control.submitSignIn({ connection: input.connection, method: input.method, fields: input.fields, ...(input.check === false ? { check: false } : {}) });
  if (result.ok) await afterWrite();
  return result.ok ? { ok: true, value: result.value } : failure(result, `Connect ${input.appName}`);
}

export function useSignInKeys(): Loadable<{ readonly keys: ReadonlyArray<SignInKey> }> {
  return useResource("sign-in-keys", keyed("sign-in-keys", (client) => client.signInKeys()));
}

export async function saveSignInKey(family: "google" | "microsoft", clientId: string, clientSecret: string): Promise<ActionResult<{ readonly keys: ReadonlyArray<SignInKey> }>> {
  const control = launcherControlClient();
  if (control === null) return missing;
  const result = await control.saveSignInKey(family, { clientId: clientId.trim(), clientSecret: clientSecret.trim() });
  await refreshConnectors("sign-in-keys");
  return result.ok ? { ok: true, value: result.value } : failure(result, "Save the sign-in key");
}

export async function removeSignInKey(family: "google" | "microsoft"): Promise<ActionResult<{ readonly keys: ReadonlyArray<SignInKey> }>> {
  const control = launcherControlClient();
  if (control === null) return missing;
  const result = await control.removeSignInKey(family);
  await refreshConnectors("sign-in-keys");
  return result.ok ? { ok: true, value: result.value } : failure(result, "Remove the sign-in key");
}

export async function renameAccount(id: string, label: string): Promise<ActionResult<{ readonly account: { readonly id: string; readonly label: string } }>> {
  const control = launcherControlClient();
  if (control === null) return missing;
  const result = await control.renameAccount(id, label.trim());
  await refreshConnectors("catalog");
  return result.ok ? { ok: true, value: result.value } : failure(result, "Rename the account");
}

// ---- the live feed (GET /v1/executor/live: SSE, read with the bearer) --------------------

let liveUsers = 0;
let liveAbort: AbortController | null = null;
let liveRefresh: ReturnType<typeof setTimeout> | null = null;

/** Asked for while something reads the feed (connection/launcherPlaces.ts). */
let livePlace: (() => void) | null = null;
let liveLook: ReturnType<typeof setInterval> | null = null;
const LOOK_MS = 60_000;
const lookAgain = () => (void refreshConnectors("catalog"), void refreshConnectors("available"));

function closeLive() {
  liveAbort?.abort();
  liveAbort = null;
}

function openLive() {
  const control = readLauncherControl();
  if (control === null) return;
  const abort = new AbortController();
  liveAbort = abort;
  let retry = 1_000;
  const run = async () => {
    while (!abort.signal.aborted) {
      try {
        const response = await launcherFetch(control)(`${control.url.replace(/\/+$/, "")}/v1/executor/live`, { headers: { authorization: `Bearer ${control.token}`, accept: "text/event-stream" }, signal: abort.signal });
        if (!response.ok || response.body === null) throw new Error(`live ${response.status}`);
        retry = 1_000;
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += value;
          let at: number;
          while ((at = buffer.indexOf("\n\n")) !== -1) {
            const block = buffer.slice(0, at);
            buffer = buffer.slice(at + 2);
            if (/^event: (apps|change)$/m.test(block)) {
              if (liveRefresh !== null) clearTimeout(liveRefresh);
              // Several frames in a burst (an add, then its sign-in) read the catalog once.
              liveRefresh = setTimeout(() => {
                liveRefresh = null;
                void refreshConnectors("catalog");
                void refreshConnectors("available");
              }, 250);
            }
          }
        }
      } catch {
        // offline, the launcher restarting: try again below
      }
      if (abort.signal.aborted) return;
      await new Promise((resolve) => setTimeout(resolve, retry));
      retry = Math.min(retry * 2, 30_000);
    }
  };
  void run();
}

/** The feed is open while this tab has a place for it; a tab that is seen without one looks once a minute. */
function followLive() {
  const control = readLauncherControl();
  if (control === null) return;
  let away = false;
  livePlace = wantPlace(control, (state) => {
    closeLive();
    if (liveLook !== null) clearInterval(liveLook);
    liveLook = null;
    if (state === "away" || state === "stored") away = true;
    if (state !== "held" && state !== "none") return;
    // What changed while nobody listened.
    if (away) lookAgain();
    away = false;
    if (state === "held") openLive();
    else liveLook = setInterval(lookAgain, LOOK_MS);
  }, { extra: true });
}

/** One more reader of the launcher's live feed (one stream per tab, shared); the returned function lets go. */
export function holdAppsLive(): () => void {
  liveUsers += 1;
  if (liveUsers === 1) followLive();
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    liveUsers -= 1;
    if (liveUsers === 0) {
      livePlace?.();
      livePlace = null;
      if (liveLook !== null) clearInterval(liveLook);
      liveLook = null;
      closeLive();
    }
  };
}

/** Keeps the launcher's live feed open while mounted (one stream per tab, shared). */
export function useAppsLive(): void {
  const control = useLauncherControl();
  const owner = ownerOf(control);
  useEffect(() => (owner === null ? undefined : holdAppsLive()), [owner]);
}

/** A sign-in finished (its connection is no longer pending): the catalog and the Bots it unlocked, read again. */
export const connectionSettled = (): Promise<void> => afterWrite().catch(() => undefined);

/**
 * Cancels a sign-in: `cancelled` (nothing is saved, or what it saved is removed again), `connected` (it finished and
 * can't be undone), or `failed` (nobody could be told: it may still finish). `keep`: a finished one stays.
 */
export async function cancelConnect(id: string, options: { readonly keep?: boolean } = {}): Promise<{ readonly state: "cancelled" | "failed" } | { readonly state: "connected"; readonly account: { readonly id: string; readonly label: string } | null }> {
  const result = await launcherControlClient()?.cancelConnection(id, options);
  if (!result?.ok) return { state: "failed" };
  void connectionSettled();
  return result.value.state === "completed" ? { state: "connected", account: result.value.account ?? null } : { state: "cancelled" };
}

export async function disconnectAccount(app: CatalogApp, requirement: string, account: string): Promise<ActionResult<DisconnectResult>> {
  const control = launcherControlClient();
  if (control === null) return missing;
  const scope = app.requirements.find((req) => req.name === requirement)?.scope ?? "user";
  const result = await control.disconnectAccount({ app: app.id, requirement, account, scope });
  await afterWrite();
  return result.ok ? { ok: true, value: result.value } : { ok: false, error: result.error, status: result.status };
}

/**
 * Sets apps up and starts Executor (POST /v1/executor/turn-on: `executor setup` + `start` in the
 * background). The launcher already does this as it starts; this is Turn on for apps the owner
 * turned off, Start apps, Try again, a chat card's Start apps or Turn on, Connect apps restarting a managed
 * Executor that is down, and a first Connect or Add before the launcher's start finished. Resolves
 * once it is no longer starting (on, or failed with its reason), re-reading the status every 1 s.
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
    // Through the shared cache, so the page's "Getting apps ready… N%" moves with it.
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
  if (state.state !== "failed") return { ok: true, value: state };
  const error = state.reason === "host" || state.reason === "install" ? "Apps couldn't be set up on this computer." : state.reason === "port" ? APPS_PORT_LINE : "Apps didn't start. Try again.";
  return { ok: false, error, status: 0, code: `setup_${state.reason ?? "start"}` };
}

/**
 * One tap (2026-10-20): what the first Connect or Add calls before it goes on. Apps already
 * answering: at once. Otherwise the launcher sets them up in the background (the dialog shows
 * "Getting apps ready… N%" from `useExecutor`) and this resolves once they answer, or with why not.
 */
export async function ensureAppsOn(): Promise<ActionResult<null>> {
  const result = await appsOnNow();
  return result.ok ? { ok: true, value: null } : result;
}

/** `ensureAppsOn`, saying whether apps had to be set up just now (true: no click is left to open a window with). */
export async function appsOnNow(): Promise<ActionResult<boolean>> {
  const control = launcherControlClient();
  if (control === null) return missing;
  const status = await control.executor();
  if (status.ok && status.value.configured && status.value.reachable) return { ok: true, value: false };
  const result = await turnOnApps();
  return result.ok ? { ok: true, value: true } : result;
}

/** "Use another computer": apps on another computer (user@host). Not built yet: the launcher answers `coming_soon`. */
export async function connectRemoteComputer(host: string): Promise<ActionResult<RemoteExecutorResult>> {
  const control = launcherControlClient();
  if (control === null) return missing;
  const result = await control.remoteExecutor(host);
  return result.ok ? { ok: true, value: result.value } : { ok: false, error: result.error, status: result.status, ...(result.code === undefined ? {} : { code: result.code }) };
}

const added = async <A extends AddedApp,>(result: ControlResult<A>): Promise<ActionResult<A>> => {
  await Promise.all([refreshConnectors("available"), refreshConnectors("catalog")]);
  return result.ok
    ? { ok: true, value: result.value }
    : { ok: false, error: result.error, status: result.status, ...(result.code === undefined ? {} : { code: result.code }), ...(result.reason === undefined ? {} : { reason: result.reason }) };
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

/**
 * Adds your own API: an OpenAPI spec or an MCP server by its address (the launcher checks it
 * again), with its key if it needs one. The key goes to the apps vault on the computer and is sent
 * only when given; no Bot gets the app until you grant it.
 */
export async function addCustomApp(name: string, url: string, options: { readonly kind?: CustomApiKind; readonly key?: string; readonly keyHost?: string } = {}): Promise<ActionResult<AddedCustomApp>> {
  const control = launcherControlClient();
  if (control === null) return missing;
  const key = options.key?.trim() ?? "";
  return added(await control.addCustomApp({ name: name.trim(), url: url.trim(), ...(options.kind === undefined ? {} : { kind: options.kind }), ...(key === "" ? {} : { key }), ...(options.keyHost === undefined ? {} : { keyHost: options.keyHost }) }));
}
