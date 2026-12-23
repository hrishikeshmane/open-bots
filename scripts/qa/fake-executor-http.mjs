// A fake Executor over HTTP (QA and the launcher's unit tests), speaking the routes of
// executor@2.0.0-beta.87 that OpenBots uses (research 22 §2; the catalog as { apps, feed }; the overview's
// links split by scope, user ones in `links`, app ones in `appLinks`), with a fake authorization server in
// the same process. The launcher runs against it in `external` mode, so the real code paths run:
// the catalog, adding apps, the live overview (SSE), account connections with OAuth (setup, start,
// find, complete) returning to OpenBots' own /apps/callback, keys (credential checks, submit),
// sign-in keys (oauth-clients, by issuer), accounts (rename, unlink, delete, revocation), the
// tool routes connectors-mcp calls (/v1/apps, /v1/tools, /v1/tools/call, /v1/tools/resume), and
// deploying an app from source (/v1/apps/deploy: "Add your own API"): its tools come from the
// deployed openapi.json's operations or, for an `apps/mcp` app, a read and a write tool; an app with
// a provider.ts declares the `service` key requirement and lists no tools until a key is linked.
// Nothing is built: a file containing BUILD_FAIL fails the build and leaves no app.
//
//   const fake = await startFakeExecutorHttp({ key, allowHttpOrigins: ["http://127.0.0.1:5399"] });
//   fake.url             http://127.0.0.1:<port>          (executor.json `url`)
//   fake.iconsUrl        http://127.0.0.1:<port>/icons/   (a DEV launcher's OPEN_BOTS_DEV_APP_ICONS_URL)
//   fake.state           apps, accounts, links, connections, clients, deployed (each deploy's
//                        { app, name, files }); `fake.state.noTools = "words"`: deployed apps list
//                        no tools, a router error saying those words (read in checks)
//                        `revokes: false`: no service takes an account back by itself; `reuses: true`: the
//                        same person signing in again gets the account that is there
//   fake.seen            every request: { method, path, body }
//   await fake.close()
//
// The fake authorization server (no bearer): `/fake-auth/authorize` is a small page with Allow and
// Deny (and an email field); it sends the browser back to the redirect URI Executor was given, as a
// real service does: `?code=…&state=…`, or `?error=access_denied&state=…`. Google's apps need a
// stored sign-in key (issuer https://accounts.google.com), like the real ones; Airtable-like apps sign
// in with dynamic registration. Nothing here talks to the network. Never point it at a real service.
import * as crypto from "node:crypto";
import * as http from "node:http";

const T0 = "2026-10-20T00:00:00.000Z";
const GOOGLE = "https://accounts.google.com";
const hash16 = (value) => crypto.createHash("sha256").update(value).digest("hex").slice(0, 16);
const icon = (id, theme = null) => ({ src: `https://catalog.executor.sh/icons/${hash16(`${id}:${theme ?? ""}`)}.svg`, mimeType: "image/svg+xml", ...(theme ? { theme } : {}) });

/** The feed's entries: real names, categories and sign-in kinds from catalog.executor.sh (2026-10-20), in its order. */
export const FEED = [
  ["gmail", "Gmail", "Read, search, send and organize Gmail messages, threads, drafts and labels.", "email", "google"],
  ["google-calendar", "Google Calendar", "Calendars, events, attendees and free/busy availability.", "scheduling & booking", "google"],
  ["google-drive", "Google Drive", "Files, folders, sharing and search in Google Drive.", "file management & storage", "google"],
  ["outlook", "Outlook", "Mail, calendar and contacts in Microsoft Outlook.", "email", "microsoft"],
  ["x", "X", "Posts, timelines, users and direct messages on X.", "social media accounts", "client-or-key"],
  ["google-sheets", "Google Sheets", "Spreadsheets, sheets, ranges and formulas.", "spreadsheets", "google"],
  ["supabase", "Supabase", "Projects, databases, auth and storage in Supabase.", "databases", "client-or-key"],
  ["notion", "Notion", "Pages, databases, blocks and search in Notion workspaces.", "notes", "client-or-key"],
  ["slack", "Slack", "Channels, messages, threads, users and files.", "team chat", "client-or-key"],
  ["airtable", "Airtable", "Bases, tables, records and fields.", "databases", "dcr"],
  ["google-docs", "Google Docs", "Documents, text and comments in Google Docs.", "documents", "google"],
  ["hubspot", "HubSpot", "Contacts, companies, deals and tickets.", "crm", "client-or-key"],
  ["asana", "Asana", "Tasks, projects and teams in Asana.", "project management", "client-or-key"],
  ["linear", "Linear", "Issues, projects, cycles and teams.", "project management", "client-or-key"],
  ["github", "GitHub", "Repositories, issues, pull requests and Actions.", "developer tools", "client-or-key"],
  ["microsoft-teams", "Microsoft Teams", "Teams, channels, chats and meetings.", "team chat", "microsoft"],
  ["firecrawl", "Firecrawl", "Scrape and crawl web pages into clean data.", "ai web scraping", "key"],
  ["jira", "Jira", "Issues, projects, boards and sprints.", "project management", "client-or-key"],
  ["stripe", "Stripe", "Payments, customers, subscriptions and invoices.", "payment processing", "key"],
  ["posthog", "PostHog", "Events, insights, feature flags and experiments.", "analytics", "dcr"],
  ["figma", "Figma", "Files, comments and components.", "images & design", "client-or-key"],
  ["resend", "Resend", "Send and manage email with Resend: emails, domains and audiences.", "email", "key"],
  ["typeform", "Typeform", "Forms, responses and workspaces.", "forms & surveys", "dcr"],
  ["sentry", "Sentry", "Issues, events and releases.", "server monitoring", "dcr"],
  ["calendly", "Calendly", "Event types, scheduled events and invitees.", "scheduling & booking", "key"],
  ["dropbox", "Dropbox", "Files, folders and sharing.", "file management & storage", "client-or-key"],
  ["zoom", "Zoom", "Meetings, recordings and users.", "video conferencing", "client"],
  ["openai", "OpenAI", "Models, files and assistants.", "artificial intelligence", "key"],
  ["mailchimp", "Mailchimp", "Audiences, campaigns and reports.", "email newsletters", "key"],
  ["shopify", "Shopify", "Products, orders and customers.", "ecommerce", "key"],
  ["todoist", "Todoist", "Tasks, projects and labels.", "task management", "client-or-key"],
  ["weather", "Weather", "Forecasts and current conditions; no sign-in.", null, "none"],
];

