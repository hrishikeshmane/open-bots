/**
 * `readSources`: the launcher's raw files → the `ImportScan` the control API returns. Runs in the
 * launcher process, so `~/.claude.json` and `config.toml` never leave it: only the names and kinds
 * parsed out of them do. Every text is redacted here (secrets `redactSecrets`) and cut at its cap.
 * Hidden characters are kept, so the plan's lint can see them; the plan strips them before writing.
 */
import { integrityOf } from "../domain/digest.ts";
import { findSecretKinds, redactSecrets } from "../secrets/index.ts";
import { importSites } from "../bots/persona.ts";
import { splitFrontmatter, stringField } from "./frontmatter.ts";
import { childTables, readTomlTables, tableAt, tomlString, type TomlValue } from "./toml.ts";
import {
  IMPORT_LIMITS,
  type FoundItem,
  type FoundKind,
  type FoundMeta,
  type ImportScan,
  type ImportTool,
  type RawImportFile,
  type SkipReason,
  type UnreadFile,
} from "./types.ts";

/** Agent fields that don't carry over to a Bot. */
const DROPPED_AGENT_FIELDS = ["tools", "disallowedTools", "permissionMode", "hooks", "mcpServers", "skills", "memory", "isolation", "background", "maxTurns", "effort", "initialPrompt"];

/** Memory types that are about the person (the rest are about one repository). */
const PERSONAL_MEMORY = new Set(["user", "feedback"]);

const baseName = (path: string) => path.split("/").at(-1) ?? path;
const dirName = (path: string) => path.split("/").slice(0, -1).join("/");
const withoutMd = (name: string) => name.replace(/\.md$/iu, "");

/** "code-improver" → "Code Improver"; a name with spaces or capitals stays as it is. */
export function displayName(name: string): string {
  const trimmed = name.trim();
  if (/[A-Z ]/u.test(trimmed)) return trimmed;
  return trimmed
    .split(/[-_]+/u)
    .filter((part) => part !== "")
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join(" ");
}

function cleanText(raw: string, cap: number): { readonly text: string; readonly cut: boolean; readonly secretKinds: ReadonlyArray<string> } {
  const secretKinds = findSecretKinds(raw);
  const redacted = (secretKinds.length > 0 ? redactSecrets(raw) : raw).trim();
  const chars = [...redacted];
  if (chars.length <= cap) return { text: redacted, cut: false, secretKinds };
  return { text: chars.slice(0, cap).join("").trimEnd(), cut: true, secretKinds };
}

const oneLine = (text: string | undefined, cap = 400): string | undefined => {
  if (text === undefined) return undefined;
  const line = redactSecrets(text).replace(/\s+/gu, " ").trim();
  if (line === "") return undefined;
  return [...line].length > cap ? `${[...line].slice(0, cap - 1).join("")}…` : line;
};

interface Builder {
  readonly items: Array<FoundItem>;
  readonly unread: Array<UnreadFile>;
}

function push(
  out: Builder,
  item: Omit<FoundItem, "key" | "secretKinds" | "meta"> & { readonly key?: string; readonly secretKinds?: ReadonlyArray<string>; readonly meta?: FoundMeta },
) {
  out.items.push({
    ...item,
    key: item.key ?? `${item.tool}:${item.kind}:${item.path}`,
    secretKinds: item.secretKinds ?? [],
    meta: item.meta ?? {},
  });
}

function skipped(out: Builder, file: RawImportFile, kind: FoundKind, skip: SkipReason, name?: string) {
  push(out, { tool: file.tool, kind, path: file.path, hash: integrityOf(file.text), name: name ?? withoutMd(baseName(file.path)), skip });
}

function readAgent(out: Builder, file: RawImportFile) {
  const { data, body, broken } = splitFrontmatter(file.text);
  if (broken) return skipped(out, file, "agent", "unparsed");
  const name = stringField(data, "name");
  const description = stringField(data, "description");
  // Claude Code itself skips an agent without a name or a description.
  if (name === undefined || description === undefined || name.startsWith("-") || name.includes(":")) return skipped(out, file, "agent", "no-name");
  const cleaned = cleanText(body, IMPORT_LIMITS.agentText);
  if (cleaned.text === "") return skipped(out, file, "agent", "no-text", displayName(name));
  const color = stringField(data, "color");
  const model = stringField(data, "model");
  const dropped = DROPPED_AGENT_FIELDS.filter((field) => data !== null && Object.hasOwn(data, field));
  push(out, {
    tool: file.tool,
    kind: "agent",
    path: file.path,
    hash: integrityOf(file.text),
    name: displayName(oneLine(name, 80) ?? name),
    ...(oneLine(description) === undefined ? {} : { description: oneLine(description)! }),
    text: cleaned.text,
    ...(cleaned.cut ? { cut: true } : {}),
    secretKinds: [...new Set([...cleaned.secretKinds, ...findSecretKinds(description)])],
    meta: { ...(color === undefined ? {} : { color: color.toLowerCase() }), ...(model === undefined ? {} : { model: oneLine(model, 80)! }), ...(dropped.length > 0 ? { dropped } : {}) },
  });
}

