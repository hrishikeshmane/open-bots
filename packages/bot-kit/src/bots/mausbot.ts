/**
 * The Mausbot importer (research 19 move 5, research 15 §2.7): an OpenMausBot or BotMRR team
 * becomes one OpenBots Bot per member, each through the ONE import pipeline. The importer only
 * writes an ordinary `.openbots.json` per member and hands it to `parseImport` (strict decode,
 * digests, lint, hidden characters); the preview, the install plan with its planDigest and the
 * consent are the same as for any share file. So every member lands paused, with nothing
 * granted, its persona read-only to it, and its lint shown.
 *
 * Formats read (their public sources, MIT; cited in docs/research/19-mausbot.md):
 *   - BotMRR Markdown v1: YAML frontmatter `botmrr: 1` + the required body sections
 *     (milind-soni/openmausbot-teams FORMAT.md, packages/*.md).
 *   - `openmaus.package` v1 (the same fields as JSON) and v2 (`<id>-<release>.openmaus.json`,
 *     agents with `soul` and `seed.memory`, `team.brief`/`leader`, `connections`)
 *     (milind-soni/OpenMausBot shared/package-format.ts).
 *   - `openmaus.team` v1 (`team.mausteam.json`: members and one room)
 *     (openmausbot-teams schema/team.schema.json).
 *
 * Mapping: agent name, title (the role), description, appearance.color (nearest of ours) and
 * soul; the team's brief, the rooms a member is in (bulletin) and its teammates go into its
 * operating rules; its playbooks and v2 seed notes become knowledge files (`knowledge/…`, never
 * memory); its routines become starter routines (paused); the package's apps become requests
 * (read only; nothing granted) for the members whose work names them. Never imported, and listed
 * as such: approval levels (every Bot asks first), MCP connections, bundled skills, presets,
 * rooms themselves, pictures, routine run settings, listing details and the Markdown body.
 */
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { parse as parseYaml } from "yaml";

import { AVATAR_SHAPES, BOT_SPEC_VERSION, bundlePathProblem, integrityOf, slugify, utf8, type RoutineSpec } from "../domain/index.ts";
import { appName } from "./apps.ts";
import { MAX_OPENBOT_BYTES, OPENBOT_FORMAT, parseImport, type ImportFailure, type ParsedImport } from "./bundle.ts";

/** Their package cap (PACKAGE_MAX_BYTES): a v2 file with pictures can be larger than ours. */
export const MAX_MAUSBOT_BYTES = 4 * 1024 * 1024;

export type MausbotFormat = "botmrr-markdown" | "openmaus-package" | "openmaus-team";

export const MAUSBOT_FORMAT_NAMES: Readonly<Record<MausbotFormat, string>> = {
  "botmrr-markdown": "BotMRR Markdown",
  "openmaus-package": "OpenMausBot package",
  "openmaus-team": "OpenMausBot team",
};

export interface TeamMember {
  /** The member's key in the source file. */
  readonly key: string;
  /** Leads the team (chiefOfStaff, team.leader, the room's default responder). */
  readonly lead: boolean;
  /** The member's `.openbots.json`, exactly what went through parseImport. */
  readonly bundle: string;
  readonly parsed: ParsedImport;
  /** What the importer couldn't carry over for this member (a routine it couldn't add, and why). */
  readonly notes: ReadonlyArray<string>;
}

export interface TeamImport {
  readonly format: MausbotFormat;
  readonly name: string;
  /** The tagline or description, one line. */
  readonly summary: string;
  /** sha256 of the source text (provenance.importedFrom.sourceIntegrity). */
  readonly sourceIntegrity: string;
  readonly members: ReadonlyArray<TeamMember>;
  /** What the file has that OpenBots doesn't install, said plainly. */
  readonly notImported: ReadonlyArray<string>;
}

type Json = Record<string, unknown>;

const COLORS: Readonly<Record<string, string>> = {
  green: "#3fb68b",
  blue: "#4b9cf5",
  red: "#e2477a",
  orange: "#eda93b",
  purple: "#7c6cf2",
  cyan: "#14a8a0",
  pink: "#e6609a",
  yellow: "#eda93b",
  teal: "#14a8a0",
  coral: "#f2785c",
};

/** Their app slugs that Executor spells differently. */
const APP_SLUGS: Readonly<Record<string, string>> = {
  googlesheets: "google-sheets",
  googlecalendar: "google-calendar",
  googledrive: "google-drive",
  googledocs: "google-docs",
};

const KEY = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

class MausbotError extends Schema.TaggedError<MausbotError>()("MausbotError", { message: Schema.String }) {}
const isMausbotError = Schema.is(MausbotError);
const invalid = (message: string): never => {
  throw new MausbotError({ message });
};