/** A catalog entry for each feed row. */
function feedEntries() {
  return FEED.map(([id, name, description, category, kind]) => ({
    id,
    package: `@executor.sh/${id}`,
    name,
    description,
    ...(category ? { category } : {}),
    auth: kind === "none" ? [] : kind === "key" ? [{ method: "apiKey", kind: "secrets", label: "API key" }] : kind === "client-or-key" ? [{ method: "token", kind: "secrets", label: "Token" }, { method: "oauth", kind: "oauth2" }] : [{ method: "oauth", kind: "oauth2" }],
    icons: id === "notion" || id === "resend" ? [icon(id, "light"), icon(id, "dark")] : [icon(id)],
    _kind: kind,
  }));
}

const TOOLS = {
  gmail: [
    { name: "users.messages.list", description: "List the messages in the mailbox.", readOnly: true },
    { name: "users.messages.get", description: "Get one message.", readOnly: true },
    { name: "users.drafts.create", description: "Create a draft.", readOnly: false },
    { name: "users.messages.send", description: "Send an email message.", readOnly: false },
    { name: "users.messages.trash", description: "Move a message to the trash.", readOnly: false },
  ],
};
// Event triggers (apps/openbots/src/events/): GitHub, Linear and Sentry read tools that
// answer from a feed the test appends to (`fake.appendEvent(app, record)`, or POST /fake-admin/events/<app>
// with the key), plus one write tool each that the events worker must never call.
TOOLS.github = [
  { name: "issues.listForRepo", description: "List repository issues.", readOnly: true },
  { name: "pulls.list", description: "List pull requests.", readOnly: true },
  { name: "search.issuesAndPullRequests", description: "Search issues and pull requests.", readOnly: true },
  { name: "issues.create", description: "Create an issue.", readOnly: false },
];
TOOLS.linear = [
  { name: "list_issues", description: "List issues in a team.", readOnly: true },
  { name: "save_issue", description: "Create or update an issue.", readOnly: false },
];
TOOLS.sentry = [
  { name: "list_issues", description: "List a project's issues.", readOnly: true },
  { name: "update_issue", description: "Resolve or assign an issue.", readOnly: false },
];
/** What a feed read answers: GitHub as its REST API (newest first), Linear as MCP text, Sentry as structured content. */
function feedAnswer(slug, tool, feed) {
  const records = [...(feed[slug] ?? [])].reverse();
  if (slug === "github") {
    if (tool === "pulls.list") return records.filter((record) => record.pull_request !== undefined);
    if (tool === "search.issuesAndPullRequests") return { total_count: records.length, incomplete_results: false, items: records.filter((record) => record.pull_request !== undefined && record.review_requested === true) };
    return records;
  }
  if (slug === "linear") return { content: [{ type: "text", text: JSON.stringify(records) }] };
  return { structuredContent: { issues: records } };
}
const FEED_TOOLS = new Set(["issues.listForRepo", "pulls.list", "search.issuesAndPullRequests", "list_issues"]);

/** A deployed MCP app's tools (the fake has no MCP server to ask). */
const DEPLOYED_MCP_TOOLS = [
  { name: "list_items", description: "List items.", readOnly: true, annotations: { readOnlyHint: true } },
  { name: "add_item", description: "Add an item.", readOnly: false, annotations: { readOnlyHint: false } },
];
const HTTP_METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];
/** A deployed spec's operations as Executor lists them: `<first tag or "default">.<operationId>`, GET and HEAD read-only. */
const operationTools = (document) =>
  Object.entries(document?.paths ?? {}).flatMap(([route, item]) =>
    HTTP_METHODS.filter((verb) => item?.[verb] && typeof item[verb] === "object").map((verb) => {
      const operation = item[verb];
      const readOnly = verb === "get" || verb === "head";
      return { name: `${operation.tags?.[0] ?? "default"}.${operation.operationId ?? `${verb}${route.replace(/[^A-Za-z0-9]+/g, "_")}`}`, description: operation.summary ?? `${verb.toUpperCase()} ${route}`, readOnly, annotations: { readOnlyHint: readOnly } };
    }),
  );

const toolsFor = (slug) => TOOLS[slug] ?? [
  { name: "items.list", description: "List items.", readOnly: true },
  { name: "items.get", description: "Get one item.", readOnly: true },
  { name: "items.create", description: "Create an item.", readOnly: false },
];