function readInstructions(out: Builder, file: RawImportFile, name: string) {
  const { data, body, broken } = file.place === "claude-rule" ? splitFrontmatter(file.text) : { data: null, body: file.text, broken: false };
  if (!broken && data !== null && Object.hasOwn(data, "paths")) return skipped(out, file, "instructions", "path-rule", name);
  const cleaned = cleanText(body, IMPORT_LIMITS.instructionsText);
  if (cleaned.text === "") return skipped(out, file, "instructions", "no-text", name);
  const imports = importSites(cleaned.text).length;
  push(out, {
    tool: file.tool,
    kind: "instructions",
    path: file.path,
    hash: integrityOf(file.text),
    name,
    text: cleaned.text,
    ...(cleaned.cut ? { cut: true } : {}),
    secretKinds: cleaned.secretKinds,
    meta: imports > 0 ? { imports } : {},
  });
}

function readMemory(out: Builder, file: RawImportFile, seen: Set<string>) {
  // MEMORY.md is the index Claude keeps; the memories are the topic files beside it.
  if (baseName(file.path) === "MEMORY.md") return;
  const { data, body, broken } = splitFrontmatter(file.text);
  const fallback = withoutMd(baseName(file.path)).replace(/[_-]+/gu, " ");
  const name = oneLine(stringField(data, "name"), 120) ?? fallback;
  if (broken) return skipped(out, file, "memory", "unparsed", name);
  const type = stringField(data, "type")?.toLowerCase();
  const meta: FoundMeta = type === undefined ? {} : { memoryType: type };
  const cleaned = cleanText(body, IMPORT_LIMITS.memoryText);
  const hash = integrityOf(cleaned.text);
  const base = { tool: file.tool, kind: "memory" as const, path: file.path, hash: integrityOf(file.text), name, meta };
  if (type === undefined || !PERSONAL_MEMORY.has(type)) return push(out, { ...base, skip: "project-memory" });
  if (cleaned.text === "") return push(out, { ...base, skip: "no-text" });
  // The same memory saved in two projects comes over once.
  if (seen.has(hash)) return push(out, { ...base, skip: "duplicate" });
  seen.add(hash);
  const description = oneLine(stringField(data, "description"));
  push(out, { ...base, ...(description === undefined ? {} : { description }), text: cleaned.text, ...(cleaned.cut ? { cut: true } : {}), secretKinds: cleaned.secretKinds });
}

function readListed(out: Builder, file: RawImportFile, kind: "skill" | "prompt") {
  const { data } = splitFrontmatter(file.text);
  const fallback = kind === "skill" ? baseName(dirName(file.path)) : withoutMd(baseName(file.path));
  const name = oneLine(stringField(data, "name"), 120) ?? fallback;
  const description = oneLine(stringField(data, "description"));
  push(out, { tool: file.tool, kind, path: file.path, hash: integrityOf(file.text), name, ...(description === undefined ? {} : { description }) });
}

// ---- MCP servers ----------------------------------------------------------------------------

type Transport = NonNullable<FoundMeta["transport"]>;
const TRANSPORTS = new Set(["stdio", "http", "sse", "ws"]);

function hostOf(url: unknown): string | undefined {
  if (typeof url !== "string") return undefined;
  try {
    return new URL(url).host || undefined;
  } catch {
    return undefined;
  }
}

/** The program a stdio server runs, by base name only (never its arguments). */
const programOf = (command: unknown): string | undefined => {
  if (typeof command !== "string" || command.trim() === "") return undefined;
  const first = command.trim().split(/\s+/u)[0]!;
  return baseName(first.replace(/\\/gu, "/")).slice(0, 80);
};

const countKeys = (value: unknown): number => (value !== null && typeof value === "object" && !Array.isArray(value) ? Object.keys(value).length : 0);