const isObject = (value: unknown): value is Json => Predicate.isObject(value) && !Array.isArray(value);
const text = (value: unknown, where: string, max: number, required = true): string => {
  if (value === undefined || value === null) return required ? invalid(`${where} is required`) : "";
  if (typeof value !== "string") return invalid(`${where} must be text`);
  const trimmed = value.trim();
  if (required && trimmed === "") invalid(`${where} is required`);
  if (trimmed.length > max) invalid(`${where} is too long`);
  return trimmed;
};
const list = (value: unknown, where: string, max: number): ReadonlyArray<unknown> => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return invalid(`${where} must be a list`);
  if (value.length > max) invalid(`${where} has more than ${max} entries`);
  return value;
};
const key = (value: unknown, where: string): string => {
  const read = text(value, where, 64);
  return KEY.test(read) ? read : invalid(`${where} may only contain lowercase letters, numbers, - and _`);
};

/** Shortens to at most `max` characters at a word (or sentence) boundary. */
function clip(value: string, max: number, sentence = false): string {
  const line = value.replace(/\s+/g, " ").trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max);
  if (sentence) {
    const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
    if (end > max / 3) return cut.slice(0, end + 1);
  }
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 3 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, "")}…`.slice(0, max);
}

/** A title as a role label (≤24): whole words, never ending on "and" or "of". */
const roleOf = (title: string) => clip(title, 24).replace(/…$/, "").replace(/(?:\s+(?:and|or|of|the|for|to|in|&|\+|-))+$/i, "").trim();

/** A kebab-case id (`Id`: ≤48, single dashes) from any key. */
const idOf = (value: string) => slugify(value.replace(/_/g, "-"));

/** What a file is, without reading it fully: a Mausbot format, or null (not one of theirs). */
export function mausbotFormatOf(source: string): MausbotFormat | null {
  const head = source.trimStart();
  if (head.startsWith("---") && /^---\r?\n[\s\S]*?\bbotmrr:\s*1\b/m.test(head.slice(0, 64 * 1024))) return "botmrr-markdown";
  if (!head.startsWith("{")) return null;
  const format = /"format"\s*:\s*"(openmaus\.(?:package|team))"/.exec(head.slice(0, 64 * 1024))?.[1];
  return format === "openmaus.package" ? "openmaus-package" : format === "openmaus.team" ? "openmaus-team" : null;
}

const failure = (message: string): ImportFailure => ({ reason: "invalid", message, issues: [] });

/** At most this many members per team file: each is a Bot the owner reviews before it installs. */
export const MAX_TEAM_MEMBERS = 20;
/** At most this much generated share-file text for a whole team (playbooks are copied per member). */
export const MAX_TEAM_GENERATED_BYTES = 8 * 1024 * 1024;

export interface TeamProgress {
  /** Members converted so far. */
  readonly done: number;
  readonly total: number;
}

/**
 * The conversion, one member per step: yields progress after each member and returns the
 * result. The caps are checked before any member is built, from the sizes the team's text adds
 * up to, so an oversized file fails at once instead of after minutes of work.
 */
function* convertTeam(source: string, now: string): Generator<TeamProgress, Result.Result<TeamImport, ImportFailure>, void> {
  if (source.length > MAX_MAUSBOT_BYTES) return Result.fail({ reason: "too-large", message: "The file is larger than 4 MiB.", issues: [] });
  const format = mausbotFormatOf(source);
  if (format === null) return Result.fail({ reason: "not-openbot", message: "This isn't an OpenMausBot or BotMRR team file.", issues: [] });
  const sourceIntegrity = integrityOf(source);
  const members: Array<TeamMember> = [];
  let team: NormalTeam;
  try {
    team = format === "botmrr-markdown" ? fromMarkdown(source) : fromJson(source);
    if (team.agents.length > MAX_TEAM_MEMBERS) {
      return Result.fail({ reason: "too-large", message: `This team has ${team.agents.length} Bots; OpenBots imports teams of up to ${MAX_TEAM_MEMBERS}, so each one can be reviewed. Split the file into smaller teams.`, issues: [] });
    }
    const estimate = estimatedBytes(team);
    if (estimate > MAX_TEAM_GENERATED_BYTES) {
      return Result.fail({ reason: "too-large", message: `The Bots this team makes add up to about ${mib(estimate)} MiB (every member gets its own copy of its playbooks); OpenBots converts at most ${mib(MAX_TEAM_GENERATED_BYTES)} MiB at once. Split the file into smaller teams.`, issues: [] });
    }
    const apps = appsByMember(team);
    let generated = 0;
    yield { done: 0, total: team.agents.length };
    for (const [index, agent] of team.agents.entries()) {
      const { bundle, notes } = memberBundle(team, agent, index, apps.get(agent.key) ?? [], { format, sourceIntegrity, now });
      generated += bundle.length;
      if (generated > MAX_TEAM_GENERATED_BYTES) {
        return Result.fail({ reason: "too-large", message: `The Bots this team makes add up to more than ${mib(MAX_TEAM_GENERATED_BYTES)} MiB; OpenBots converts at most that at once. Split the file into smaller teams.`, issues: [] });
      }
      const parsed = parseImport(bundle);
      if (Result.isFailure(parsed)) return Result.fail({ ...parsed.failure, message: `${agent.name}: ${parsed.failure.message}` });
      members.push({ key: agent.key, lead: agent.key === team.lead, bundle, parsed: parsed.success, notes });
      yield { done: index + 1, total: team.agents.length };
    }
  } catch (cause) {
    if (isMausbotError(cause)) return Result.fail(failure(`This ${MAUSBOT_FORMAT_NAMES[format]} file can't be imported: ${cause.message}.`));
    throw cause;
  }
  return Result.succeed({ format, name: team.name, summary: team.summary, sourceIntegrity, members, notImported: team.notImported });
}

