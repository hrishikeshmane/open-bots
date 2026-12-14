/**
 * The Bot directory: one record per Bot, joined from three sources.
 *
 *   T3's shell          projects (one per Bot folder) and threads (the pinned home thread)
 *   the Bot folder      bot.json (BotSpec), read through T3
 *   the control API     BotState (placement, refs, routine bindings), `GET /v1/bots`
 *
 * A Bot is the T3 project on its folder `<root>/<slug>` (the launcher's Bot root). A project is
 * only ever matched by that exact folder (or by the folder its BotState names, when that is under
 * the root): never by a folder name alone, so deleting a Bot can't take a project elsewhere with
 * it. Its BotState may be missing (made by a script): the record then still has a slug, a folder
 * and a URL, with default placement.
 */
import type { ProjectSummary, ThreadSummary } from "@open-bots/t3-adapter/types";

import * as Result from "effect/Result";

import {
  clipToLength,
  decodeBotSpecIssues,
  decodeBotState,
  formatSpecPath,
  integrityOf,
  type BotSpec,
  type BotState,
  type SpecIssue,
} from "../domain/index.ts";
import { botKey, type Attention, type RosterEntry } from "../roster/index.ts";
import { asciiSkeleton, stripHiddenChars } from "./hidden.ts";

export interface BotRecord {
  readonly slug: string;
  readonly workspaceRoot: string;
  readonly project: ProjectSummary | null;
  readonly homeThread: ThreadSummary | null;
  readonly spec: BotSpec | null;
  /** Why bot.json could not be read, or null. */
  readonly specProblem: string | null;
  /** Digest of bot.json as read now (null when unread), compared with BotState.generated. */
  readonly botJsonIntegrity: string | null;
  readonly state: BotState | null;
  /** Why the stored state could not be read, or null. */
  readonly stateProblem: string | null;
  /** The stored state's revision (the control API's ETag), for If-Match on the next write. */
  readonly stateRevision: string | null;
}

export interface DirectoryListing {
  readonly root: string;
  /** Other spellings of the same root (a symlinked home), when the launcher reports them. */
  readonly roots?: ReadonlyArray<string>;
  readonly bots: ReadonlyArray<{
    readonly botId: string;
    readonly folder: boolean;
    readonly state: unknown;
    readonly problem: string | null;
    readonly revision?: string | null;
    /** The Bot's delete started (the launcher's listing says so while its folder is still there). */
    readonly deleting?: boolean;
  }>;
}

const message = (error: unknown) => (error instanceof Error ? error.message.split("\n")[0]!.slice(0, 300) : String(error));

// ---- caches -----------------------------------------------------------------------------------
// A join runs on every shell change (any thread anywhere), for every Bot: the work that only
// depends on its input (a folder's spelling, a stored state, a bot.json text) is done once per
// distinct input (QA-042). Inputs are immutable; results are shared, never mutated.

const MAX_CACHED = 4096;

/** `cache[key]`, computed once (the oldest entry goes when the cache is full). */
function remember<K, V>(cache: Map<K, V>, key: K, compute: () => V): V {
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value as K);
  const value = compute();
  cache.set(key, value);
  return value;
}

type DecodedState = { readonly state: BotState | null; readonly problem: string | null };
const NO_STATE: DecodedState = { state: null, problem: null };
/** Per stored-state object of a listing (a re-read listing brings new objects). */
const decodedStates = new WeakMap<object, DecodedState>();

function decodeState(raw: unknown): DecodedState {
  try {
    return { state: decodeBotState(raw), problem: null };
  } catch (error) {
    return { state: null, problem: `stored state is invalid: ${message(error)}` };
  }
}

/** "name: Expected a value with a length of at most 80 (+1 more)": the first problems, each with its field. */
export function describeSpecIssues(issues: ReadonlyArray<SpecIssue>): string {
  const shown = issues.slice(0, 2).map((issue) => `${formatSpecPath(issue.path)}: ${issue.message}`);
  return `${shown.join("; ")}${issues.length > 2 ? ` (+${issues.length - 2} more)` : ""}`;
}

