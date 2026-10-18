/**
 * Build the Bot's tool catalog: which apps it may see, which of their tools are exposed under which
 * names, how each is classified, and what is filtered out (and why).
 *
 * Default-deny at every step:
 *  - apps not on the Bot's allowlist are never listed;
 *  - Executor's management app (owner `executor-local`, slug `executor`) is blocked even when
 *    allowlisted, and so is any app that requires the management app's provider (its API key);
 *  - apps of other owners, ambiguous slugs, undeployed or failing apps expose nothing;
 *  - tools an override denies are filtered and listed so the rules generator can deny them too.
 */
import {
  BackendError,
  NOT_CONNECTED_TAGS,
  type BackendApp,
  type BackendRequirement,
  type BackendTool,
  type ConnectorBackend,
  type ToolListing,
} from "./backend/backend.ts";
import { EXECUTOR_MANAGEMENT_OWNERS } from "./backend/executor.ts";
import { classifyTool, EMPTY_OVERRIDES, findOverride, type Classification, type Overrides } from "./classify.ts";
import { assignToolNames, namingServer } from "./naming.ts";
import {
  permissionFor,
  type AllowedApp,
  type AppStatus,
  type JsonObject,
  type ToolAnnotations,
  type ToolClass,
} from "./types.ts";

export interface ExposedTool {
  /** MCP tool name, `<app>_<tool>`. */
  readonly name: string;
  readonly app: string;
  readonly appId: string;
  readonly appName: string;
  /** The backend's tool name. */
  readonly appTool: string;
  readonly description: string;
  readonly inputSchema: JsonObject;
  /** The backend schema's root was not an object; arguments arrive under `input`. */
  readonly wrapped: boolean;
  readonly kind: "query" | "mutation";
  readonly classification: Classification;
  readonly permission: "allow" | "ask";
  readonly annotations: ToolAnnotations;
  /** Account pin from the allowlist (`slug@account`), checked again on every call. */
  readonly account?: string;
}

export interface FilteredTool {
  readonly name: string;
  readonly app: string;
  readonly appTool: string;
  readonly class: ToolClass;
  /** `override:deny`, `class_not_allowed:<class>` or `name_collision`. */
  readonly reason: string;
}

export interface Catalog {
  readonly tools: readonly ExposedTool[];
  readonly filtered: readonly FilteredTool[];
  readonly apps: readonly AppStatus[];
  readonly builtAt: number;
}

export interface CatalogOptions {
  readonly overrides?: Overrides;
  /** Longest MCP server key the tool names must fit under (default `connectors-unattended`). */
  readonly serverName?: string;
  /** Only apps of this owner are eligible. Executor local uses `local`. */
  readonly owner?: string;
  /** e.g. `https://bots.example/connect/{app}`; `{app}` is replaced with the slug. */
  readonly connectUrl?: string;
  readonly signal?: AbortSignal;
  readonly now?: () => number;
  /** Called with each app's tool listing (e.g. to read which accounts it ran with). */
  readonly onListing?: (listing: ToolListing) => void;
}

const DESCRIPTION_LIMIT = 1000;
const MANAGEMENT_SLUGS = new Set(["executor"]);

const isManagement = (app: BackendApp): boolean =>
  EXECUTOR_MANAGEMENT_OWNERS.has(app.owner) || MANAGEMENT_SLUGS.has(app.slug);

const connectUrlFor = (template: string | undefined, slug: string): string | undefined =>
  template === undefined ? undefined : template.replaceAll("{app}", encodeURIComponent(slug));

const status = (
  options: CatalogOptions,
  entry: AllowedApp,
  state: AppStatus["state"],
  fields: { name?: string; tools?: number; reason?: string } = {},
): AppStatus => {
  const label = fields.name ?? entry.slug;
  const hint = (() => {
    switch (state) {
      case "connected":
        return undefined;
      case "not_connected":
        return `${label} is not connected yet. Ask the user to connect it in OpenBots (Connect apps → ${label}). Do not try to connect it yourself.`;
      case "unhealthy":
        return fields.reason !== undefined && /OAuth|Credentials|AccountNotFound/.test(fields.reason)
          ? `${label} needs the user to sign in again (Connect apps → ${label} → Reconnect).`
          : `${label} is unavailable right now (${fields.reason ?? "unknown"}). Tell the user; do not try to fix it yourself.`;
      case "not_installed":
        return `${label} is not installed. Ask the user to add it in OpenBots (Connect apps).`;
      case "blocked":
        return `${label} is not available to Bots.`;
    }
  })();
  const url = state === "connected" || state === "blocked" ? undefined : connectUrlFor(options.connectUrl, entry.slug);
  return {
    app: entry.slug,
    ...(fields.name === undefined ? {} : { name: fields.name }),
    state,
    tools: fields.tools ?? 0,
    ...(fields.reason === undefined ? {} : { reason: fields.reason }),
    ...(hint === undefined ? {} : { hint }),
    ...(url === undefined ? {} : { connectUrl: url }),
  };
};