const mib = (bytes: number) => (bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0);

/** What the members' share files will add up to, from the text each copies (a lower bound). */
function estimatedBytes(team: NormalTeam): number {
  const shared = team.brief.length + team.rooms.reduce((sum, room) => sum + room.bulletin.length, 0);
  const examples = team.examples.reduce((sum, example) => sum + example.title.length + example.input.length + example.output.length, 0);
  return team.agents.reduce((sum, agent) => {
    const playbooks = agent.playbooks.reduce((total, key) => {
      const playbook = team.playbooks.get(key);
      return total + (playbook === undefined ? 0 : playbook.instructions.length + playbook.summary.length + playbook.name.length);
    }, 0);
    const seed = Object.values(agent.seed).reduce((total: number, text) => total + (typeof text === "string" ? text.length : 0), 0);
    const routines = team.routines.filter((routine) => routine.agent === agent.key).reduce((total, routine) => total + routine.prompt.length, 0);
    return sum + shared + playbooks + seed + routines + agent.description.length * 2 + agent.soul.length + (agent.key === team.lead ? examples : 0);
  }, 0);
}

/**
 * Reads a Mausbot or BotMRR team and turns each member into a Bot through `parseImport`, all at
 * once (tests, scripts). `now` stamps `provenance.importedFrom.at`. Never throws.
 */
export function parseMausbotTeam(source: string, now: string): Result.Result<TeamImport, ImportFailure> {
  const steps = convertTeam(source, now);
  for (let step = steps.next(); ; step = steps.next()) if (step.done === true) return step.value;
}

/**
 * The same, for a page: `pause` runs between members (bot-web gives the browser a frame there,
 * so a large team never freezes the page), `onProgress` hears each step, and an aborted `signal`
 * stops the work (a null result).
 */
export async function convertMausbotTeam(
  source: string,
  now: string,
  options: { readonly pause: () => Promise<void>; readonly onProgress?: (progress: TeamProgress) => void; readonly signal?: AbortSignal },
): Promise<Result.Result<TeamImport, ImportFailure> | null> {
  const steps = convertTeam(source, now);
  for (let step = steps.next(); ; step = steps.next()) {
    if (step.done === true) return step.value;
    options.onProgress?.(step.value);
    await options.pause();
    if (options.signal?.aborted === true) return null;
  }
}

type TeamApp = NormalTeam["apps"][number];

/** `name` appears in `text` as a word of its own (not inside another word). */
function mentions(text: string, name: string): boolean {
  for (let at = text.indexOf(name); at !== -1; at = text.indexOf(name, at + 1)) {
    const before = text[at - 1] ?? " ";
    const after = text[at + name.length] ?? " ";
    if (!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)) return true;
  }
  return false;
}

/**
 * Which of the team's apps each member asks for: the ones its own work names (description,
 * playbooks, routine prompts); any app no member names goes to the lead, so every app the file
 * lists is asked for once at least. Requests only: nothing is granted on import.
 */