/** A stored BotState, decoded (the control API checks shape; bot-kit checks meaning). */
export function decodeStoredState(raw: unknown): DecodedState {
  if (raw === null || raw === undefined) return NO_STATE;
  if (typeof raw !== "object") return decodeState(raw);
  let decoded = decodedStates.get(raw);
  if (decoded === undefined) {
    decoded = decodeState(raw);
    decodedStates.set(raw, decoded);
  }
  return decoded;
}

/** bot.json text decoded, or why not: every issue with its path, so the problem names the field (B12). */
function decodeBotJsonText(raw: string): { readonly spec: BotSpec | null; readonly problem: string | null } {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (error) {
    return { spec: null, problem: `bot.json is invalid: it isn't JSON (${message(error)})` };
  }
  const decoded = decodeBotSpecIssues(json);
  return Result.isSuccess(decoded) ? { spec: decoded.success, problem: null } : { spec: null, problem: `bot.json is invalid: ${describeSpecIssues(decoded.failure)}` };
}

type ReadBotJson = { readonly spec: BotSpec | null; readonly problem: string | null; readonly integrity: string | null };
const NO_BOT_JSON: ReadBotJson = { spec: null, problem: null, integrity: null };
/** Per bot.json text: its decoded spec and its digest (sha256), least recently used first. */
const readBotJsons = new Map<string, ReadBotJson>();
let readBotJsonChars = 0;
/** About 2 MB of bot.json text: every Bot's current one many times over; old versions age out. */
const MAX_BOT_JSON_CHARS = 1_000_000;

/** bot.json text, decoded and digested once per distinct text. */
function readBotJson(raw: string | null): ReadBotJson {
  if (raw === null) return NO_BOT_JSON;
  const hit = readBotJsons.get(raw);
  if (hit !== undefined) {
    readBotJsons.delete(raw);
    readBotJsons.set(raw, hit);
    return hit;
  }
  const value: ReadBotJson = { ...decodeBotJsonText(raw), integrity: integrityOf(raw) };
  readBotJsons.set(raw, value);
  readBotJsonChars += raw.length;
  for (const oldest of readBotJsons.keys()) {
    if (readBotJsonChars <= MAX_BOT_JSON_CHARS || oldest === raw) break;
    readBotJsons.delete(oldest);
    readBotJsonChars -= oldest.length;
  }
  return value;
}

/** bot.json text, decoded leniently (this install wrote it), or why not, naming the field. */
export function decodeBotJson(raw: string | null): { readonly spec: BotSpec | null; readonly problem: string | null } {
  const { spec, problem } = readBotJson(raw);
  return { spec, problem };
}

export interface RepairedSpec {
  readonly spec: BotSpec;
  /** What was changed, in words: "name: shortened to 80 characters", "homepage: removed (…)". */
  readonly changes: ReadonlyArray<string>;
}

type Json = Record<string, unknown> | Array<unknown>;
const childOf = (value: unknown, key: string | number): unknown => (value !== null && typeof value === "object" ? (value as Record<string | number, unknown>)[key] : undefined);

/**
 * An invalid bot.json made valid with the smallest changes, for the Edit form to show (B12):
 * a string over its limit is shortened, any other invalid value is removed when the field is
 * optional. Null when that isn't enough (not JSON, a required field that is wrong): the owner
 * starts the persona over. One issue per round, at most 40 rounds.
 */