/** MCP needs an object root. Wrap anything else as `{ input: <schema> }`. */
const normalizeSchema = (schema: JsonObject): { schema: JsonObject; wrapped: boolean } => {
  const type = schema.type;
  if (type === "object" || (type === undefined && (schema.properties !== undefined || Object.keys(schema).length === 0))) {
    return { schema: type === undefined ? { ...schema, type: "object" } : schema, wrapped: false };
  }
  const { $defs, definitions, $schema: _schema, ...rest } = schema;
  return {
    schema: {
      type: "object",
      properties: { input: rest },
      required: ["input"],
      ...($defs === undefined ? {} : { $defs }),
      ...(definitions === undefined ? {} : { definitions }),
    },
    wrapped: true,
  };
};

/** Flatten requirement -> account IDs. */
const accountIds = (listing: ToolListing): string[] => Object.values(listing.accounts).flat();

/** A pinned app is usable only when every account it runs with is the pinned one. */
export const pinSatisfied = (pin: string | undefined, accounts: Readonly<Record<string, readonly string[]>>): boolean => {
  if (pin === undefined) return true;
  const ids = Object.values(accounts).flat();
  return ids.length > 0 && ids.every((id) => id === pin);
};

const describe = (appName: string, tool: BackendTool, classification: Classification): string => {
  const cls = classification.class;
  const gate = cls === "read" ? "" : ", asks the user first";
  const text = (tool.description || tool.title || tool.name).replace(/\s+/g, " ").trim();
  const full = `[${cls}${gate}] ${appName}: ${text}`;
  return full.length > DESCRIPTION_LIMIT ? `${full.slice(0, DESCRIPTION_LIMIT - 1)}…` : full;
};

interface Candidate {
  readonly entry: AllowedApp;
  readonly app: BackendApp;
  readonly tool: BackendTool;
  readonly classification: Classification;
  /** Set when the tool is hidden (and denied in generated rules). */
  readonly hidden?: string;
}

const classify = (entry: AllowedApp, tool: BackendTool, overrides: Overrides): Classification =>
  classifyTool(
    {
      app: entry.slug,
      name: tool.name,
      description: tool.description,
      ...(tool.readOnly === undefined ? {} : { readOnly: tool.readOnly }),
      ...(tool.annotations === undefined ? {} : { annotations: tool.annotations }),
      ...(tool.tags === undefined ? {} : { tags: tool.tags }),
      ...(tool.meta === undefined ? {} : { meta: tool.meta }),
    },
    overrides,
  );