function pushServer(
  out: Builder,
  tool: ImportTool,
  path: string,
  name: string,
  shape: { readonly transport: Transport; readonly target: string | undefined; readonly secrets: number; readonly scope: string; readonly disabled: boolean },
) {
  if (out.items.filter((item) => item.kind === "mcp").length >= IMPORT_LIMITS.mcpServers) return;
  const cleanName = oneLine(name, 120) ?? "server";
  push(out, {
    key: `${tool}:mcp:${path}#${shape.scope}:${cleanName}`,
    tool,
    kind: "mcp",
    path,
    // Over what is shown, never over the values a server carries.
    hash: integrityOf(JSON.stringify([cleanName, shape.transport, shape.target ?? "", shape.scope])),
    name: cleanName,
    meta: {
      transport: shape.transport,
      ...(shape.target === undefined ? {} : { target: shape.target }),
      ...(shape.secrets > 0 ? { secrets: shape.secrets } : {}),
      scope: shape.scope,
      ...(shape.disabled ? { disabled: true } : {}),
    },
  });
}

function jsonServer(out: Builder, file: RawImportFile, name: string, entry: unknown, scope: string) {
  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return;
  const server = entry as Record<string, unknown>;
  const declared = typeof server["type"] === "string" ? server["type"].toLowerCase() : undefined;
  const type = declared === "streamable-http" ? "http" : declared;
  const transport: Transport = type === undefined ? (typeof server["command"] === "string" ? "stdio" : "unknown") : TRANSPORTS.has(type) ? (type as Transport) : "unknown";
  const target = transport === "stdio" ? programOf(server["command"]) : hostOf(server["url"]);
  pushServer(out, file.tool, file.path, name, { transport, target, secrets: countKeys(server["env"]) + countKeys(server["headers"]), scope, disabled: server["disabled"] === true });
}

function readClaudeJson(out: Builder, file: RawImportFile) {
  let json: unknown;
  try {
    json = JSON.parse(file.text);
  } catch {
    return skipped(out, file, "mcp", "unparsed", baseName(file.path));
  }
  if (json === null || typeof json !== "object" || Array.isArray(json)) return skipped(out, file, "mcp", "unparsed", baseName(file.path));
  const root = json as Record<string, unknown>;
  const servers = (value: unknown) => (value !== null && typeof value === "object" && !Array.isArray(value) ? Object.entries(value as Record<string, unknown>) : []);
  const scope = file.place === "claude-mcp-json" ? "project" : "user";
  for (const [name, entry] of servers(root["mcpServers"])) jsonServer(out, file, name, entry, scope);
  if (file.place !== "claude-json") return;
  // Local scope: per project. The project's path is never kept.
  for (const [, project] of servers(root["projects"])) {
    if (project === null || typeof project !== "object" || Array.isArray(project)) continue;
    for (const [name, entry] of servers((project as Record<string, unknown>)["mcpServers"])) jsonServer(out, file, name, entry, "local");
  }
}

const AGENT_SETTINGS = new Set(["enabled", "max_concurrent_threads_per_session", "max_threads", "max_depth", "default_subagent_model", "default_subagent_reasoning_effort"]);

/** The role layers a config.toml names (`[agents.<name>] config_file`), relative ones only, `..` refused. */
export function codexRoleFiles(configText: string): ReadonlyArray<string> {
  const tables = readTomlTables(configText);
  return childTables(tables, ["agents"])
    .filter((name) => !AGENT_SETTINGS.has(name))
    .flatMap((name) => {
      const file = tomlString(tableAt(tables, ["agents", name])["config_file"]);
      return file !== undefined && relativeInside(file) ? [normalizeRelative(file)] : [];
    });
}

const relativeInside = (file: string) => file !== "" && !file.startsWith("/") && !file.startsWith("~") && !/^[A-Za-z]:/u.test(file) && !file.split(/[\\/]/u).includes("..");
const normalizeRelative = (file: string) => file.replace(/\\/gu, "/").split("/").filter((part) => part !== "" && part !== ".").join("/");

