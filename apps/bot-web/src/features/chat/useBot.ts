/**
 * Which Bot a chat shows: `/bots/:slug` → the Bot's project, home thread and identity.
 *
 * A Bot is the T3 project on `<Bots root>/<slug>` with a `bot.json` (BotSpec) and a pinned home
 * thread. This resolves through the shared Bot directory (`~/lib/bots`: strict project matching,
 * the spec as the lifecycle pages last saved it, so a rename shows at once).
 *
 * A browser without a launcher token can't list Bots. Its fallback is deliberately narrow,
 * because a Bot chat is forced Supervised and shown with the Bot's identity: the one project on
 * a folder named exactly `slug` (under the Bots root, when this browser has seen it), whose
 * bot.json decodes as a BotSpec, with a pinned home thread. Anything else is "unpaired": pair
 * with the launcher to open it.
 */
import { decodeBotJson, normalizeFolder } from "@open-bots/bot-kit/bots";
import type { BotSpec } from "@open-bots/bot-kit/domain";
import type { EnvironmentId, ProjectSummary, ShellView, ThreadId, ThreadSummary } from "@open-bots/t3-adapter";
import { useEffect, useMemo, useRef, useState } from "react";

import { useActiveEnvironment, useConnectionState, useShellState } from "../../connection/hooks";
import { isPhoneCredential } from "../../connection/control";
import { botSpecState, knownBotRoots, useBotDirectory, useBotRecord } from "../../lib/bots";
import { botJsonOutcome, readBotJson } from "../../lib/bots/botJson";

export interface ChatIdentity {
  readonly name: string;
  readonly shape: string | null;
  /** Validated #rgb / #rrggbb, else null (the theme's default --bot). */
  readonly color: string | null;
  readonly description: string | null;
}

export interface ResolvedBot {
  readonly environmentId: EnvironmentId;
  readonly project: ProjectSummary;
  readonly homeThread: ThreadSummary | null;
  readonly identity: ChatIdentity;
}

/**
 * `loading` while anything that decides is unread (the listing, the shell, bot.json, or the
 * server's connection: a cached shell proves no absence). `missing` only once the server answered
 * that there is no such Bot. `unreadable`: it is there but its bot.json keeps failing to read
 * (`error`); it is retried by itself, and `retryBotJsons` tries now.
 */
export type BotResolution =
  | { readonly status: "no-server" }
  | { readonly status: "loading" }
  | { readonly status: "missing" }
  | { readonly status: "unreadable"; readonly error: string }
  /** No launcher token, and the fallback can't tell this is a Bot: pair with the launcher. */
  | { readonly status: "unpaired" }
  /** The Bot is there (folder, project, state) but its bot.json doesn't decode: `problem` names the field (B12). */
  | { readonly status: "invalid"; readonly problem: string }
  | { readonly status: "ready"; readonly bot: ResolvedBot };

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

const folderName = (workspaceRoot: string) => workspaceRoot.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) ?? "";

/** True when `workspaceRoot` is `<root>/<slug>` for one of the root spellings. */
const underRoots = (workspaceRoot: string, slug: string, roots: ReadonlyArray<string>) =>
  roots.some((root) => normalizeFolder(workspaceRoot) === `${normalizeFolder(root)}/${slug}`);

/**
 * The fallback's project for a slug: the one project on a folder named exactly `slug` (under
 * the Bots root when `roots` is known). None when there is no such folder, or more than one.
 */
export function findBotProject(shell: Pick<ShellView, "projects">, slug: string, roots: ReadonlyArray<string> | null): ProjectSummary | null {
  const matches = shell.projects.filter((project) => folderName(project.workspaceRoot) === slug && (roots === null || underRoots(project.workspaceRoot, slug, roots)));
  return matches.length === 1 ? matches[0]! : null;
}

/** The fallback's home thread: the project's pinned thread (the oldest pin); none without a pin. */
export function findHomeThread(shell: Pick<ShellView, "threads">, projectId: string): ThreadSummary | null {
  const pinned = shell.threads.filter((thread) => thread.projectId === projectId && thread.pinnedAt !== null);
  return pinned.toSorted((a, b) => (a.pinnedAt ?? "").localeCompare(b.pinnedAt ?? ""))[0] ?? null;
}