export const buildCatalog = async (
  backend: ConnectorBackend,
  allowlist: readonly AllowedApp[],
  options: CatalogOptions = {},
): Promise<Catalog> => {
  const overrides = options.overrides ?? EMPTY_OVERRIDES;
  const serverName = options.serverName ?? namingServer();
  const owner = options.owner ?? "local";
  const now = options.now ?? Date.now;
  const apps: AppStatus[] = [];
  const candidates: Candidate[] = [];

  let all: readonly BackendApp[];
  try {
    all = allowlist.length === 0 ? [] : await backend.listApps(options.signal);
  } catch (error) {
    const reason = error instanceof BackendError ? error.tag : "backend_error";
    return {
      tools: [],
      filtered: [],
      apps: allowlist.map((entry) => status(options, entry, "unhealthy", { reason })),
      builtAt: now(),
    };
  }

  // Providers that carry the management app's credentials; an app requiring one is blocked too.
  const managementProviders = new Set(
    all.filter(isManagement).flatMap((app) => app.requirements.map((req) => req.provider)).filter((p) => p !== ""),
  );

  for (const entry of allowlist) {
    const matches = all.filter((app) => app.slug === entry.slug);
    if (matches.some(isManagement) || MANAGEMENT_SLUGS.has(entry.slug)) {
      apps.push(status(options, entry, "blocked", { reason: "management_app" }));
      continue;
    }
    const eligible = matches.filter((app) => app.owner === owner);
    if (eligible.length === 0) {
      apps.push(status(options, entry, "not_installed", { reason: "not_found" }));
      continue;
    }
    if (eligible.length > 1) {
      apps.push(status(options, entry, "unhealthy", { reason: "ambiguous_slug" }));
      continue;
    }
    const app = eligible[0] as BackendApp;
    if (app.requirements.some((req) => managementProviders.has(req.provider))) {
      apps.push(status(options, entry, "blocked", { name: app.name, reason: "management_credentials" }));
      continue;
    }
    if (!app.deployed) {
      apps.push(status(options, entry, "unhealthy", { name: app.name, reason: "AppNotDeployed" }));
      continue;
    }
    let listing: ToolListing;
    try {
      listing = await backend.listTools(app, options.signal);
      options.onListing?.(listing);
    } catch (error) {
      const tag = error instanceof BackendError ? error.tag : "backend_error";
      apps.push(status(options, entry, NOT_CONNECTED_TAGS.has(tag) ? "not_connected" : "unhealthy", { name: app.name, reason: tag }));
      continue;
    }
    if (entry.account !== undefined && !pinSatisfied(entry.account, listing.accounts)) {
      apps.push(status(options, entry, "unhealthy", { name: app.name, reason: "account_mismatch" }));
      continue;
    }
    if (listing.tools.length === 0 && listing.routerErrors.length > 0) {
      apps.push(status(options, entry, "unhealthy", { name: app.name, reason: `router_errors: ${listing.routerErrors.join("; ")}` }));
      continue;
    }
    // An app that declares account requirements but listed with no account is not connected.
    if (app.requirements.length > 0 && accountIds(listing).length === 0) {
      apps.push(status(options, entry, "not_connected", { name: app.name, reason: "AccountRequired" }));
      continue;
    }
    let exposed = 0;
    for (const tool of listing.tools) {
      const classification = classify(entry, tool, overrides);
      const override = findOverride(overrides, entry.slug, tool.name);
      // The Bot's per-app ceiling: classes not granted for this app are hidden and denied.
      const hidden =
        override?.deny === true
          ? "override:deny"
          : entry.classes.includes(classification.class)
            ? undefined
            : `class_not_allowed:${classification.class}`;
      candidates.push({ entry, app, tool, classification, ...(hidden === undefined ? {} : { hidden }) });
      if (hidden === undefined) exposed += 1;
    }
    const degraded = listing.routerErrors.length > 0 ? `degraded: ${listing.routerErrors.join("; ")}` : undefined;
    apps.push(
      status(options, entry, "connected", {
        name: app.name,
        tools: exposed,
        ...(degraded === undefined ? {} : { reason: degraded }),
      }),
    );
  }

  // Names are assigned over every tool, hidden ones included, so deny rules use stable names.
  const names = assignToolNames(
    candidates.map((c) => ({ app: c.entry.slug, tool: c.tool.name })),
    serverName,
  );
  const seen = new Set<string>();
  const tools: ExposedTool[] = [];
  const filtered: FilteredTool[] = [];
  candidates.forEach((candidate, index) => {
    const name = names[index]?.name ?? "";
    const { classification } = candidate;
    const filter = (reason: string) =>
      filtered.push({ name, app: candidate.entry.slug, appTool: candidate.tool.name, class: classification.class, reason });
    if (candidate.hidden !== undefined) return void filter(candidate.hidden);
    if (seen.has(name)) return void filter("name_collision");
    seen.add(name);
    const { schema, wrapped } = normalizeSchema(candidate.tool.inputSchema);
    const cls = classification.class;
    tools.push({
      name,
      app: candidate.entry.slug,
      appId: candidate.app.id,
      appName: candidate.app.name,
      appTool: candidate.tool.name,
      description: describe(candidate.app.name, candidate.tool, classification),
      inputSchema: schema,
      wrapped,
      kind: candidate.tool.readOnly === true ? "query" : "mutation",
      classification,
      permission: permissionFor(cls),
      annotations: {
        title: `${candidate.app.name}: ${candidate.tool.title ?? candidate.tool.name}`,
        readOnlyHint: cls === "read",
        destructiveHint: cls === "destructive" || cls === "financial",
        openWorldHint: true,
      },
      ...(candidate.entry.account === undefined ? {} : { account: candidate.entry.account }),
    });
  });
  tools.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  filtered.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { tools, filtered, apps, builtAt: now() };
};