export function repairBotSpec(raw: string): RepairedSpec | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const changes: Array<string> = [];
  for (let round = 0; round < 40; round += 1) {
    const decoded = decodeBotSpecIssues(value);
    if (Result.isSuccess(decoded)) return { spec: decoded.success, changes };
    const issue = decoded.failure[0];
    if (issue === undefined || issue.path.length === 0) return null;
    const parent = issue.path.slice(0, -1).reduce<unknown>(childOf, value);
    const key = issue.path.at(-1)!;
    const current = childOf(parent, key);
    if (parent === null || typeof parent !== "object" || current === undefined) return null;
    const where = formatSpecPath(issue.path);
    const max = /at most (\d+)/.exec(issue.message);
    if (typeof current === "string" && max !== null && current.length > Number(max[1])) {
      (parent as Record<string | number, unknown>)[key] = clipToLength(current, Number(max[1])).trimEnd();
      changes.push(`${where}: shortened to ${max[1]} characters`);
    } else if (Array.isArray(parent) && typeof key === "number") {
      (parent as Json as Array<unknown>).splice(key, 1);
      changes.push(`${where}: removed (${issue.message})`);
    } else {
      delete (parent as Record<string, unknown>)[key as string];
      changes.push(`${where}: removed (${issue.message})`);
    }
  }
  return null;
}

/** The last path segment of a folder ("/a/b/" → "b"). */
export const folderName = (workspaceRoot: string): string => workspaceRoot.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) ?? "";

const normalizedFolders = new Map<string, string>();

/** A folder path compared by its text: "/" separators, no trailing or doubled slashes, no dot segments. */
export function normalizeFolder(folder: string): string {
  return remember(normalizedFolders, folder, () => {
    const parts: Array<string> = [];
    for (const part of folder.replace(/\\/g, "/").split("/")) {
      if (part === "" || part === ".") continue;
      if (part === "..") parts.pop();
      else parts.push(part);
    }
    return `/${parts.join("/")}`;
  });
}

/** Projects by normalized folder, built once per projects array (the shell keeps it while projects don't change). */
const projectIndexes = new WeakMap<ReadonlyArray<ProjectSummary>, ReadonlyMap<string, ReadonlyArray<ProjectSummary>>>();
function projectsByFolder(projects: ReadonlyArray<ProjectSummary>): ReadonlyMap<string, ReadonlyArray<ProjectSummary>> {
  let index = projectIndexes.get(projects);
  if (index === undefined) {
    const built = new Map<string, Array<ProjectSummary>>();
    for (const project of projects) {
      const folder = normalizeFolder(project.workspaceRoot);
      const list = built.get(folder);
      if (list) list.push(project);
      else built.set(folder, [project]);
    }
    index = built;
    projectIndexes.set(projects, index);
  }
  return index;
}

/** Threads by project, built once per threads array. */
const threadIndexes = new WeakMap<ReadonlyArray<ThreadSummary>, ReadonlyMap<string, ReadonlyArray<ThreadSummary>>>();
const NO_THREADS: ReadonlyArray<ThreadSummary> = [];
function threadsByProject(threads: ReadonlyArray<ThreadSummary>): ReadonlyMap<string, ReadonlyArray<ThreadSummary>> {
  let index = threadIndexes.get(threads);
  if (index === undefined) {
    const built = new Map<string, Array<ThreadSummary>>();
    for (const thread of threads) {
      const list = built.get(thread.projectId);
      if (list) list.push(thread);
      else built.set(thread.projectId, [thread]);
    }
    index = built;
    threadIndexes.set(threads, index);
  }
  return index;
}

/** True when `folder` is `<root>/<one segment>` for one of the root spellings. */
function directlyUnder(folder: string, roots: ReadonlyArray<string>): boolean {
  const normalized = normalizeFolder(folder);
  return roots.some((root) => normalized.startsWith(`${root}/`) && !normalized.slice(root.length + 1).includes("/"));
}

/** The home thread: the one BotState names, else the oldest pinned thread, else the one with auto-settle off. */
export function homeThreadOf(threads: ReadonlyArray<ThreadSummary>, projectId: string, state: BotState | null): ThreadSummary | null {
  const own = threads.filter((thread) => thread.projectId === projectId);
  if (state?.homeThreadId) {
    const named = own.find((thread) => thread.id === state.homeThreadId);
    if (named) return named;
  }
  const pinned = own.filter((thread) => thread.pinnedAt !== null).toSorted((a, b) => (a.pinnedAt ?? "").localeCompare(b.pinnedAt ?? ""));
  return pinned[0] ?? own.find((thread) => thread.autoSettleDisabledAt !== null) ?? null;
}

