/**
 * MCP tool names: `<app>_<tool>`, snake_case, `[a-z0-9_]` only.
 *
 * Names must be stable (permission rules are keyed on them) and must fit the CLIs' limits. Claude
 * Code and Codex address MCP tools as `mcp__<server>__<tool>`, and model APIs cap tool names at 64
 * characters, so the bare name is capped at `64 - len("mcp__<server>__")`. Over-long or colliding
 * names get a short hash of the original identity, which keeps them deterministic.
 */
import { createHash } from "node:crypto";

/** Prefix the adapter's own tools use; app tools may never claim it. */
export const RESERVED_PREFIX = "connectors_";
export const STATUS_TOOL = "connectors_status";
export const DEFAULT_SERVER_NAME = "connectors";
const QUALIFIED_LIMIT = 64;

/** `getKeys` -> `get_keys`, `users.messages.send` -> `users_messages_send`. */
export const snake = (value: string): string =>
  value
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z0-9])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_+/g, "_");

const shortHash = (value: string): string => createHash("sha256").update(value).digest("hex").slice(0, 8);

/** Max bare tool-name length for a given MCP server key. */
export const maxToolNameLength = (serverName: string): number =>
  QUALIFIED_LIMIT - `mcp__${serverName}__`.length;

/** Validate the MCP server key used in `.mcp.json` / `config.toml` and in permission rules. */
export const validateServerName = (name: string): string => {
  if (!/^[a-z0-9][a-z0-9_-]{0,30}$/.test(name) || name.includes("__")) {
    throw new Error("Server name must be 1-31 chars of [a-z0-9_-], starting with a letter or digit, without '__'");
  }
  return name;
};

const identity = (app: string, tool: string): string => `${app}\u0000${tool}`;

const fit = (base: string, app: string, tool: string, limit: number): string => {
  if (base.length <= limit) return base;
  const suffix = `_${shortHash(identity(app, tool))}`;
  return `${base.slice(0, limit - suffix.length).replace(/_+$/g, "")}${suffix}`;
};

/**
 * The tool part of a name, without the service repeated inside it. Executor's OpenAPI router names
 * a tool `<group>.<leaf>` (group = the first tag, leaf = the operationId), and generated Google
 * specs prefix every operationId with the service and the group again: `users.gmailUsersMessagesSend`,
 * `events.calendarEventsList`. Read as `<group> <app words…> <group> <rest>`, the app words and the
 * repeated group are dropped (`users_messages_send`), so real catalog names fit the length budget
 * without a hash and still say what they do. Nothing else is touched.
 */
export const toolWords = (appSlug: string, toolName: string): string => {
  const words = snake(toolName).split("_").filter((word) => word.length > 0);
  const appWords = new Set(snake(appSlug).split("_").filter((word) => word.length > 0));
  const group = words[0];
  let index = 1;
  while (index < words.length && appWords.has(words[index] as string)) index += 1;
  if (group !== undefined && index > 1 && words[index] === group && index + 1 < words.length) {
    return [group, ...words.slice(index + 1)].join("_");
  }
  return words.join("_");
};

/** The preferred name for one app tool, before collision handling. */
export const baseToolName = (appSlug: string, toolName: string, serverName = DEFAULT_SERVER_NAME): string => {
  const app = snake(appSlug) || "app";
  const tool = toolWords(appSlug, toolName) || "tool";
  return fit(`${app}_${tool}`, appSlug, toolName, maxToolNameLength(serverName));
};

export interface NamedTool {
  readonly app: string;
  readonly tool: string;
  readonly name: string;
}

/**
 * Name every (app, tool) pair. Pairs that would share a name all get a hash suffix, so no name is
 * ambiguous and the result does not depend on listing order. Names in the reserved `connectors_`
 * namespace are also suffixed, so an app can never shadow the adapter's own tools.
 */
export const assignToolNames = (
  pairs: readonly { readonly app: string; readonly tool: string }[],
  serverName = DEFAULT_SERVER_NAME,
): NamedTool[] => {
  const limit = maxToolNameLength(serverName);
  const bases = pairs.map((pair) => baseToolName(pair.app, pair.tool, serverName));
  const counts = new Map<string, number>();
  for (const base of bases) counts.set(base, (counts.get(base) ?? 0) + 1);
  return pairs.map((pair, index) => {
    const base = bases[index] ?? "tool";
    const clash = (counts.get(base) ?? 0) > 1 || base.startsWith(RESERVED_PREFIX);
    if (!clash) return { ...pair, name: base };
    const suffix = `_${shortHash(identity(pair.app, pair.tool))}`;
    return { ...pair, name: `${base.slice(0, limit - suffix.length).replace(/_+$/g, "")}${suffix}` };
  });
};

/** The two MCP server keys a Bot's `.mcp.json` carries: interactive and unattended. */
export const serverKeys = (base: string): { readonly interactive: string; readonly unattended: string } => ({
  interactive: base,
  unattended: `${base}-unattended`,
});

/** Tool names must fit under the longest server key, so both entries expose identical names. */
export const namingServer = (base: string = DEFAULT_SERVER_NAME): string => serverKeys(base).unattended;

/** The name a CLI permission rule uses for one of this server's tools. */
export const qualifiedToolName = (serverName: string, toolName: string): string => `mcp__${serverName}__${toolName}`;