/** One app as the grant editor sees it (`connectors-mcp catalog`). */
export interface GrantableApp {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  /** As a Bot granted every class of this app alone would see it. */
  readonly state: AppStatus["state"];
  readonly reason?: string;
  readonly requirements: readonly BackendRequirement[];
  /** Requirement name -> account IDs the listing ran with (none until connected). */
  readonly accounts: Readonly<Record<string, readonly string[]>>;
  readonly tools: readonly {
    readonly name: string;
    readonly qualifiedName: string;
    readonly appTool: string;
    readonly title: string;
    readonly class: ToolClass;
    readonly tags: readonly ToolClass[];
    readonly kind: "query" | "mutation";
  }[];
  /** Tools never exposed (override deny, name collisions), by name. */
  readonly filtered: readonly { readonly name: string; readonly appTool: string; readonly class: ToolClass; readonly reason: string }[];
  /** Exposed tools per class. */
  readonly classes: Readonly<Record<ToolClass, number>>;
}

export interface GrantableCatalog {
  readonly version: 1;
  readonly owner: string;
  readonly apps: readonly GrantableApp[];
  /** Set when the backend could not be listed at all. */
  readonly error?: string;
}

const ALL_CLASSES: readonly ToolClass[] = ["read", "write", "outbound", "destructive", "financial"];

/**
 * Every app of the owner a Bot could be granted (the management app, apps needing its
 * credentials, other owners' apps and ambiguous slugs are left out), each catalogued the way a
 * Bot granted that app alone, every class, would see it: the names, classes and filtering
 * `rules` uses.
 */
export const grantableCatalog = async (
  backend: ConnectorBackend,
  options: CatalogOptions & { readonly qualify?: (tool: string) => string } = {},
): Promise<GrantableCatalog> => {
  const owner = options.owner ?? "local";
  let all: readonly BackendApp[];
  try {
    all = await backend.listApps(options.signal);
  } catch (error) {
    return { version: 1, owner, apps: [], error: error instanceof BackendError ? error.tag : "backend_error" };
  }
  const managementProviders = new Set(
    all.filter(isManagement).flatMap((app) => app.requirements.map((req) => req.provider)).filter((p) => p !== ""),
  );
  const slugCounts = new Map<string, number>();
  for (const app of all) if (app.owner === owner) slugCounts.set(app.slug, (slugCounts.get(app.slug) ?? 0) + 1);
  const eligible = all.filter(
    (app) =>
      app.owner === owner &&
      !isManagement(app) &&
      !app.requirements.some((req) => managementProviders.has(req.provider)) &&
      slugCounts.get(app.slug) === 1,
  );
  const qualify = options.qualify ?? ((tool: string) => `mcp__connectors__${tool}`);
  const apps: GrantableApp[] = [];
  for (const app of [...eligible].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))) {
    let accounts: Readonly<Record<string, readonly string[]>> = {};
    const catalog = await buildCatalog(backend, [{ slug: app.slug, classes: ALL_CLASSES }], {
      ...options,
      onListing: (listing) => {
        accounts = listing.accounts;
      },
    });
    const status = catalog.apps[0];
    const classes = Object.fromEntries(ALL_CLASSES.map((cls) => [cls, 0])) as Record<ToolClass, number>;
    for (const tool of catalog.tools) classes[tool.classification.class] += 1;
    apps.push({
      id: app.id,
      slug: app.slug,
      name: app.name,
      state: status?.state ?? "unhealthy",
      ...(status?.reason === undefined ? {} : { reason: status.reason }),
      requirements: app.requirements,
      accounts,
      tools: catalog.tools.map((tool) => ({
        name: tool.name,
        qualifiedName: qualify(tool.name),
        appTool: tool.appTool,
        title: tool.annotations.title ?? tool.appTool,
        class: tool.classification.class,
        tags: tool.classification.tags,
        kind: tool.kind,
      })),
      filtered: catalog.filtered.map((tool) => ({ name: tool.name, appTool: tool.appTool, class: tool.class, reason: tool.reason })),
      classes,
    });
  }
  return { version: 1, owner, apps };
};