/**
 * The project of a Bot: the one on `<root>/<slug>` (any spelling of the root), or on the folder
 * its state names when that folder is itself directly under the root. A state's projectId alone
 * never matches: it could point anywhere.
 */
export function botProject(input: {
  readonly slug: string;
  readonly roots: ReadonlyArray<string>;
  readonly state: BotState | null;
  readonly projects: ReadonlyArray<ProjectSummary>;
}): ProjectSummary | null {
  return projectOf(input.slug, input.roots, input.state, projectsByFolder(input.projects));
}

function projectOf(slug: string, roots: ReadonlyArray<string>, state: BotState | null, index: ReadonlyMap<string, ReadonlyArray<ProjectSummary>>): ProjectSummary | null {
  const folders = new Set(roots.map((root) => `${root}/${slug}`));
  if (state && directlyUnder(state.workspaceRoot, roots)) folders.add(normalizeFolder(state.workspaceRoot));
  const candidates = [...folders].flatMap((folder) => index.get(folder) ?? []);
  return candidates.find((project) => project.id === state?.projectId) ?? candidates[0] ?? null;
}

export interface JoinInput {
  readonly listing: DirectoryListing;
  readonly projects: ReadonlyArray<ProjectSummary>;
  readonly threads: ReadonlyArray<ThreadSummary>;
  /** bot.json text per slug (null: none or unread yet)… */
  readonly specs?: ReadonlyMap<string, string | null>;
  /** …or per Bot once its project and state are known (a cache that checks its copy against both). */
  readonly specFor?: (bot: { readonly slug: string; readonly project: ProjectSummary; readonly state: BotState | null }) => string | null;
}

/**
 * Every Bot of an environment: folders the control API lists (they hold a bot.json, or have a
 * stored state), a folder named like a system page (made by hand: "new") too, its address
 * carrying a "~" (`slugSegmentOf`), each with its project (see `botProject`) and home thread, and its spec from
 * `specs` / `specFor`. Sorted by slug. Linear in Bots + projects + threads: projects are indexed
 * by folder and threads by project once per array, and each stored state and bot.json text is
 * decoded (and digested) once.
 */
export function joinBotRecords(input: JoinInput): ReadonlyArray<BotRecord> {
  const roots = [...new Set([input.listing.root, ...(input.listing.roots ?? [])].map(normalizeFolder))];
  const projects = projectsByFolder(input.projects);
  const threads = threadsByProject(input.threads);
  const records: Array<BotRecord> = [];
  for (const entry of input.listing.bots) {
    const { state, problem: decodeProblem } = decodeStoredState(entry.state);
    const project = projectOf(entry.botId, roots, state, projects);
    const raw = input.specFor ? (project ? input.specFor({ slug: entry.botId, project, state }) : null) : (input.specs?.get(entry.botId) ?? null);
    const { spec, problem: specProblem, integrity } = readBotJson(raw);
    records.push({
      slug: entry.botId,
      workspaceRoot: project?.workspaceRoot ?? `${roots[0]}/${entry.botId}`,
      project,
      homeThread: project ? homeThreadOf(threads.get(project.id) ?? NO_THREADS, project.id, state) : null,
      spec,
      specProblem,
      botJsonIntegrity: integrity,
      state,
      stateProblem: entry.problem ?? decodeProblem,
      stateRevision: entry.revision ?? null,
    });
  }
  return records.toSorted((a, b) => a.slug.localeCompare(b.slug));
}

const RECORD_KEYS = ["slug", "workspaceRoot", "project", "homeThread", "spec", "specProblem", "botJsonIntegrity", "state", "stateProblem", "stateRevision"] as const;
const sameRecord = (a: BotRecord, b: BotRecord) => RECORD_KEYS.every((key) => a[key] === b[key]);