function appsByMember(team: NormalTeam): ReadonlyMap<string, ReadonlyArray<TeamApp>> {
  const names = (app: TeamApp) => [app.slug, app.label.toLowerCase().split(/[\s(]/)[0] ?? ""].filter((name) => name.length > 1);
  const byMember = new Map<string, Array<TeamApp>>();
  const named = new Set<string>();
  for (const agent of team.agents) {
    const own = [agent.description, ...agent.playbooks.map((key) => team.playbooks.get(key)!.instructions), ...team.routines.filter((routine) => routine.agent === agent.key).map((routine) => routine.prompt)].join("\n").toLowerCase();
    const apps = team.apps.filter((app) => names(app).some((name) => mentions(own, name)));
    for (const app of apps) named.add(app.slug);
    byMember.set(agent.key, apps);
  }
  const unnamed = team.apps.filter((app) => !named.has(app.slug));
  if (team.lead !== null && unnamed.length > 0) byMember.set(team.lead, [...(byMember.get(team.lead) ?? []), ...unnamed]);
  return byMember;
}

// ---- normalizing the three formats

interface NormalAgent {
  readonly key: string;
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly soul: string;
  readonly color: string | null;
  readonly expression: string;
  readonly playbooks: ReadonlyArray<string>;
  /** v2 seed notes as the file has them: path → text (anything else is reported, never dropped). */
  readonly seed: Readonly<Record<string, unknown>>;
}

interface NormalRoutine {
  readonly key: string;
  readonly name: string;
  readonly agent: string;
  readonly prompt: string;
  readonly schedule: Json;
  readonly cloud: boolean;
}

interface NormalTeam {
  readonly id: string;
  readonly release: string;
  readonly name: string;
  readonly summary: string;
  readonly brief: string;
  readonly author: { readonly name: string; readonly url?: string } | null;
  readonly license: string | null;
  readonly lead: string | null;
  readonly agents: ReadonlyArray<NormalAgent>;
  readonly rooms: ReadonlyArray<{ readonly name: string; readonly members: ReadonlyArray<string>; readonly bulletin: string }>;
  readonly routines: ReadonlyArray<NormalRoutine>;
  readonly playbooks: ReadonlyMap<string, { readonly name: string; readonly summary: string; readonly triggers: ReadonlyArray<string>; readonly instructions: string }>;
  readonly apps: ReadonlyArray<{ readonly slug: string; readonly label: string; readonly reason: string; readonly optional: boolean }>;
  readonly examples: ReadonlyArray<{ readonly title: string; readonly input: string; readonly output: string }>;
  readonly notImported: ReadonlyArray<string>;
}

const REQUIRED_SECTIONS = ["Activation", "Mission", "Outcomes", "Connections", "Team", "Chief of Staff", "Completion rule"];

function fromMarkdown(source: string): NormalTeam {
  const match = /^\s*---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source);
  if (match === null) return invalid("it has no YAML frontmatter");
  if (utf8(source).length > 1_000_000) invalid("BotMRR Markdown is at most 1 MB");
  let metadata: unknown;
  try {
    metadata = parseYaml(match[1]!, { maxAliasCount: 0, uniqueKeys: true });
  } catch {
    return invalid("its YAML frontmatter doesn't parse");
  }
  if (!isObject(metadata)) return invalid("its frontmatter is not a blueprint");
  if (metadata["botmrr"] !== 1) invalid("only BotMRR Markdown version 1 is read");
  const missing = REQUIRED_SECTIONS.filter((heading) => !source.includes(`## ${heading}`));
  if (missing.length > 0) invalid(`it is missing its ${missing[0]} section`);
  return fromPackage(metadata, 1, ["The Markdown body (the blueprint for people to read; the frontmatter is what installs)"]);
}

function fromJson(source: string): NormalTeam {
  let json: unknown;
  try {
    json = JSON.parse(source);
  } catch {
    return invalid("it isn't JSON");
  }
  if (!isObject(json)) return invalid("it isn't a package");
  if (json["format"] === "openmaus.team") {
    if (json["version"] !== 1) invalid(typeof json["version"] === "number" && json["version"] > 1 ? "it was made by a newer OpenMausBot" : "only team version 1 is read");
    return fromTeamManifest(json);
  }
  const version = json["version"];
  if (typeof version === "number" && version > 2) invalid("it was made by a newer OpenMausBot");
  if (version !== 1 && version !== 2) invalid("only package versions 1 and 2 are read");
  if (!isObject(json["package"])) invalid("package is required");
  return fromPackage(json["package"] as Json, version as 1 | 2, []);
}

function fromTeamManifest(json: Json): NormalTeam {
  const team = isObject(json["team"]) ? json["team"] : invalid("team is required");
  const name = text(team["name"], "team.name", 100);
  const room = isObject(team["room"]) ? team["room"] : invalid("team.room is required");
  const members = list(team["members"], "team.members", 50);
  if (members.length === 0) invalid("team.members needs at least one member");
  const agents = members.map((member, index) => {
    if (!isObject(member)) return invalid(`team.members[${index}] must be an object`);
    return agentOf(member, `team.members[${index}]`, 1);
  });
  uniqueKeys(agents.map((agent) => agent.key), "member");
  const responder = isObject(room["defaultResponder"]) ? room["defaultResponder"] : null;
  const lead = responder?.["kind"] === "member" && typeof responder["member"] === "string" ? responder["member"] : (agents[0]?.key ?? null);
  return {
    id: idOf(name),
    release: "1.0.0",
    name,
    summary: clip(text(team["description"], "team.description", 2_000, false), 160, true),
    brief: text(team["description"], "team.description", 2_000, false),
    author: null,
    license: null,
    lead: agents.some((agent) => agent.key === lead) ? lead : (agents[0]?.key ?? null),
    agents,
    rooms: [{ name: text(room["name"], "team.room.name", 100), members: agents.map((agent) => agent.key), bulletin: text(room["bulletin"], "team.room.bulletin", 12_000, false) }],
    routines: [],
    playbooks: new Map(),
    apps: [],
    examples: [],
    notImported: [`The room "${text(room["name"], "team.room.name", 100)}": importing makes each member its own Bot, with the room's bulletin in its rules; to bring them together, make a group chat from them with New group chat`],
  };
}

