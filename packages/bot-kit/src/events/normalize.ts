/**
 * A read tool's answer as EventItems. Answers come in several wrappings (an MCP tool's
 * `content[].text` JSON or `structuredContent`, an OpenAPI app's body, `{ items }`, `{ nodes }`,
 * GitHub search's `{ items }`), so each is unwrapped first; anything that doesn't read is skipped,
 * never guessed. Pure.
 */
import type { EventRead } from "./reads.ts";
import type { EventFilter, EventItem } from "./types.ts";

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const str = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : typeof value === "number" ? String(value) : null);
const LIST_KEYS = ["items", "issues", "nodes", "data", "results", "pullRequests", "pulls", "value", "body"];

/** The array of records an answer holds, through its wrappings (at most a few levels). */
export function recordsOf(value: unknown, depth = 0): ReadonlyArray<Record<string, unknown>> {
  if (depth > 5) return [];
  if (Array.isArray(value)) {
    // An MCP `content` array: its text parts' JSON.
    if (value.length > 0 && value.every((part) => isRecord(part) && part.type === "text" && typeof part.text === "string")) {
      return value.flatMap((part) => {
        try {
          return recordsOf(JSON.parse((part as { text: string }).text) as unknown, depth + 1);
        } catch {
          return [];
        }
      });
    }
    return value.filter(isRecord);
  }
  if (typeof value === "string") {
    try {
      return recordsOf(JSON.parse(value) as unknown, depth + 1);
    } catch {
      return [];
    }
  }
  if (!isRecord(value)) return [];
  if (value.structuredContent !== undefined) return recordsOf(value.structuredContent, depth + 1);
  if (Array.isArray(value.content)) return recordsOf(value.content, depth + 1);
  for (const key of LIST_KEYS) if (value[key] !== undefined && (Array.isArray(value[key]) || isRecord(value[key]) || typeof value[key] === "string")) return recordsOf(value[key], depth + 1);
  return [];
}

const labelsOf = (value: unknown): ReadonlyArray<string> => {
  const list = Array.isArray(value) ? value : isRecord(value) && Array.isArray(value.nodes) ? value.nodes : [];
  return list.map((label) => (typeof label === "string" ? label : isRecord(label) ? str(label.name) : null)).filter((label): label is string => label !== null);
};

/** `owner/repo` from a GitHub URL (`html_url`, `repository_url`), else null. */
function repoOfUrl(value: unknown): string | null {
  const text = str(value);
  if (text === null) return null;
  const match = /github\.com\/(?:repos\/)?([^/\s]+)\/([^/\s#?]+)/.exec(text) ?? /\/repos\/([^/\s]+)\/([^/\s#?]+)/.exec(text);
  return match ? `${match[1]}/${match[2]}` : null;
}

function githubItem(record: Record<string, unknown>, kind: "issue" | "pr" | "review", filter: Extract<EventFilter, { app: "github" }>): EventItem | null {
  const number = str(record.number);
  const title = str(record.title);
  if (number === null || title === null) return null;
  const repo = (isRecord(record.repository) ? str(record.repository.full_name) : null) ?? (isRecord(record.base) && isRecord(record.base.repo) ? str(record.base.repo.full_name) : null) ?? repoOfUrl(record.repository_url) ?? repoOfUrl(record.html_url) ?? repoOfUrl(record.url);
  const scope = repo ?? null;
  return {
    id: `github:${kind}:${(scope ?? filter.repo).toLowerCase()}#${number}`,
    app: "github",
    kind,
    scope,
    title,
    url: str(record.html_url) ?? str(record.url),
    ref: `#${number}`,
    labels: labelsOf(record.labels),
    author: isRecord(record.user) ? str(record.user.login) : str(record.author),
    at: str(record.created_at) ?? str(record.createdAt) ?? str(record.updated_at),
  };
}

function linearItem(record: Record<string, unknown>, filter: Extract<EventFilter, { app: "linear" }>): EventItem | null {
  const id = str(record.id);
  const title = str(record.title);
  if (id === null || title === null) return null;
  const team = isRecord(record.team) ? record.team : null;
  const scope = (team ? str(team.key) : null) ?? str(record.teamKey) ?? (typeof record.team === "string" ? record.team : null) ?? (str(record.identifier)?.split("-")[0] ?? null);
  const updatedAt = str(record.updatedAt) ?? str(record.updated_at) ?? str(record.createdAt);
  const assignee = record.assignee;
  const assignedToMe = isRecord(assignee) && typeof assignee.isMe === "boolean" ? assignee.isMe : isRecord(assignee) || typeof assignee === "string" ? null : assignee === null ? false : null;
  const changed = filter.kind === "changed";
  return {
    id: changed ? `linear:changed:${id}@${updatedAt ?? "?"}` : `linear:assigned:${id}`,
    app: "linear",
    kind: filter.kind,
    scope,
    scopeName: team ? str(team.name) : null,
    title,
    url: str(record.url),
    ref: str(record.identifier),
    labels: labelsOf(record.labels ?? record.labelNames),
    author: isRecord(record.creator) ? str(record.creator.name) : str(record.creator),
    at: changed ? updatedAt : (updatedAt ?? str(record.createdAt)),
    assignedToMe,
  };
}

function sentryItem(record: Record<string, unknown>): EventItem | null {
  const id = str(record.id);
  const title = str(record.title) ?? str(record.culprit);
  if (id === null || title === null) return null;
  const project = isRecord(record.project) ? (str(record.project.slug) ?? str(record.project.name)) : (str(record.project) ?? str(record.projectSlug));
  return {
    id: `sentry:issue:${id}`,
    app: "sentry",
    kind: "issue",
    scope: project ?? null,
    title,
    url: str(record.permalink) ?? str(record.url),
    ref: str(record.shortId),
    labels: [],
    author: null,
    at: str(record.firstSeen) ?? str(record.first_seen) ?? str(record.dateCreated),
  };
}

/** The answer of `read` for `filter`, as items (unreadable records skipped). */
export function eventItems(read: EventRead, value: unknown, filter: EventFilter): ReadonlyArray<EventItem> {
  const records = recordsOf(value);
  const items: EventItem[] = [];
  for (const record of records) {
    let item: EventItem | null = null;
    if (filter.app === "github") {
      // GitHub's issue list includes pull requests (`pull_request`): an issue trigger skips them.
      if (read === "github.issues" && record.pull_request !== undefined) continue;
      item = githubItem(record, read === "github.pulls" ? "pr" : read === "github.reviews" ? "review" : "issue", filter);
    } else if (filter.app === "linear") item = linearItem(record, filter);
    else item = sentryItem(record);
    if (item !== null) items.push(item);
  }
  return items;
}