/**
 * `next` with every record that equals (field by field, by identity) the one `previous` had for
 * its slug replaced by that one, and `previous` itself when nothing changed: an update to a thread
 * no Bot is homed in, or a re-join with nothing new, leaves the directory's identity alone, so
 * whoever memoizes on it doesn't re-render.
 */
export function reuseRecords(previous: ReadonlyArray<BotRecord>, next: ReadonlyArray<BotRecord>): ReadonlyArray<BotRecord> {
  if (previous === next || previous.length === 0) return next;
  const before = new Map(previous.map((record) => [record.slug, record] as const));
  let changed = previous.length !== next.length;
  const shared = next.map((record, index) => {
    const prior = before.get(record.slug);
    const kept = prior !== undefined && sameRecord(prior, record) ? prior : record;
    if (kept !== previous[index]) changed = true;
    return kept;
  });
  return changed ? shared : previous;
}

/**
 * The shell projects on Bot folders (`<root>/<one segment>`, any spelling of the root), as one
 * sorted key. When it changes, a Bot was made or deleted (in this tab, another one or another
 * device), so the Bot listing is re-read.
 */
export function botFolderProjectKey(projects: ReadonlyArray<Pick<ProjectSummary, "id" | "workspaceRoot">>, roots: ReadonlyArray<string>): string {
  const normalized = [...new Set(roots.map(normalizeFolder))];
  return projects
    .filter((project) => directlyUnder(project.workspaceRoot, normalized))
    .map((project) => project.id)
    .toSorted()
    .join("\n");
}

/**
 * The records without the Bots whose T3 project went away after their listing was read: T3's
 * shell drops a deleted project live, while the listing (`GET /v1/bots`) is only re-read later,
 * so a Bot deleted elsewhere would linger as a dead row (QA-026). `withProject` collects, per
 * listing, the slugs that had a project with it (pass one set per listing object); a fresh
 * listing starts over, so a folder whose project really is gone (a failed delete) shows again
 * and can be deleted.
 */
export function dropVanished(records: ReadonlyArray<BotRecord>, withProject: Set<string>): ReadonlyArray<BotRecord> {
  for (const record of records) if (record.project) withProject.add(record.slug);
  return records.some((record) => !record.project && withProject.has(record.slug)) ? records.filter((record) => record.project || !withProject.has(record.slug)) : records;
}

/**
 * The Bots whose delete was cut off after the server's part (QA a-01: the page reloaded or closed
 * between the delete's steps): the launcher lists them as `deleting`, and the server has no
 * project for them, so only their folder and the launcher's records are left. They are no Bots to
 * show (`shown` drops them) and their delete is to be finished (`finish`, by slug). A Bot marked
 * `deleting` that still has a project is whole (its delete failed on the server): shown as it is.
 */
export function splitUnfinishedDeletes(listing: DirectoryListing, records: ReadonlyArray<BotRecord>): { readonly shown: ReadonlyArray<BotRecord>; readonly finish: ReadonlyArray<string> } {
  const deleting = new Set(listing.bots.filter((entry) => entry.deleting === true).map((entry) => entry.botId));
  if (deleting.size === 0) return { shown: records, finish: [] };
  const finish = records.filter((record) => record.project === null && deleting.has(record.slug)).map((record) => record.slug);
  return finish.length === 0 ? { shown: records, finish } : { shown: records.filter((record) => !finish.includes(record.slug)), finish };
}

/**
 * Whether bot.json is still what this install last wrote:
 *   ok          its digest matches BotState.generated["bot.json"]
 *   changed     it was written outside open-bots since (an approved agent write, a hand edit)
 *   unverified  there is no recorded digest to compare (a Bot made by a script)
 * Anything but "ok" must be reviewed before the persona is exported or regenerated from it,
 * because whatever wrote it could have copied memory into it.
 */
export function specDrift(record: Pick<BotRecord, "botJsonIntegrity" | "state">): "ok" | "changed" | "unverified" {
  const recorded = record.state?.generated["bot.json"];
  if (recorded === undefined || record.botJsonIntegrity === null) return "unverified";
  return recorded === record.botJsonIntegrity ? "ok" : "changed";
}