function uniqueKeys(keys: ReadonlyArray<string>, what: string) {
  const seen = new Set<string>();
  for (const value of keys) {
    if (seen.has(value)) invalid(`the ${what} key "${value}" is used twice`);
    seen.add(value);
  }
}

function agentOf(agent: Json, where: string, version: 1 | 2): NormalAgent {
  const appearance = isObject(agent["appearance"]) ? agent["appearance"] : invalid(`${where}.appearance is required`);
  const color = typeof appearance["color"] === "string" ? appearance["color"] : invalid(`${where}.appearance.color is required`);
  if (!Object.hasOwn(COLORS, color)) invalid(`${where}.appearance.color "${String(color).slice(0, 20)}" is not supported`);
  const seed: Record<string, unknown> = {};
  if (version === 2 && isObject(agent["seed"]) && isObject(agent["seed"]["memory"])) {
    const entries = Object.entries(agent["seed"]["memory"]);
    if (entries.length > 100) invalid(`${where}.seed.memory has more than 100 notes`);
    for (const [path, value] of entries) seed[path] = value;
  }
  return {
    key: key(agent["key"], `${where}.key`),
    name: text(agent["name"], `${where}.name`, 100),
    title: text(agent["title"], `${where}.title`, 200, false),
    description: text(agent["description"], `${where}.description`, 4_000, false),
    soul: version === 2 ? text(agent["soul"], `${where}.soul`, 24_000, false) : "",
    color: COLORS[color] ?? null,
    expression: typeof appearance["mascotExpression"] === "string" ? clip(appearance["mascotExpression"], 40) : "",
    playbooks: list(agent["playbooks"], `${where}.playbooks`, 40).map((value, index) => key(value, `${where}.playbooks[${index}]`)),
    seed,
  };
}

function fromPackage(pkg: Json, version: 1 | 2, notes: ReadonlyArray<string>): NormalTeam {
  const id = text(pkg["id"], "id", 80);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) invalid("id must be a lowercase slug");
  const releaseRaw = text(pkg["release"], "release", 30);
  if (!/^\d+\.\d+\.\d+$/.test(releaseRaw)) invalid("release must be a version like 1.2.3");
  const release = releaseRaw.split(".").map((part) => String(Number.parseInt(part, 10))).join(".");
  const name = text(pkg["name"], "name", 100);
  const tagline = text(pkg["tagline"], "tagline", 160);
  const summary = text(pkg["summary"], "summary", 2_000);
  const author = isObject(pkg["author"]) ? { name: text(pkg["author"]["name"], "author.name", 100), url: text(pkg["author"]["url"], "author.url", 500, false) } : invalid("author is required");
  const agents = list(pkg["agents"], "agents", 200).map((agent, index) => (isObject(agent) ? agentOf(agent, `agents[${index}]`, version) : invalid(`agents[${index}] must be an object`)));
  if (agents.length === 0) invalid("it has no bots to install");
  uniqueKeys(agents.map((agent) => agent.key), "agent");
  const keys = new Set(agents.map((agent) => agent.key));
  const team = version === 2 && isObject(pkg["team"]) ? pkg["team"] : null;
  const leadRaw = version === 2 ? team?.["leader"] : pkg["chiefOfStaff"];
  const lead = typeof leadRaw === "string" && keys.has(leadRaw) ? leadRaw : (agents[0]?.key ?? null);
  const rooms = list(pkg["rooms"], "rooms", 30).map((room, index) => {
    if (!isObject(room)) return invalid(`rooms[${index}] must be an object`);
    const members = list(room["members"], `rooms[${index}].members`, 200).filter((member): member is string => typeof member === "string" && keys.has(member));
    return { name: text(room["name"], `rooms[${index}].name`, 100), members, bulletin: text(room["bulletin"], `rooms[${index}].bulletin`, 12_000, false) };
  });
  const playbooks = new Map(
    list(pkg["playbooks"], "playbooks", 80).map((playbook, index) => {
      if (!isObject(playbook)) return invalid(`playbooks[${index}] must be an object`);
      return [
        key(playbook["key"], `playbooks[${index}].key`),
        {
          name: text(playbook["name"], `playbooks[${index}].name`, 100),
          summary: text(playbook["summary"], `playbooks[${index}].summary`, 300),
          triggers: list(playbook["triggers"], `playbooks[${index}].triggers`, 30).map((trigger, at) => text(trigger, `playbooks[${index}].triggers[${at}]`, 100)),
          instructions: text(playbook["instructions"], `playbooks[${index}].instructions`, 24_000),
        },
      ] as const;
    }),
  );
  for (const agent of agents) {
    for (const playbook of agent.playbooks) if (!playbooks.has(playbook)) invalid(`${agent.name} uses a playbook "${playbook}" the file doesn't have`);
  }
  const routines = list(pkg["routines"], "routines", 50).map((routine, index): NormalRoutine => {
    if (!isObject(routine)) return invalid(`routines[${index}] must be an object`);
    const agent = key(routine["agent"], `routines[${index}].agent`);
    if (!keys.has(agent)) invalid(`routines[${index}] belongs to an agent the file doesn't have`);
    return {
      key: key(routine["key"], `routines[${index}].key`),
      name: text(routine["name"], `routines[${index}].name`, 80),
      agent,
      prompt: text(routine["prompt"], `routines[${index}].prompt`, 20_000),
      schedule: isObject(routine["schedule"]) ? routine["schedule"] : invalid(`routines[${index}].schedule is required`),
      cloud: routine["runOn"] === "cloud",
    };
  });
  const requirements = isObject(pkg["requirements"]) ? pkg["requirements"] : invalid("requirements is required");
  const apps = list(requirements["apps"], "requirements.apps", 30).map((app, index) => {
    if (!isObject(app)) return invalid(`requirements.apps[${index}] must be an object`);
    const slug = key(app["slug"], `requirements.apps[${index}].slug`).replace(/_/g, "-");
    return { slug: APP_SLUGS[slug] ?? slug, label: text(app["label"], `requirements.apps[${index}].label`, 100), reason: text(app["reason"], `requirements.apps[${index}].reason`, 240), optional: app["optional"] === true };
  });
  const examples = list(pkg["examples"], "examples", 12).map((example, index) => {
    if (!isObject(example)) return invalid(`examples[${index}] must be an object`);
    return { title: text(example["title"], `examples[${index}].title`, 120), input: text(example["input"], `examples[${index}].input`, 4_000), output: text(example["output"], `examples[${index}].output`, 8_000) };
  });
  return {
    id,
    release,
    name,
    summary: tagline,
    brief: version === 2 && team !== null ? text(team["brief"], "team.brief", 24_000, false) || summary : summary,
    author: { name: author.name, ...(author.url === "" ? {} : { url: author.url }) },
    license: text(pkg["license"], "license", 80),
    lead,
    agents,
    rooms,
    routines,
    playbooks,
    apps,
    examples,
    notImported: [...notes, ...leftOut(pkg, rooms.map((room) => room.name))],
  };
}

