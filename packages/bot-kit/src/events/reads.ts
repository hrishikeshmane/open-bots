/**
 * What the events worker may call: per filter, the read it makes, and the ONLY tools it may use for
 * it (list, search and get tools, by exact name). The launcher picks the first candidate the
 * connected app lists as a query, then checks the call with `assertReadCall` right before it goes
 * to Executor: anything else (an unknown name, a write verb, a tool the catalog calls a mutation)
 * is refused in code. The poller holds the read scope; the Bot gets no grant from it.
 *
 * Tool names follow each app's own API: GitHub's REST operations as Executor's OpenAPI apps name them
 * (`issues.listForRepo`), and the vendors' MCP servers (`list_issues`). Several spellings are listed
 * per read because Executor's naming of an imported spec isn't fixed; every one is a read.
 */
import * as Schema from "effect/Schema";

import type { EventApp, EventFilter } from "./types.ts";

export type EventRead = "github.issues" | "github.pulls" | "github.reviews" | "linear.issues" | "sentry.issues";

/** The read-only tools per read, in the order the worker tries them. */
export const READ_TOOLS: Readonly<Record<EventRead, ReadonlyArray<string>>> = {
  "github.issues": ["issues.listForRepo", "issues/list-for-repo", "issues_list_for_repo", "list_issues"],
  "github.pulls": ["pulls.list", "pulls/list", "pulls_list", "list_pull_requests"],
  "github.reviews": ["search.issuesAndPullRequests", "search/issues-and-pull-requests", "search_issues_and_pull_requests", "search_pull_requests", "search_issues"],
  "linear.issues": ["list_issues", "issues.list", "listIssues", "search_issues"],
  "sentry.issues": ["list_issues", "find_issues", "search_issues", "issues.list", "listAProjectsIssues"],
};

/** The app each read belongs to. */
export const READ_APP: Readonly<Record<EventRead, EventApp>> = {
  "github.issues": "github",
  "github.pulls": "github",
  "github.reviews": "github",
  "linear.issues": "linear",
  "sentry.issues": "sentry",
};

/** Words no read tool's name carries (checked on every segment of the name, any case). */
const WRITE_WORDS = /(create|update|delete|remove|send|post|put|patch|merge|close|reopen|add|set|archive|assign|lock|unlock|edit|write|upload|move|transfer|rename|resolve|mute|ignore|dismiss|approve|submit|cancel|run|trigger|dispatch|enable|disable|star|fork|comment|react|label|subscribe|replace|import|export|install|invite|revoke|rotate)/i;
/** Every read tool's name names its verb: list, search, get or find. */
const READ_VERB = /(^|[._/-])(list|search|get|find)/i;

const ALL_READ_TOOLS: ReadonlySet<string> = new Set(Object.values(READ_TOOLS).flat());

/** Whether a tool name is one the poller may ever call (exact, allowlisted, a read verb, no write word). */
export function isAllowedReadTool(name: string): boolean {
  if (!ALL_READ_TOOLS.has(name)) return false;
  if (!READ_VERB.test(name)) return false;
  // `search.issuesAndPullRequests`: the verb is in the first segment; any write word anywhere refuses it.
  return !name.split(/[._/-]/).some((segment) => WRITE_WORDS.test(segment));
}

export class ReadRefused extends Schema.TaggedError<ReadRefused>()("ReadRefused", { message: Schema.String }) {
  readonly code = "read_refused";
}

/**
 * The check before every call: the tool must be on this read's list, a read by name, and a query in
 * the connected app's catalog (`kind`). Throws ReadRefused otherwise.
 */
export function assertReadCall(call: { readonly read: EventRead; readonly tool: string; readonly kind: string }): void {
  const list = READ_TOOLS[call.read];
  if (list === undefined) throw new ReadRefused({ message: `not a read the events worker makes: ${String(call.read)}` });
  if (!list.includes(call.tool)) throw new ReadRefused({ message: `${call.tool} is not on the read list for ${call.read}` });
  if (!isAllowedReadTool(call.tool)) throw new ReadRefused({ message: `${call.tool} is not a read-only tool` });
  if (call.kind !== "query") throw new ReadRefused({ message: `${call.tool} is not a query in this app's catalog` });
}

/** One read the worker makes for a filter: which, and its input. */
export interface ReadCall {
  readonly read: EventRead;
  readonly input: Readonly<Record<string, unknown>>;
}

const splitRepo = (repo: string) => {
  const [owner = "", name = ""] = repo.split("/");
  return { owner, repo: name };
};

/** The read (with its input) a filter needs. Inputs name every common spelling; unknown ones are ignored by the apps. */
export function readCallFor(filter: EventFilter): ReadCall {
  switch (filter.app) {
    case "github": {
      const { owner, repo } = splitRepo(filter.repo);
      if (filter.kind === "issue") return { read: "github.issues", input: { owner, repo, state: "open", sort: "created", direction: "desc", per_page: 50, ...(filter.label ? { labels: filter.label } : {}) } };
      if (filter.kind === "pr") return { read: "github.pulls", input: { owner, repo, state: "open", sort: "created", direction: "desc", per_page: 50 } };
      return { read: "github.reviews", input: { q: `is:pr is:open review-requested:@me repo:${filter.repo}`, sort: "updated", order: "desc", per_page: 50 } };
    }
    case "linear":
      return { read: "linear.issues", input: { team: filter.team, ...(filter.kind === "assigned" ? { assignee: "me" } : {}), orderBy: "updatedAt", limit: 50 } };
    case "sentry": {
      const [org, project] = filter.project.includes("/") ? filter.project.split("/") : [null, filter.project];
      return { read: "sentry.issues", input: { ...(org ? { organizationSlug: org } : {}), projectSlug: project, query: "is:unresolved", sort: "date", limit: 50 } };
    }
  }
}

/** The first of a read's tools the app lists as a query (`tools`: Executor's names with their kind), or null. */
export function pickReadTool(read: EventRead, tools: ReadonlyArray<{ readonly appTool: string; readonly kind: string }>): string | null {
  for (const name of READ_TOOLS[read]) {
    const tool = tools.find((candidate) => candidate.appTool === name);
    if (tool !== undefined && tool.kind === "query" && isAllowedReadTool(name)) return name;
  }
  return null;
}

/** Which of our three apps an Executor app is: its catalog package, else its slug or name. */
export function eventAppOf(app: { readonly slug?: string | null; readonly name?: string | null; readonly copiedFrom?: string | null }): EventApp | null {
  const fromPackage = /^@executor\.sh\/(github|linear|sentry)$/.exec(app.copiedFrom ?? "")?.[1];
  if (fromPackage) return fromPackage as EventApp;
  for (const candidate of [app.slug, app.name]) {
    const folded = (candidate ?? "").toLowerCase().replace(/[^a-z]/g, "");
    if (folded === "github" || folded === "linear" || folded === "sentry") return folded;
  }
  return null;
}