/** A Bot's chat identity from its decoded spec. */
export function identityOf(spec: BotSpec): ChatIdentity {
  return { name: spec.name, shape: spec.avatar.shape, color: HEX_COLOR.test(spec.avatar.color) ? spec.avatar.color : null, description: spec.description || null };
}

/** Two flat objects (an identity: strings, booleans, null) with the same fields. */
function shallowSame(a: object, b: object): boolean {
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => left[key] === right[key]);
}

/**
 * The same identity object while what it shows stays the same. A Bot's record changes whenever
 * its home thread's shell row does (every run start and end), and every memoized chat row takes
 * the identity: a new but equal object would re-render the whole transcript.
 */
function useSameIdentity<T extends object | null>(identity: T): T {
  const kept = useRef(identity);
  if (identity !== kept.current && !(identity !== null && kept.current !== null && shallowSame(identity, kept.current))) kept.current = identity;
  return kept.current;
}

/** The identity bot.json gives, when it decodes as a BotSpec (else null: not a Bot). */
export function identityFromBotJson(raw: string | null): ChatIdentity | null {
  const { spec } = decodeBotJson(raw);
  return spec ? identityOf(spec) : null;
}

/** bot.json by folder; shown at once on revisit, then re-read (names and colors change). */
const identityCache = new Map<string, string | null>();

/**
 * bot.json of a project folder: `raw` null when the folder has none (not a Bot). Read once the
 * server's connection is up (a read before that fails without asking), re-read on mount, when the
 * tab regains focus, when the connection comes back and when `revision` (the project's updatedAt)
 * changes, so edits show. A failed read keeps what was shown, or stays loading: never "none".
 */