/** What a package has that OpenBots doesn't install. */
function leftOut(pkg: Json, rooms: ReadonlyArray<string>): ReadonlyArray<string> {
  const out: Array<string> = [];
  const agents = Array.isArray(pkg["agents"]) ? pkg["agents"].filter(isObject) : [];
  if (agents.some((agent) => agent["approval"] !== undefined)) out.push("Approval levels: each Bot uses the permissions you set in OpenBots");
  const connections = Array.isArray(pkg["connections"]) ? pkg["connections"].filter(isObject) : [];
  if (connections.length > 0) out.push(`${connections.length === 1 ? "1 MCP connection" : `${connections.length} MCP connections`} (${connections.map((connection) => clip(String(connection["label"] ?? connection["key"] ?? "?"), 40)).join(", ")}): third-party MCP servers aren't supported`);
  const skills = isObject(pkg["skills"]) && Array.isArray(pkg["skills"]["entries"]) ? pkg["skills"]["entries"].length : 0;
  if (skills > 0) out.push(`${skills === 1 ? "1 bundled skill" : `${skills} bundled skills`}: OpenBots doesn't install bundled skills`);
  const presets = Array.isArray(pkg["presets"]) ? pkg["presets"].length : 0;
  if (presets > 0) out.push(`${presets === 1 ? "1 preset Bot" : `${presets} preset Bots`}`);
  for (const room of rooms) out.push(`The room "${room}": importing makes each member its own Bot, with the room's bulletin in its members' rules; to bring them together, make a group chat from them with New group chat`);
  if (agents.some((agent) => isObject(agent["appearance"]) && agent["appearance"]["avatar"] !== undefined)) out.push("Avatar pictures: each Bot gets the nearest OpenBots color");
  const routines = Array.isArray(pkg["routines"]) ? pkg["routines"].filter(isObject) : [];
  if (routines.some((routine) => ["durationMinutes", "timeoutMinutes", "overlap", "continuity", "runOnStartup"].some((field) => routine[field] !== undefined))) {
    out.push("Routine run settings (duration, timeout, overlap, startup runs)");
  }
  if (["category", "tags", "featured", "proof", "setupMinutes", "outcomes"].some((field) => pkg[field] !== undefined)) out.push("Listing details (category, tags, outcomes, setup time, any revenue claim)");
  return out;
}

// ---- one member → an .openbots.json