/** The App an entry's import makes (`requirements.accounts.<id>` with its sign-in methods). */
function appFromEntry(entry, { id, slug, name }) {
  const auth = {};
  for (const method of entry.auth) {
    if (method.kind === "secrets") auth[method.method] = { type: "secrets", label: method.label ?? "API key", fields: { type: "object", properties: { token: { type: "string", minLength: 1 } }, required: ["token"] } };
    else auth[method.method] = { type: "oauth2", discover: entry._kind === "google" ? GOOGLE : entry._kind === "microsoft" ? "https://login.microsoftonline.com/common/v2.0" : `https://auth.${entry.id}.example`, scopes: ["read"] };
  }
  return {
    id,
    slug,
    code: `code_${slug}`,
    repository: `code_${slug}`,
    owner: "local",
    name,
    activeVersion: `ver_${slug}`,
    copiedFrom: { reference: `https://catalog.executor.sh/apps/${entry.id}.json`, name: entry.package, commit: null },
    requirements: {
      capabilities: {},
      ...(entry.auth.length === 0 ? { accounts: {} } : { accounts: { [entry.id]: { scope: "user", provider: `prv_${hash16(entry.id)}`, definition: { name: entry.name, auth, hosts: [`api.${entry.id}.example`] }, cardinality: "many", health: true } } }),
      icons: [{ src: `data:image/svg+xml;base64,${Buffer.from(iconSvg(entry.id)).toString("base64")}`, mimeType: "image/svg+xml" }],
    },
    createdAt: T0,
    _kind: entry._kind,
    _entry: entry.id,
  };
}