/** What turns a Bot's bot.json into a new baseline: saved as its persona, copied, exported. */
export type SpecUse = "save" | "duplicate" | "export";

/**
 * The one gate for every path that reads bot.json into a new baseline: why `use` is refused for
 * this record, or null when it may go ahead. A bot.json open-bots didn't write (`specDrift` not
 * "ok") could carry memory a change elsewhere copied into it, so:
 *   save                only after the owner checked every field (`reviewed`): the edit form
 *                       shows them all
 *   duplicate, export   never: they show no fields. Saving the reviewed persona first makes it
 *                       "ok" again.
 */
export function specGate(record: Pick<BotRecord, "botJsonIntegrity" | "state" | "spec">, use: SpecUse, options: { readonly reviewed?: boolean } = {}): string | null {
  if (record.spec === null) return "This Bot's bot.json can't be read.";
  const drift = specDrift(record);
  if (drift === "ok" || (use === "save" && options.reviewed === true)) return null;
  const why = drift === "changed" ? "bot.json was changed outside OpenBots" : "OpenBots didn't write this bot.json";
  if (use === "save") return `${why}: check every field, then tick “I've checked these fields” to save.`;
  return `${why}, and it could carry the Bot's memory. Check its persona in Edit and save it; then it can be ${use === "export" ? "exported" : "duplicated"}.`;
}

/** A roster entry for a record with a readable spec (null otherwise). */
export function toRosterEntry(record: BotRecord, attention: Attention, lastActivityAt: number | null): RosterEntry | null {
  if (record.spec === null) return null;
  return { kind: "bot", key: botKey(record.slug), slug: record.slug, spec: record.spec, state: record.state, attention, lastActivityAt };
}

/** A Bot as the name checks read it: its slug and its spec's name (null: not read yet). */
export interface NamedRecord {
  readonly slug: string;
  readonly spec: { readonly name: string } | null;
}

const nameKeys = new Map<string, string>();
/** How a name reads, for "is that the same name": hidden characters, width, spacing, case and look-alike letters aside (once per name). */
const nameKey = (name: string): string =>
  remember(nameKeys, name, () => asciiSkeleton(stripHiddenChars(name).normalize("NFKC").trim().replace(/\s+/g, " ")).toLowerCase());

/**
 * The names of other Bots that read like `name` ("Chief of Staff", "chief  of staff", "Сhief of
 * Staff" with a Cyrillic С). Allowed (each Bot gets its own slug), but the roster, the palette
 * and ⌘1…9 show Bots by name, so the forms say so. `exceptSlug`: the Bot being edited.
 */
export function botsNamed(name: string, records: ReadonlyArray<NamedRecord>, exceptSlug?: string): ReadonlyArray<string> {
  const key = nameKey(name);
  if (key === "") return [];
  return records.flatMap((record) => (record.slug !== exceptSlug && record.spec && nameKey(record.spec.name) === key ? [record.spec.name] : []));
}

/**
 * A name no other Bot has (the same comparison as `botsNamed`): the name itself, else "Name 2",
 * "Name 3"… One tap on a template never makes a second "Inbox Triage" silently.
 */
export function freeBotName(name: string, records: ReadonlyArray<NamedRecord>): string {
  const taken = new Set(records.flatMap((record) => (record.spec ? [nameKey(record.spec.name)] : [])));
  if (!taken.has(nameKey(name))) return name;
  for (let n = 2; ; n += 1) {
    const candidate = `${name} ${n}`;
    if (!taken.has(nameKey(candidate))) return candidate;
  }
}

/** Named sections in use, for the section picker (alphabetical). */
export function sectionsInUse(records: ReadonlyArray<BotRecord>): ReadonlyArray<string> {
  return [...new Set(records.flatMap((record) => (record.state?.placement.section ? [record.state.placement.section] : [])))].toSorted((a, b) =>
    a.localeCompare(b),
  );
}