/** Their schedule as ours, or why it can't be. Weekdays are 0 (Sunday) to 6. */
function scheduleOf(schedule: Json): RoutineSpec["schedule"] | string {
  const days = (value: unknown) => {
    if (!Array.isArray(value)) return undefined;
    const iso = [...new Set(value.filter((day): day is number => Number.isInteger(day) && day >= 0 && day <= 6).map((day) => (day === 0 ? 7 : day)))].toSorted((a, b) => a - b) as Array<1 | 2 | 3 | 4 | 5 | 6 | 7>;
    return iso.length === 0 || iso.length === 7 ? undefined : iso;
  };
  switch (schedule["type"]) {
    case "daily": {
      if (typeof schedule["time"] !== "string" || !CLOCK.test(schedule["time"])) return "its time isn't HH:MM";
      const weekdays = days(schedule["weekdays"]);
      return { type: "fixed_time", timeOfDay: schedule["time"], ...(weekdays === undefined ? {} : { weekdays }) };
    }
    case "interval": {
      const minutes = schedule["everyMinutes"];
      if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 5 || minutes > 1_440) return "its interval is out of range";
      return { type: "interval", everyMs: minutes * 60_000 };
    }
    case "cron": {
      const expression = typeof schedule["expression"] === "string" ? schedule["expression"].trim().split(/\s+/) : [];
      const zone = typeof schedule["timeZone"] === "string" && /^(?:UTC|[A-Za-z]+(?:\/[A-Za-z0-9_+-]+)+)$/.test(schedule["timeZone"]) ? schedule["timeZone"] : undefined;
      const [minute, hour, dom, month, dow] = expression;
      if (expression.length !== 5 || !/^\d{1,2}$/.test(minute ?? "") || !/^\d{1,2}$/.test(hour ?? "") || dom !== "*" || month !== "*") return "its cron schedule isn't a time of day";
      const hh = Number(hour);
      const mm = Number(minute);
      if (hh > 23 || mm > 59) return "its cron schedule isn't a time of day";
      let weekdays: ReturnType<typeof days>;
      if (dow !== "*") {
        const parsed = (dow ?? "").split(",").flatMap((part) => {
          const range = /^(\d)-(\d)$/.exec(part);
          if (range) return Array.from({ length: Number(range[2]) - Number(range[1]) + 1 }, (_, index) => Number(range[1]) + index);
          return /^\d$/.test(part) ? [Number(part)] : [NaN];
        });
        if (parsed.some((day) => !(day >= 0 && day <= 7))) return "its cron weekdays can't be read";
        weekdays = days(parsed.map((day) => day % 7));
      }
      const timeOfDay = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
      return { type: "fixed_time", timeOfDay, ...(weekdays === undefined ? {} : { weekdays }), ...(zone === undefined ? {} : { timezone: zone }) };
    }
    case "once":
      return "it runs once, at a fixed moment";
    default:
      return "its schedule type isn't known";
  }
}

/**
 * Where a v2 seed note goes: publisher notes become knowledge files under knowledge/notes/, never
 * memory (docs/hld/sharing.md "Seed notes"). Their own rule is MEMORY.md or memory/<topic>.md;
 * the name is cleaned to a bundle path. Returns the path, or why the note can't come along.
 */
function seedPath(path: string): { readonly path: string } | { readonly reason: string } {
  const rest = path === "MEMORY.md" ? "MEMORY.md" : path.startsWith("memory/") ? path.slice("memory/".length) : null;
  if (rest === null) return { reason: "only MEMORY.md and memory/<topic>.md notes travel" };
  const clean = `knowledge/notes/${rest.replace(/[^A-Za-z0-9._-]+/g, "-")}`;
  return bundlePathProblem(clean) === undefined ? { path: clean } : { reason: "its name can't be a plain file name here (a hidden or instruction file name)" };
}

/** A file name from someone else's file, safe to show in one line. */
const shown = (path: string) => JSON.stringify(clip(path.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "?"), 80));