export function useBotJson(environmentId: EnvironmentId | null, workspaceRoot: string | null, revision?: string | null): { readonly loaded: boolean; readonly raw: string | null } {
  const key = environmentId && workspaceRoot ? `${environmentId}\u0000${workspaceRoot}` : null;
  const [state, setState] = useState<{ key: string | null; raw: string | null; loaded: boolean }>(() =>
    key && identityCache.has(key) ? { key, raw: identityCache.get(key) ?? null, loaded: true } : { key, raw: null, loaded: false },
  );
  const [focusCount, setFocusCount] = useState(0);
  const connected = useConnectionState(environmentId)?.ready === true || isPhoneCredential();
  useEffect(() => {
    const onFocus = () => setFocusCount((count) => count + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);
  useEffect(() => {
    if (!key || !environmentId || !workspaceRoot) return;
    if (identityCache.has(key)) setState({ key, raw: identityCache.get(key) ?? null, loaded: true });
    if (!connected) return; // read when the connection is up (this effect runs again then)
    let cancelled = false;
    void readBotJson({ environmentId, workspaceRoot }).then((result) => {
      const outcome = botJsonOutcome(result);
      if (outcome.kind === "failed") return; // keep what was shown, or stay loading: read again on focus or a reconnect
      const raw = outcome.kind === "found" ? outcome.contents : null;
      identityCache.set(key, raw);
      if (!cancelled) setState({ key, raw, loaded: true });
    });
    return () => {
      cancelled = true;
    };
  }, [key, environmentId, workspaceRoot, revision, focusCount, connected]);
  return state.key === key ? { loaded: state.loaded, raw: state.raw } : { loaded: false, raw: null };
}

/** The directory can answer (it lists Bots); otherwise the narrow fallback runs. */
const directoryAnswers = (status: string) => status !== "no-control" && status !== "error";

export function useBotBySlug(slug: string): BotResolution {
  const { directory, record } = useBotRecord(slug);
  const viaDirectory = directoryAnswers(directory.status);
  const environment = useActiveEnvironment();
  const environmentId = environment?.environmentId ?? null;
  // Only the fallback reads the shell: subscribed to it, a chat page re-rendered whenever any chat anywhere changed.
  const shell = useShellState(viaDirectory ? null : environmentId);
  // Every hook runs on every render (whichever source answers), so the order never changes.
  const roots = useMemo(() => (viaDirectory ? null : knownBotRoots(environmentId)), [viaDirectory, environmentId]);
  const project = useMemo(() => (shell && !viaDirectory ? findBotProject(shell, slug, roots) : null), [shell, slug, viaDirectory, roots]);
  const homeThread = useMemo(() => (shell && project ? findHomeThread(shell, project.id) : null), [shell, project]);
  const botJson = useBotJson(environmentId, project?.workspaceRoot ?? null, project?.updatedAt ?? null);
  const fallbackIdentity = useSameIdentity(useMemo(() => identityFromBotJson(botJson.raw), [botJson.raw]));
  const recordIdentity = useSameIdentity(useMemo(() => (record?.spec ? identityOf(record.spec) : null), [record]));

  if (viaDirectory) {
    if (directory.status === "no-server" || directory.environmentId === null) return { status: "no-server" };
    // Not in the listing, or no project in the shell: gone only once both are read and the shell is the server's, not a cache.
    if (record === null || record.project === null) return directory.status === "ready" && directory.confirmed ? { status: "missing" } : { status: "loading" };
    const spec = botSpecState(directory, record);
    if (spec.status === "invalid") return { status: "invalid", problem: spec.problem };
    if (spec.status === "reading") return { status: "loading" };
    if (spec.status === "failed") return { status: "unreadable", error: spec.error };
    // The server says the folder has no bot.json: not a Bot.
    if (spec.status === "none" || recordIdentity === null) return { status: "missing" };
    return { status: "ready", bot: { environmentId: directory.environmentId, project: record.project, homeThread: record.homeThread, identity: recordIdentity } };
  }
  if (environmentId === null) return { status: "no-server" };
  if (!shell?.loaded) return { status: "loading" };
  if (project === null) return { status: "unpaired" };
  if (!botJson.loaded) return { status: "loading" };
  // Not provably a Bot (no valid bot.json, no pinned home): never shown or forced Supervised as one.
  if (fallbackIdentity === null || homeThread === null) return { status: "unpaired" };
  return { status: "ready", bot: { environmentId, project, homeThread, identity: fallbackIdentity } };
}

/** The identity to show for a raw thread: its project's Bot when it has one. */
/**
 * Who a raw thread belongs to. `slug`: the Bot whose project holds it, when the directory knows it
 * (the thread route sends a Bot's chat to the Bot's own page, where its handoff ledger is read).
 */
export function useThreadIdentity(environmentId: EnvironmentId | null, threadId: ThreadId | null): ChatIdentity & { readonly isBot: boolean; readonly found: boolean | null; readonly slug: string | null } {
  const shell = useShellState(environmentId);
  const directory = useBotDirectory();
  const thread = shell?.threads.find((candidate) => candidate.id === threadId) ?? shell?.archivedThreads.find((candidate) => candidate.id === threadId) ?? null;
  const project = thread ? (shell?.projects.find((candidate) => candidate.id === thread.projectId) ?? null) : null;
  const record = project ? (directory.records.find((candidate) => candidate.project?.id === project.id && candidate.spec !== null) ?? null) : null;
  const viaDirectory = directoryAnswers(directory.status) && directory.environmentId === environmentId;
  // Without the directory, only a folder under the known Bots root (when known) with a valid bot.json.
  const roots = viaDirectory ? null : knownBotRoots(environmentId);
  const candidate = !viaDirectory && project && (roots === null || underRoots(project.workspaceRoot, folderName(project.workspaceRoot), roots)) ? project : null;
  const botJson = useBotJson(environmentId, candidate?.workspaceRoot ?? null, candidate?.updatedAt ?? null);
  const fallbackIdentity = useMemo(() => (viaDirectory ? null : identityFromBotJson(botJson.raw)), [viaDirectory, botJson.raw]);
  const fallback = project?.title ?? thread?.title ?? "Agent";
  const isBot = viaDirectory ? record !== null : fallbackIdentity !== null;
  // null while the shell loads; false once it has loaded without this thread.
  const found = shell?.loaded ? thread !== null : null;
  return useSameIdentity(
    useMemo(
      () => ({ ...(record?.spec ? identityOf(record.spec) : (fallbackIdentity ?? { name: fallback, shape: null, color: null, description: null })), isBot, found, slug: record?.slug ?? null }),
      [record, fallbackIdentity, fallback, isBot, found],
    ),
  );
}