/** A small tile with the app's first letter, coloured by its id (the fake's icons). */
function iconSvg(seed) {
  const hue = parseInt(hash16(seed).slice(0, 4), 16) % 360;
  const letter = (seed.replace(/^[0-9a-f]{16}\.svg$/, "?")[0] ?? "?").toUpperCase();
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="10" fill="hsl(${hue} 60% 50%)"/><text x="20" y="27" font-family="sans-serif" font-size="20" font-weight="700" fill="#fff" text-anchor="middle">${letter}</text></svg>`;
}

/** @param {{ key?: string, port?: number, allowHttpOrigins?: ReadonlyArray<string>, entries?: ReadonlyArray<object>, preinstalled?: ReadonlyArray<string> }} [options] */
export async function startFakeExecutorHttp({ key, port = 0, allowHttpOrigins = [], entries = feedEntries(), preinstalled = [] } = {}) {
  if (typeof key !== "string" || key.length < 32) throw new Error("a fake Executor needs the launcher's key (32+ characters)");
  const state = { apps: [], accounts: [], links: [], connections: new Map(), clients: [], signIns: new Map(), codes: new Map(), revision: 1, allowHttpOrigins: [...allowHttpOrigins], feed: { github: [], linear: [], sentry: [] }, deployed: [], noTools: null, revokes: true, reuses: false };
  const seen = [];
  const live = new Set();
  let base = "";
  const iconNames = new Map(entries.flatMap((entry) => entry.icons.map((entryIcon) => [entryIcon.src.split("/").pop(), entry.id])));

  // beta.87's overview: user-scoped links in `links`, app-scoped ones (with requirement, provider, label) in `appLinks`.
  const scopeOf = (link) => appById(link.app)?.requirements?.accounts?.[link.requirement]?.scope ?? "user";
  const overview = () => ({
    apps: state.apps.map(publicApp),
    links: state.links.filter((link) => scopeOf(link) !== "app").map(({ app, account }) => ({ app, account })),
    appLinks: state.links.filter((link) => scopeOf(link) === "app").flatMap((link) => {
      const account = state.accounts.find((candidate) => candidate.id === link.account);
      return account ? [{ app: link.app, requirement: link.requirement, account: account.id, provider: account.provider, label: account.label }] : [];
    }),
    accounts: state.accounts.map(publicAccount),
  });
  const changed = () => {
    state.revision += 1;
    const frame = `data: ${JSON.stringify({ type: "snapshot", revision: state.revision, value: overview() })}\n\n`;
    for (const res of live) res.write(frame);
  };
  // Executor sends a renamed field under its legacy key too (`withLegacyKeys`): activeVersion, activeDeployment.
  /** @type {(app: { id: string, activeVersion?: unknown }) => { id: string, activeDeployment: unknown }} */
  const publicApp = (app) => ({ ...Object.fromEntries(Object.entries(app).filter(([name]) => !name.startsWith("_"))), activeDeployment: app.activeVersion });
  const publicAccount = (account) => ({
    id: account.id,
    provider: account.provider,
    method: account.method,
    label: account.label,
    description: null,
    owner: "local",
    createdAt: account.createdAt,
    providerName: account.providerName,
    providerUrl: null,
    signIn: { state: account.signIn ?? "saved", reconnectAt: null },
    health: { account: account.id, info: null, infoCheckedAt: null, apps: state.links.filter((link) => link.account === account.id).map((link) => ({ app: link.app, checkable: true, check: account.health ? { status: account.health, checkedAt: T0 } : null })) },
  });
  const appById = (id) => state.apps.find((app) => app.id === id) ?? null;
  const install = (entryId, name) => {
    const entry = entries.find((candidate) => candidate.id === entryId);
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    const app = appFromEntry(entry, { id: `app_${crypto.randomUUID()}`, slug, name });
    state.apps.push(app);
    return app;
  };
  for (const entryId of preinstalled) install(entryId, entries.find((entry) => entry.id === entryId).name);

  const fail = (status, tag, message, extra = {}) => ({ status, body: { _tag: tag, message, ...extra } });
  const ok = (body) => ({ status: 200, body });

  /** Executor's URL policy for a redirect URI: https, or an http origin it was told about. */
  const redirectAllowed = (raw) => {
    try {
      const url = new URL(raw);
      return url.protocol === "https:" || (url.protocol === "http:" && state.allowHttpOrigins.includes(url.origin));
    } catch {
      return false;
    }
  };

  /** Linked, in place of the one before when the app takes one account. */
  const link = (app, requirement, account) => {
    if (app.requirements.accounts[requirement].cardinality === "one") state.links = state.links.filter((each) => each.app !== app.id || each.requirement !== requirement || each.account === account);
    if (!state.links.some((each) => each.app === app.id && each.account === account)) state.links.push({ app: app.id, account, requirement });
  };
  const linkAccount = (connection, { label, method, fields }) => {
    const app = appById(connection.target.app);
    const requirement = app.requirements.accounts[connection.target.requirement];
    // `state.reuses`: the same person again gets the account that is there (the pinned Executor makes a new one).
    let account = state.accounts.find((candidate) => (connection.account ? candidate.id === connection.account : state.reuses && candidate.provider === requirement.provider && candidate.label === label)) ?? null;
    if (account) {
      account.signIn = "saved";
      account.health = null;
    } else {
      const count = state.accounts.filter((candidate) => candidate.provider === requirement.provider).length;
      account = { id: `acc_${crypto.randomUUID()}`, provider: requirement.provider, providerName: requirement.definition.name, method, label: label ?? (count === 0 ? "pat@example.com" : `Account ${count + 1}`), createdAt: new Date().toISOString(), fields: fields ?? null };
      state.accounts.push(account);
    }
    link(app, connection.target.requirement, account.id);
    connection.state = { status: "completed", account: publicAccountShort(account) };
    changed();
    return publicAccountShort(account);
  };
  const publicAccountShort = (account) => ({ id: account.id, provider: account.provider, method: account.method, label: account.label, description: null, owner: "local", createdAt: account.createdAt });

  function route(method, url, body) {
    const p = url.pathname;
    // ---- catalog and adding apps
    if (method === "GET" && p === "/dashboard/api/catalog") return ok({ apps: entries.map(({ _kind, ...entry }) => entry), feed: { status: "available" } });
    if (method === "POST" && p === "/dashboard/api/catalog/import") {
      if (!entries.some((entry) => entry.id === body?.entry)) return fail(422, "CatalogImportFailed", "No such catalog entry.", { code: "catalog_entry" });
      if (state.apps.some((app) => app.name === body.name)) return fail(409, "AppNameTaken", "An app with this name already exists.");
      const app = install(body.entry, body.name);
      changed();
      return ok(publicApp(app));
    }
    if (method === "POST" && p === "/dashboard/api/apps/import") {
      const source = body?.source ?? {};
      let host = "";
      try {
        host = new URL(source.url).hostname;
      } catch {
        return fail(422, "CatalogImportFailed", "That isn't a URL.", { code: "mcp_url" });
      }
      if (/unreachable/.test(host)) return fail(422, "CatalogImportFailed", "Could not reach this MCP server.", { code: "mcp_probe" });
      if (/slow/.test(host)) return fail(422, "CatalogImportFailed", "The MCP server took too long.", { code: "mcp_timeout" });
      if (/notmcp/.test(host)) return fail(422, "CatalogImportFailed", "This address isn't an MCP server.", { code: "mcp_probe" });
      if (/needs-key/.test(host)) return fail(422, "CatalogImportFailed", "This server needs a key.", { code: "agent_setup_required", detection: { _tag: "CredentialsRequired", scheme: "bearer", signals: ["www-authenticate"] }, recovery: "agent" });
      if (/needs-setup/.test(host)) return fail(422, "CatalogImportFailed", "This server needs an agent to set it up.", { code: "agent_setup_required", detection: { _tag: "Undetermined", reason: "not_mcp" }, recovery: "agent" });
      if (state.apps.some((app) => app.name === source.name)) return fail(409, "AppNameTaken", "An app with this name already exists.");
      const slug = String(source.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
      const signs = /oauth/.test(host);
      const app = {
        id: `app_${crypto.randomUUID()}`, slug, code: `code_${slug}`, repository: null, owner: "local", name: source.name, activeVersion: `ver_${slug}`, copiedFrom: null,
        requirements: { capabilities: {}, accounts: signs ? { [slug]: { scope: "user", provider: `prv_${hash16(slug)}`, definition: { name: source.name, auth: { oauth: { type: "oauth2", discover: `https://${host}`, scopes: [] } } }, cardinality: "many", health: false } } : {} },
        createdAt: new Date().toISOString(), _kind: signs ? "dcr" : "none",
      };
      state.apps.push(app);
      changed();
      return ok(publicApp(app));
    }
    // ---- deploying an app from source
    if (method === "POST" && p === "/v1/apps/deploy") {
      const files = (Array.isArray(body?.files) ? body.files : []).filter((file) => typeof file?.path === "string" && typeof file?.content === "string");
      const name = String(body?.name ?? "");
      if (state.apps.some((app) => app.name === name)) return fail(409, "AppNameTaken", "An app with this name already exists.");
      if (files.some((file) => file.content.includes("BUILD_FAIL"))) return fail(422, "VersionBuildFailed", "The app's build failed: BUILD_FAIL.", { reason: "bundle_failed", stage: "bundle", location: "index.ts" });
      const file = (path) => files.find((entry) => entry.path === path)?.content ?? null;
      const mcp = (file("index.ts") ?? "").includes('"apps/mcp"');
      const keyed = file("provider.ts") !== null;
      const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
      const tokenField = { type: "object", properties: { token: { type: "string", minLength: 1 } }, required: ["token"] };
      const app = {
        id: `app_${crypto.randomUUID()}`, slug, code: `code_${slug}`, repository: null, owner: "local", name, activeVersion: `ver_${slug}`, copiedFrom: null,
        requirements: { capabilities: {}, accounts: keyed ? { service: { scope: "user", provider: `prv_${crypto.randomUUID()}`, definition: { name, auth: { apiKey: { type: "secrets", label: "API key", fields: tokenField } }, hosts: [] }, cardinality: "many" } } : {} },
        createdAt: new Date().toISOString(), _kind: "none",
        _deployed: { source: mcp ? "mcp" : "openapi", tools: mcp ? DEPLOYED_MCP_TOOLS : operationTools(JSON.parse(file("openapi.json") ?? "{}").source?.document) },
      };
      state.apps.push(app);
      state.deployed.push({ app: app.id, name, files });
      changed();
      return ok({ app: publicApp(app), version: { id: app.activeVersion, app: app.id }, deployment: { id: `dpl_${slug}`, app: app.id } });
    }
    // ---- apps and tools (connectors-mcp's routes too)
    if (method === "GET" && p === "/v1/apps") return ok([...state.apps.map(publicApp), { id: "app_executor", slug: "executor", owner: "executor-local", name: "Executor", activeVersion: "ver_exec", activeDeployment: "ver_exec", copiedFrom: null, requirements: { capabilities: {}, accounts: { executor: { scope: "user", provider: "prv_exec", definition: { name: "Executor", auth: { apiKey: { type: "secrets", label: "API key" } } }, cardinality: "one" } } }, createdAt: T0 }]);
    let match = /^\/v1\/apps\/([^/]+)$/.exec(p);
    if (method === "DELETE" && match) {
      state.apps = state.apps.filter((app) => app.id !== match[1]);
      state.links = state.links.filter((link) => link.app !== match[1]);
      changed();
      return ok({});
    }
    if (method === "GET" && p === "/v1/tools") {
      const app = appById(url.searchParams.get("app"));
      if (!app) return fail(404, "AppNotFound", "No such app.");
      const reqs = Object.keys(app.requirements.accounts ?? {});
      const linked = Object.fromEntries(reqs.map((req) => [req, state.links.filter((link) => link.app === app.id && link.requirement === req).map((link) => link.account)]));
      if (app._deployed) {
        // A deployed app lists nothing while its key requirement has no account (Executor's own way).
        const waiting = reqs.some((req) => linked[req].length === 0);
        const broken = !waiting && state.noTools !== null;
        const items = waiting || broken ? [] : app._deployed.tools.map((tool) => ({ app: app.id, inputSchema: { type: "object" }, ...tool }));
        return ok({ version: app.activeVersion, deployment: app.activeVersion, accounts: { user: linked }, items, routers: broken ? [{ path: "", title: app.name, error: { _tag: "ToolSourceUnavailable", message: state.noTools } }] : [] });
      }
      if (reqs.some((req) => linked[req].length === 0)) return fail(409, "AccountRequired", "This app needs an account.");
      const accounts = state.accounts.filter((account) => Object.values(linked).flat().includes(account.id));
      if (accounts.length > 0 && accounts.every((account) => account.signIn === "reconnect")) return fail(409, "OAuthReconnectRequired", "Sign in again.");
      return ok({ version: app.activeVersion, deployment: app.activeVersion, accounts: { user: linked }, items: toolsFor(app.slug).map((tool) => ({ app: app.id, inputSchema: { type: "object" }, ...tool })), routers: [] });
    }
    if (method === "POST" && p === "/v1/tools/call") {
      const app = appById(body?.app ?? "");
      const slug = app?._entry ?? app?.slug;
      if (app && ["github", "linear", "sentry"].includes(slug) && FEED_TOOLS.has(body?.tool)) return ok({ status: "completed", value: feedAnswer(slug, body.tool, state.feed) });
    }
    if (method === "POST" && p === "/v1/tools/call") return ok({ status: "completed", value: { ok: true, tool: body?.tool ?? null } });
    if (method === "POST" && p === "/v1/tools/resume") return ok({ status: "completed", value: { ok: true } });
    // ---- overview and the live feed
    if (method === "GET" && p === "/dashboard/api/overview") return ok(overview());
    // ---- accounts
    // An account Executor keeps for itself is linked, never listed (`hidden`).
    if (method === "GET" && p === "/v1/accounts") return ok(state.accounts.filter((account) => account.hidden !== true).map(publicAccountShort));
    match = /^\/v1\/accounts\/([^/]+)$/.exec(p);
    if (match && method === "PATCH") {
      const account = state.accounts.find((candidate) => candidate.id === match[1]);
      if (!account) return fail(404, "AccountNotFound", "No such account.");
      if (typeof body?.label === "string") account.label = body.label;
      changed();
      return ok(publicAccountShort(account));
    }
    if (match && method === "DELETE") {
      state.accounts = state.accounts.filter((candidate) => candidate.id !== match[1]);
      state.links = state.links.filter((link) => link.account !== match[1]);
      changed();
      return ok({});
    }
    match = /^\/v1\/accounts\/([^/]+)\/revocation$/.exec(p);
    if (match && method === "GET") {
      const account = state.accounts.find((candidate) => candidate.id === match[1]);
      return account ? ok({ revocation: !state.revokes || /google|key/.test(account.method ?? "") || account.method === "apiKey" ? "manual" : "automatic" }) : fail(404, "AccountNotFound", "No such account.");
    }
    match = /^\/dashboard\/api\/apps\/([^/]+)\/accounts\/(user|app)\/([^/]+)\/([^/]+)$/.exec(p);
    if (match && method === "PUT") {
      if (!appById(match[1]) || !state.accounts.some((account) => account.id === match[4])) return fail(404, "AccountNotFound", "No such account.");
      link(appById(match[1]), match[3], match[4]);
      changed();
      return ok({ requirement: match[3], account: match[4] });
    }
    if (match && method === "DELETE") {
      state.links = state.links.filter((link) => !(link.app === match[1] && link.account === match[4]));
      changed();
      return ok({ requirement: match[3], account: match[4] });
    }
    // ---- account connections
    if (method === "POST" && p === "/v1/account-connections") {
      const app = appById(body?.target?.app);
      if (!app || !app.requirements.accounts?.[body.target.requirement]) return fail(404, "AppNotFound", "No such app or requirement.");
      const requirement = app.requirements.accounts[body.target.requirement];
      // A connection names its provider as executor@2.0.0-beta.37 does: `{ id, definition }`.
      const connection = { id: `con_${crypto.randomUUID()}`, owner: "local", provider: { id: requirement.provider, definition: requirement.definition }, target: { app: app.id, requirement: body.target.requirement, name: app.name }, account: body.account ?? null, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(), state: { status: "pending" } };
      state.connections.set(connection.id, connection);
      return ok(connectionView(connection));
    }
    match = /^\/v1\/account-connections\/(con_[^/]+)$/.exec(p);
    if (match && method === "GET") {
      const connection = state.connections.get(match[1]);
      return connection ? ok(connectionView(connection)) : fail(404, "AccountConnectionNotFound", "No such connection.");
    }
    match = /^\/v1\/account-connections\/(con_[^/]+)\/cancel$/.exec(p);
    if (match && method === "POST") {
      const connection = state.connections.get(match[1]);
      if (!connection) return fail(404, "AccountConnectionNotFound", "No such connection.");
      if (connection.state.status === "pending") connection.state = { status: "cancelled" };
      return ok(connectionView(connection));
    }
    if (method === "POST" && p === "/v1/account-connections/oauth/setup") {
      const app = state.apps.find((candidate) => Object.values(candidate.requirements.accounts ?? {}).some((req) => req.provider === body?.provider));
      if (!app) return fail(404, "ProviderNotFound", "No such provider.");
      const requirement = Object.values(app.requirements.accounts).find((req) => req.provider === body.provider);
      const issuer = requirement.definition.auth[body.method]?.discover ?? null;
      return ok({ mode: app._kind === "dcr" ? "automatic" : "client-required", grant: "authorization_code", issuer, scopes: ["read"], firstParty: null });
    }
    if (method === "POST" && p === "/v1/account-connections/oauth/start") {
      const connection = state.connections.get(body?.connection);
      if (!connection || connection.state.status !== "pending") return fail(409, "AccountConnectionClosed", "This connection is closed.", { connection: body?.connection });
      if (typeof body.redirectUri !== "string" || !redirectAllowed(body.redirectUri)) return fail(400, "RequestInvalid", "The redirect URI isn't allowed by this host's URL policy.");
      const app = appById(connection.target.app);
      const requirement = app.requirements.accounts[connection.target.requirement];
      const issuer = requirement.definition.auth[body.method]?.discover ?? null;
      let client = null;
      if (app._kind !== "dcr") {
        client = body.client?.id ? state.clients.find((candidate) => candidate.id === body.client.id) : null;
        if (!client) return fail(409, "OAuthClientUnavailable", `The “${body.method}” OAuth method needs a client configured on this host before an account can connect.`, { provider: connection.provider, method: body.method });
        if (client.issuer !== issuer) return fail(404, "OAuthClientNotFound", "This OAuth client is not available for this service.");
      }
      const signIn = crypto.randomBytes(12).toString("hex");
      state.signIns.set(signIn, { connection: connection.id, redirectUri: body.redirectUri, method: body.method, label: body.label ?? null, client: client?.clientId ?? "dcr-client" });
      const authorize = new URL(`${base}/fake-auth/authorize`);
      for (const [name, value] of Object.entries({ response_type: "code", client_id: client?.clientId ?? "dcr-client", redirect_uri: body.redirectUri, state: signIn, app: app.name })) authorize.searchParams.set(name, value);
      return ok({ status: "redirect", authorizationUrl: authorize.href, expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(), redirectUri: body.redirectUri, ...(client ? { oauthClient: client.id } : {}) });
    }
    if (method === "POST" && p === "/v1/account-connections/oauth/find") {
      const signIn = state.signIns.get(new URL(body?.callbackUrl ?? "http://x").searchParams.get("state") ?? "");
      if (!signIn) return fail(400, "OAuthCompletionFailed", "This sign-in wasn't found.", { reason: "sign_in_not_found" });
      const connection = state.connections.get(signIn.connection);
      return ok({ ...connectionView(connection), redirectUri: signIn.redirectUri });
    }
    if (method === "POST" && p === "/v1/account-connections/oauth/complete") {
      const callback = new URL(body?.callbackUrl ?? "http://x");
      const signIn = state.signIns.get(callback.searchParams.get("state") ?? "");
      if (!signIn || signIn.connection !== body.connection) return fail(400, "OAuthCompletionFailed", "This sign-in wasn't found.", { reason: "sign_in_not_found" });
      // As the real one: a completed connection answers its account again, a cancelled one is closed (scripts/qa/cancelled-sign-in-real.mjs).
      const open = state.connections.get(signIn.connection);
      if (open.state.status === "completed") return ok(open.state.account);
      if (open.state.status !== "pending") return fail(409, "AccountConnectionClosed", "This request was completed, cancelled, or expired.", { connection: open.id });
      if (callback.searchParams.get("error")) return fail(400, "OAuthCompletionFailed", "The service refused.", { reason: callback.searchParams.get("error") === "access_denied" ? "denied" : "authorization_rejected" });
      const code = state.codes.get(callback.searchParams.get("code") ?? "");
      if (!code) return fail(400, "OAuthCompletionFailed", "The code was rejected.", { reason: "authorization_code_rejected" });
      return ok(linkAccount(state.connections.get(signIn.connection), { label: signIn.label ?? code.email, method: signIn.method }));
    }
    if (method === "POST" && p === "/v1/account-connections/submit") {
      const connection = state.connections.get(body?.connection);
      if (!connection || connection.state.status !== "pending") return fail(409, "AccountConnectionClosed", "This connection is closed.", { connection: body?.connection });
      if (typeof body.fields?.token !== "string" || body.fields.token.length === 0) return fail(422, "AccountFieldsInvalid", "The submitted account fields do not match.", { provider: connection.provider, method: body.method });
      return ok(linkAccount(connection, { label: body.label ?? (appById(connection.target.app)?._deployed ? "Default" : `${connection.target.name} key`), method: body.method, fields: body.fields }));
    }
    match = /^\/v1\/apps\/([^/]+)\/credential-checks$/.exec(p);
    if (match && method === "POST") {
      const token = body?.fields?.token ?? "";
      const app = appById(match[1]);
      // The real one takes the provider's id, never the connection's `{ id, definition }`.
      if (typeof body?.provider !== "string" || !Object.values(app?.requirements?.accounts ?? {}).some((req) => req.provider === body.provider)) return fail(400, "RequestInvalid", "Expected a provider id.");
      // An OpenAPI app can't check a key (null).
      if (app._deployed) return ok(app._deployed.source === "openapi" ? null : { status: token === "bad-key" ? "credentials_rejected" : "healthy", info: null });
      return ok({ status: token === "bad-key" ? "credentials_rejected" : token === "unchecked-key" ? "check_failed" : "healthy", info: null });
    }
    // ---- sign-in keys
    if (method === "GET" && p === "/v1/oauth-clients") return ok(state.clients.filter((client) => !url.searchParams.get("issuer") || client.issuer === url.searchParams.get("issuer")).map(clientView));
    if (method === "POST" && p === "/v1/oauth-clients") {
      if (state.clients.some((client) => client.issuer === body?.issuer && client.clientId === body?.clientId)) return fail(409, "OAuthClientExists", "These client details are already registered.");
      const client = { id: `oac_${crypto.randomUUID()}`, owner: "local", issuer: body.issuer, clientId: body.clientId, secret: body.clientSecret ?? null, source: "manual", createdAt: new Date().toISOString() };
      state.clients.push(client);
      return ok(clientView(client));
    }
    match = /^\/v1\/oauth-clients\/([^/]+)$/.exec(p);
    if (match && method === "PATCH") {
      const client = state.clients.find((candidate) => candidate.id === match[1]);
      if (!client) return fail(404, "OAuthClientNotFound", "No such client.");
      if (typeof body?.clientId === "string") client.clientId = body.clientId;
      if (typeof body?.clientSecret === "string") client.secret = body.clientSecret;
      return ok(clientView(client));
    }
    if (match && method === "DELETE") {
      state.clients = state.clients.filter((candidate) => candidate.id !== match[1]);
      return ok({});
    }
    if (method === "GET" && p === "/v1/oauth-client-issuers") {
      const app = state.apps.find((candidate) => Object.values(candidate.requirements.accounts ?? {}).some((req) => req.provider === url.searchParams.get("provider")));
      const requirement = app ? Object.values(app.requirements.accounts).find((req) => req.provider === url.searchParams.get("provider")) : null;
      if (!requirement) return fail(404, "ProviderNotFound", "No such provider.");
      return ok(Object.entries(requirement.definition.auth).filter(([, method_]) => method_.type === "oauth2").map(([name, method_]) => ({ method: name, issuer: method_.discover })));
    }
    // ---- QA: the event feed (append a record; it answers the app's read tools)
    match = /^\/fake-admin\/events\/(github|linear|sentry)$/.exec(p);
    if (match && method === "POST") {
      state.feed[match[1]].push(body);
      return ok({ appended: state.feed[match[1]].length });
    }
    return fail(404, "NotFound", `no route ${method} ${p}`);
  }

  const connectionView = (connection) => ({ id: connection.id, owner: "local", provider: connection.provider, reconnectAccount: connection.account, target: connection.target, createdAt: connection.createdAt, expiresAt: connection.expiresAt, state: connection.state });
  const clientView = (client) => ({ id: client.id, owner: "local", issuer: client.issuer, clientId: client.clientId, source: client.source, hasSecret: client.secret !== null, createdAt: client.createdAt });

  /** The fake authorization server's pages (no bearer: the browser opens them). */
  function fakeAuth(url, res) {
    if (url.pathname === "/fake-auth/authorize") {
      const params = url.searchParams;
      const signIn = state.signIns.get(params.get("state") ?? "");
      if (!signIn || signIn.redirectUri !== params.get("redirect_uri")) {
        // Google's own page for a redirect it doesn't know: no way back (apps-v2 §2.2 step 2).
        res.writeHead(400, { "content-type": "text/html; charset=utf-8" }).end("<!doctype html><title>Error 400: redirect_uri_mismatch</title><h1>Error 400: redirect_uri_mismatch</h1>");
        return;
      }
      const esc = (value) => String(value).replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]);
      const hidden = ["state", "redirect_uri"].map((name) => `<input type="hidden" name="${name}" value="${esc(params.get(name))}">`).join("");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html><meta name="viewport" content="width=device-width"><title>Sign in to ${esc(params.get("app"))}</title>