function memberBundle(
  team: NormalTeam,
  agent: NormalAgent,
  index: number,
  asked: ReadonlyArray<TeamApp>,
  meta: { readonly format: MausbotFormat; readonly sourceIntegrity: string; readonly now: string },
): { readonly bundle: string; readonly notes: ReadonlyArray<string> } {
  const lead = agent.key === team.lead;
  const knowledge: Record<string, string> = {};
  const notes: Array<string> = [];
  for (const playbookKey of agent.playbooks) {
    const playbook = team.playbooks.get(playbookKey)!;
    const path = `knowledge/playbooks/${idOf(playbookKey)}.md`;
    knowledge[path] = [`# ${playbook.name}`, "", playbook.summary, "", `Use it for: ${playbook.triggers.join("; ")}.`, "", playbook.instructions, ""].join("\n");
  }
  for (const [path, value] of Object.entries(agent.seed)) {
    const target = seedPath(path);
    if (typeof value !== "string") notes.push(`Seed note ${shown(path)} isn't imported: it isn't text.`);
    else if ("reason" in target) notes.push(`Seed note ${shown(path)} isn't imported: ${target.reason}.`);
    else if (Object.hasOwn(knowledge, target.path)) notes.push(`Seed note ${shown(path)} isn't imported: its cleaned name, ${target.path}, is already another note's.`);
    else knowledge[target.path] = value;
  }
  if (lead && team.examples.length > 0) {
    knowledge["knowledge/examples.md"] = ["# Examples", "", ...team.examples.flatMap((example) => [`## ${example.title}`, "", `Asked: ${example.input}`, "", `What happens: ${example.output}`, ""])].join("\n");
  }
  const teammates = team.agents.filter((other) => other.key !== agent.key);
  const rooms = team.rooms.filter((room) => room.members.includes(agent.key) && room.bulletin !== "");
  const mine = team.routines.filter((routine) => routine.agent === agent.key);
  const rules = [
    `You are ${agent.name}${agent.title === "" ? "" : `, ${agent.title}`}, on the "${team.name}" team${lead ? " (you lead it: the owner comes to you first)" : ""}.`,
    agent.description === "" ? "" : `\n${agent.description}`,
    team.brief === "" ? "" : `\n## The team\n\n${team.brief}`,
    teammates.length === 0 ? "" : `\nYour teammates are Bots of their own: ${teammates.map((other) => `${other.name}${other.title === "" ? "" : ` (${other.title})`}`).join(", ")}. When work is theirs, hand it over with an openbots-handoff block naming them; nothing reaches them until the owner allows it.`,
    ...rooms.map((room) => `\n## ${room.name}\n\n${room.bulletin}`),
    agent.playbooks.length === 0 ? "" : `\n## Playbooks\n\n${agent.playbooks.map((key) => `- knowledge/playbooks/${idOf(key)}.md: ${team.playbooks.get(key)!.name}. ${team.playbooks.get(key)!.summary}`).join("\n")}`,
  ]
    .filter((part) => part !== "")
    .join("\n");
  const starterRoutines: Array<RoutineSpec> = [];
  const routineIds = new Set<string>();
  for (const routine of mine) {
    const schedule = scheduleOf(routine.schedule);
    if (typeof schedule === "string") {
      notes.push(`"${clip(routine.name, 60)}" isn't added: ${schedule}.`);
      continue;
    }
    let id = idOf(routine.key);
    for (let n = 2; routineIds.has(id); n += 1) id = `${idOf(routine.key).slice(0, 44)}-${n}`;
    routineIds.add(id);
    if (routine.prompt.length > 8_000) notes.push(`"${clip(routine.name, 60)}"'s prompt is shortened to 8,000 characters.`);
    if (routine.cloud) notes.push(`"${clip(routine.name, 60)}" ran on Mausbot's cloud; here it runs on this computer.`);
    starterRoutines.push({ id, title: clip(routine.name, 120), prompt: routine.prompt.slice(0, 8_000), schedule });
  }
  const files = Object.fromEntries(Object.entries(knowledge).map(([path, content]) => [path, { integrity: integrityOf(content), size: utf8(content).length }]));
  const spec = {
    specVersion: BOT_SPEC_VERSION,
    id: clip(idOf(`${team.id}-${agent.key}`), 48).replace(/[^a-z0-9]+$/, ""),
    version: team.release,
    name: clip(agent.name, 80),
    ...(agent.title === "" ? {} : { label: roleOf(agent.title) }),
    description: clip(agent.description, 400, true),
    avatar: { shape: AVATAR_SHAPES[index % AVATAR_SHAPES.length]!, color: agent.color ?? "#7c6cf2" },
    ...(agent.expression === "" ? {} : { identity: { vibe: agent.expression } }),
    ...(team.author === null ? {} : { author: team.author }),
    ...(team.license === null ? {} : { license: team.license }),
    persona: { soul: agent.soul.slice(0, 20_000), rules: rules.slice(0, 20_000) },
    starterRoutines,
    requiredConnectors: asked.map((app) => ({ app: app.slug, classes: ["read"], reason: clip(`${app.label}: ${app.reason}`, 400), ...(app.optional ? { optional: true } : {}) })),
    knowledge: Object.keys(knowledge),
    files,
    provenance: { createdWith: `OpenMausBot (${MAUSBOT_FORMAT_NAMES[meta.format]})`, importedFrom: { format: "openmausbot-team", sourceIntegrity: meta.sourceIntegrity, at: meta.now } },
    extensions: { "com.mausbot": { format: meta.format, team: team.id, agent: agent.key, release: team.release } },
  };
  // No `integrity`: the digest would be ours, not the author's, so the preview says "unpinned".
  const bundle = { openbot: OPENBOT_FORMAT, spec, exportedAt: meta.now, files: Object.fromEntries(Object.entries(knowledge).map(([path, content]) => [path, { encoding: "utf8", content }])) };
  const encoded = JSON.stringify(bundle);
  if (encoded.length > MAX_OPENBOT_BYTES) invalid(`${agent.name} is larger than an OpenBots Bot can be`);
  return { bundle: encoded, notes };
}

/** The app names a team asks for, for the summary line. */
export function teamApps(team: TeamImport): ReadonlyArray<string> {
  return [...new Set(team.members.flatMap((member) => member.parsed.spec.requiredConnectors.map((connector) => appName(connector.app))))];
}