function readCodexConfig(out: Builder, file: RawImportFile, roles: ReadonlyMap<string, RawImportFile>) {
  const tables = readTomlTables(file.text);
  for (const name of childTables(tables, ["mcp_servers"])) {
    const server = tableAt(tables, ["mcp_servers", name]);
    const command = tomlString(server["command"]);
    const url = tomlString(server["url"]);
    const transport: Transport = command !== undefined ? "stdio" : url !== undefined ? "http" : "unknown";
    const target = command !== undefined ? programOf(command) : hostOf(url);
    const secrets = countKeys(server["env"]) + countKeys(server["http_headers"]) + countKeys(server["env_http_headers"]);
    pushServer(out, file.tool, file.path, name, { transport, target, secrets, scope: "user", disabled: server["enabled"] === false });
  }
  const folder = dirName(file.path);
  for (const name of childTables(tables, ["agents"])) {
    if (AGENT_SETTINGS.has(name)) continue;
    const agent = tableAt(tables, ["agents", name]);
    const configFile = tomlString(agent["config_file"]);
    const path = configFile !== undefined && relativeInside(configFile) ? [folder, normalizeRelative(configFile)].filter((part) => part !== "").join("/") : file.path;
    const key = `codex:agent:${file.path}#${name}`;
    const base = { key, tool: file.tool, kind: "agent" as const, path, name: displayName(oneLine(name, 80) ?? name) };
    const role = configFile === undefined ? undefined : roles.get(path);
    if (role === undefined) {
      push(out, { ...base, hash: integrityOf(JSON.stringify(agent)), skip: "no-text" });
      continue;
    }
    const layer = readTomlTables(role.text).get("") ?? {};
    const instructions = tomlString(layer["developer_instructions"] as TomlValue | undefined) ?? "";
    const cleaned = cleanText(instructions, IMPORT_LIMITS.agentText);
    const description = oneLine(tomlString(agent["description"]) ?? tomlString(layer["description"] as TomlValue | undefined));
    const model = tomlString(layer["model"] as TomlValue | undefined);
    const hash = integrityOf(`${JSON.stringify(agent)}\n${role.text}`);
    if (cleaned.text === "") {
      push(out, { ...base, hash, skip: "no-text" });
      continue;
    }
    push(out, {
      ...base,
      hash,
      ...(description === undefined ? {} : { description }),
      text: cleaned.text,
      ...(cleaned.cut ? { cut: true } : {}),
      secretKinds: cleaned.secretKinds,
      meta: model === undefined ? {} : { model: oneLine(model, 80)! },
    });
  }
}

// ---- the scan ---------------------------------------------------------------------------------

const PLACE_ORDER = ["claude-agent", "codex-config", "claude-instructions", "claude-rule", "codex-instructions", "claude-memory", "claude-skill", "codex-skill", "codex-prompt", "claude-json", "claude-mcp-json", "codex-role"];

/** The launcher's files → what was found. Never throws on a file's content. */
export function readSources(
  files: ReadonlyArray<RawImportFile>,
  unread: ReadonlyArray<UnreadFile> = [],
  tools: ImportScan["tools"] = [],
): ImportScan {
  const out: Builder = { items: [], unread: [...unread] };
  const ordered = [...files].sort((a, b) => PLACE_ORDER.indexOf(a.place) - PLACE_ORDER.indexOf(b.place) || a.path.localeCompare(b.path));
  const roles = new Map(files.filter((file) => file.place === "codex-role").map((file) => [file.path, file]));
  const memories = new Set<string>();
  for (const file of ordered) {
    switch (file.place) {
      case "claude-agent":
        readAgent(out, file);
        break;
      case "claude-instructions":
        readInstructions(out, file, "CLAUDE.md");
        break;
      case "claude-rule":
        readInstructions(out, file, `rules/${baseName(file.path)}`);
        break;
      case "codex-instructions":
        readInstructions(out, file, baseName(file.path));
        break;
      case "claude-memory":
        readMemory(out, file, memories);
        break;
      case "claude-skill":
      case "codex-skill":
        readListed(out, file, "skill");
        break;
      case "codex-prompt":
        readListed(out, file, "prompt");
        break;
      case "claude-json":
      case "claude-mcp-json":
        readClaudeJson(out, file);
        break;
      case "codex-config":
        readCodexConfig(out, file, roles);
        break;
      case "codex-role":
        break;
    }
  }
  // Two agents with one name (Claude's identity is the name): the first stays.
  const names = new Set<string>();
  const items = out.items.map((item) => {
    if (item.kind !== "agent" || item.skip !== undefined) return item;
    const folded = item.name.toLowerCase();
    if (names.has(folded)) return { ...item, skip: "duplicate" as const };
    names.add(folded);
    return item;
  });
  return { scanVersion: 1, tools: [...tools], items, unread: out.unread };
}