<body style="font-family:sans-serif;padding:24px"><h1 data-testid="fake-auth">Fake sign-in: ${esc(params.get("app"))}</h1><p>OpenBots wants to read and change your ${esc(params.get("app"))}.</p>
<form action="/fake-auth/decide" method="get">${hidden}<label>Email <input name="email" data-testid="fake-auth-email" value="pat@example.com"></label>
<button name="decision" value="allow" data-testid="fake-auth-allow">Allow</button> <button name="decision" value="deny" data-testid="fake-auth-deny">Deny</button></form></body>`);
      return;
    }
    if (url.pathname === "/fake-auth/decide") {
      const params = url.searchParams;
      const signIn = state.signIns.get(params.get("state") ?? "");
      if (!signIn) return void res.writeHead(400).end("unknown sign-in");
      const back = new URL(signIn.redirectUri);
      back.searchParams.set("state", params.get("state"));
      if (params.get("decision") === "allow") {
        const code = crypto.randomBytes(10).toString("hex");
        state.codes.set(code, { email: params.get("email") || "pat@example.com" });
        back.searchParams.set("code", code);
      } else back.searchParams.set("error", "access_denied");
      res.writeHead(302, { location: back.href }).end();
      return;
    }
    res.writeHead(404).end();
  }

  const holds = new Map();
  const refused = new Set();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://fake");
    if (url.pathname.startsWith("/fake-auth/")) return fakeAuth(url, res);
    if (url.pathname.startsWith("/icons/")) {
      const file = url.pathname.slice("/icons/".length);
      if (!/^[0-9a-f]{16}\.svg$/.test(file) || !iconNames.has(file)) return void res.writeHead(404).end();
      return void res.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "public, max-age=31536000, immutable" }).end(iconSvg(iconNames.get(file)));
    }
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      let body = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        body = null;
      }
      seen.push({ method: req.method, path: url.pathname, query: url.search, body });
      const send = ({ status, body: value }) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      if (req.headers.authorization !== `Bearer ${key}`) return send({ status: 401, body: { _tag: "Unauthorized", message: "bad key" } });
      if (url.pathname.startsWith("/v1/") && req.headers.origin !== undefined) return send({ status: 403, body: { _tag: "Forbidden", message: "browsers may not call /v1" } });
      if (req.method === "GET" && url.pathname === "/dashboard/api/live/overview") {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
        res.write(`data: {"type":"heartbeat"}\n\ndata: ${JSON.stringify({ type: "snapshot", revision: state.revision, value: overview() })}\n\n`);
        live.add(res);
        req.on("close", () => live.delete(res));
        return;
      }
      try {
        if (refused.has(url.pathname)) return send({ status: 500, body: { _tag: "StorageError", message: "refused (QA)" } });
        const answer = route(req.method, url, body);
        // Done already, its answer on the way (`holdAnswer`).
        const held = holds.get(url.pathname);
        if (held) void held.then(() => send(answer));
        else send(answer);
      } catch (error) {
        send({ status: 500, body: { _tag: "Defect", message: String(error?.message ?? error) } });
      }
    });
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  return {
    url: base,
    port: server.address().port,
    iconsUrl: `${base}/icons/`,
    state,
    seen,
    /** QA: what `path` does is done, its answers wait until the returned function is called. */
    holdAnswer: (path) => {
      let release;
      holds.set(path, new Promise((resolve) => (release = resolve)));
      return () => (holds.delete(path), release());
    },
    /** QA: `path` fails, nothing done, until the returned function is called. */
    refuse: (path) => {
      refused.add(path);
      return () => refused.delete(path);
    },
    /** Executor learning a new http origin (an external Executor's owner editing its environment). */
    allowOrigin: (origin) => state.allowHttpOrigins.push(origin),
    /** QA (event triggers): one record more in an app's feed (GitHub REST issue, Linear issue, Sentry issue). */
    appendEvent: (app, record) => {
      state.feed[app].push(record);
    },
    /** QA: a catalog app installed and signed in, as Connect would leave it (an account linked). */
    connect: (entryId, label = `${entryId}@example.com`) => {
      const entry = entries.find((candidate) => candidate.id === entryId);
      const app = state.apps.find((candidate) => candidate._entry === entryId) ?? install(entryId, entry.name);
      for (const requirement of Object.keys(app.requirements.accounts ?? {})) {
        linkAccount({ target: { app: app.id, requirement }, state: null, account: null }, { label, method: "token", fields: null });
      }
      return publicApp(app);
    },
    /** QA: an account signed out (Sign in again), or its service down. */
    setAccount: (id, patch) => {
      Object.assign(state.accounts.find((account) => account.id === id) ?? {}, patch);
      changed();
    },
    close: () =>
      new Promise((resolve) => {
        for (const res of live) res.end();
        live.clear();
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

// `node scripts/qa/fake-executor-http.mjs --key-file F [--port N] [--allow-origin O]…`: run it by hand.
if (import.meta.url === `file://${process.argv[1]}`) {
  const fs = await import("node:fs");
  const args = process.argv.slice(2);
  const value = (name) => args[args.indexOf(name) + 1];
  const origins = args.flatMap((arg, index) => (arg === "--allow-origin" ? [args[index + 1]] : []));
  const fake = await startFakeExecutorHttp({ key: fs.readFileSync(value("--key-file"), "utf8").trim(), port: Number(value("--port") ?? 0), allowHttpOrigins: origins });
  process.stdout.write(`${JSON.stringify({ url: fake.url, iconsUrl: fake.iconsUrl })}\n`);
}
