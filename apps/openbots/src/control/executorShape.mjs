// Executor's app and account shapes (executor@2.0.0-beta.37, read on a real runtime and in its
// bundled contracts; checked again on beta.87) as OpenBots shows them. Pure, so the mapping is tested without Executor.
//
//   requirementView(name, req)   a requirement's provider, cardinality and sign-in methods; a
//                                 `secrets` method's fields come from its JSON schema
//                                 (`definition.auth[method].fields.properties`), an `oauth2` one's
//                                 issuer from `discover` (Google, Microsoft: the sign-in key card)
//   appStatus(app, overview)     one status per app (research 22 §5): not deployed, no sign-in
//                                 needed, not signed in, signed out (reconnect, or the service
//                                 rejected the credentials), its server down, connected
//   accountView(account)         label, sign-in state and health of one account
import { appIcons } from "./executorIcons.mjs";

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value, max) => (typeof value === "string" ? value.slice(0, max) : null);

/** The sign-in key families OpenBots guides (apps-v2 §2.2): one client per issuer covers each family's apps. */
export const GOOGLE_ISSUER = "https://accounts.google.com";
export const MICROSOFT_ISSUERS = Object.freeze(["https://login.microsoftonline.com/common/v2.0", "https://login.microsoftonline.com/common/oauth2/v2.0/token"]);

/** "google" | "microsoft" | null: whose sign-in key an OAuth method's issuer (or discovery URL, or token URL) needs. */
export function keyFamily(issuerOrUrl) {
  if (typeof issuerOrUrl !== "string") return null;
  let host;
  try {
    host = new URL(issuerOrUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (host === "accounts.google.com" || host === "oauth2.googleapis.com") return "google";
  if (host === "login.microsoftonline.com" || host === "login.live.com") return "microsoft";
  return null;
}

const KNOWN_LABELS = {
  token: "Token",
  apikey: "API key",
  api_key: "API key",
  key: "Key",
  secret: "Secret",
  clientid: "Client ID",
  client_id: "Client ID",
  clientsecret: "Client secret",
  client_secret: "Client secret",
  baseurl: "Base URL",
  base_url: "Base URL",
  url: "URL",
  username: "User name",
  password: "Password",
  email: "Email",
  subdomain: "Subdomain",
  domain: "Domain",
  region: "Region",
  accountid: "Account ID",
  account_id: "Account ID",
};

/** "apiKey" → "API key", "workspace_id" → "Workspace ID". */
export function fieldLabel(name) {
  const known = KNOWN_LABELS[name.toLowerCase()];
  if (known) return known;
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .split(/\s+/)
    .map((word) => (/^(id|url|api|ssh|sso|pat)$/i.test(word) ? word.toUpperCase() : word.toLowerCase()));
  const label = words.join(" ");
  return label.length === 0 ? name : label[0].toUpperCase() + label.slice(1);
}

/** Is a field a secret (a password input, never shown again)? Its schema says, else its name. */
export function secretField(name, schema) {
  if (isRecord(schema) && (schema.format === "password" || schema.writeOnly === true)) return true;
  if (/(^|_)(id|url|uri|domain|subdomain|region|host|email|username|user|workspace|org|organization|tenant|site|project|account)$/i.test(name) || /Url$|Id$|Domain$|Region$|Host$/.test(name)) return false;
  return true;
}

/** A `secrets` method's fields from its JSON schema, in its own order (at most 12). */
export function methodFields(definition, methodLabel = null) {
  const schema = isRecord(definition?.fields) ? definition.fields : null;
  const properties = isRecord(schema?.properties) ? schema.properties : {};
  const required = new Set(Array.isArray(schema?.required) ? schema.required.filter((name) => typeof name === "string") : []);
  const names = Object.keys(properties).slice(0, 12);
  return names.map((name) => {
    const property = isRecord(properties[name]) ? properties[name] : {};
    // A lone field takes its method's label ("API key", "Bot or user token (xoxb-/xoxp-)").
    const label = text(property.title, 80) ?? (names.length === 1 && methodLabel ? methodLabel : fieldLabel(name));
    return {
      name,
      label,
      secret: secretField(name, property),
      required: required.has(name) || names.length === 1,
      hint: text(property.description, 200),
      ...(typeof property.pattern === "string" ? { pattern: property.pattern.slice(0, 200) } : {}),
    };
  });
}

/** One sign-in method of a requirement: `{ method, type, label, fields?, family?, issuer? }`. */
export function methodView(method, declared, providerName) {
  const type = declared?.type === "oauth2" ? "oauth2" : "secrets";
  const label = text(declared?.label, 80) ?? (type === "oauth2" ? `Sign in with ${providerName}` : method);
  if (type === "oauth2") {
    const discover = text(declared?.discover, 300) ?? text(declared?.issuer, 300) ?? text(declared?.tokenUrl, 300);
    const family = keyFamily(discover);
    return {
      method,
      type,
      label,
      // client_credentials: the id and secret are the credential, entered like a key (no browser).
      ...(declared?.grant === "client_credentials" ? { grant: "client_credentials" } : {}),
      ...(family ? { family } : {}),
      ...(discover ? { issuer: discover } : {}),
    };
  }
  return { method, type, label, fields: methodFields(declared, text(declared?.label, 80)) };
}

/** A requirement as the page needs it. */
export function requirementView(name, req) {
  const definition = isRecord(req?.definition) ? req.definition : {};
  const auth = isRecord(definition.auth) ? definition.auth : {};
  const providerName = typeof definition.name === "string" ? definition.name : name;
  return {
    providerName,
    cardinality: req?.cardinality === "many" ? "many" : "one",
    health: req?.health === true,
    methods: Object.entries(auth)
      .slice(0, 12)
      .map(([method, declared]) => methodView(method, isRecord(declared) ? declared : {}, providerName)),
  };
}

/** An installed app's details beyond what connectors-mcp catalogues: requirements, icons, where it came from. */
/** The app's active version: `activeVersion` after beta.18, `activeDeployment` the legacy key Executor still sends. */
const activeVersion = (app) => app?.activeVersion ?? app?.activeDeployment ?? null;

export function appDetailView(app) {
  const accounts = isRecord(app?.requirements?.accounts) ? app.requirements.accounts : {};
  return {
    requirements: Object.fromEntries(Object.entries(accounts).map(([name, req]) => [name, requirementView(name, req)])),
    icons: appIcons(app?.requirements?.icons),
    copiedFrom: typeof app?.copiedFrom?.name === "string" ? app.copiedFrom.name : null,
    deployed: activeVersion(app) !== null,
  };
}

const HEALTH = new Set(["healthy", "credentials_rejected", "forbidden", "upstream_unavailable", "check_failed"]);
const SIGN_IN = new Set(["saved", "reconnect", "unavailable"]);

/**
 * The overview's (app, account) links in both scopes: `links` (user-scoped, every version) and, since
 * beta.87, `appLinks` (app-scoped, which `links` leaves out). One entry per pair, first kept.
 */
export function overviewLinks(overview) {
  const seen = new Set();
  const out = [];
  for (const link of [...(Array.isArray(overview?.links) ? overview.links : []), ...(Array.isArray(overview?.appLinks) ? overview.appLinks : [])]) {
    if (!isRecord(link) || typeof link.app !== "string" || typeof link.account !== "string") continue;
    const key = `${link.app}\u0000${link.account}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ app: link.app, account: link.account });
  }
  return out;
}

/** One account of the overview: `{ id, label, provider, method, signIn, health, createdAt }`. */
export function accountView(account, appId = null) {
  const check = (Array.isArray(account?.health?.apps) ? account.health.apps : []).find((entry) => appId === null || entry?.app === appId)?.check ?? null;
  return {
    id: String(account.id),
    label: text(account.label, 200) ?? String(account.id),
    provider: text(account.provider, 200),
    method: text(account.method, 80),
    signIn: SIGN_IN.has(account?.signIn?.state) ? account.signIn.state : null,
    health: HEALTH.has(check?.status) ? check.status : null,
    createdAt: text(account.createdAt, 40),
  };
}

/**
 * What one app is right now (research 22 §5), from Executor's overview (`/dashboard/api/overview`
 * or a live snapshot): `not_deployed` (no active version), `no_sign_in` (it needs no account),
 * `not_signed_in` (a requirement with no linked account), `signed_out` (a linked account Executor
 * says needs reconnecting, or whose last check the service rejected), `down` (the service didn't
 * answer the check), else `connected`.
 */
export function appStatus(app, overview) {
  if (!isRecord(app)) return "not_deployed";
  if (activeVersion(app) === null) return "not_deployed";
  const requirements = isRecord(app.requirements?.accounts) ? Object.keys(app.requirements.accounts) : [];
  if (requirements.length === 0) return "no_sign_in";
  const linked = overviewLinks(overview).filter((link) => link.app === app.id).map((link) => link.account);
  if (linked.length === 0) return "not_signed_in";
  const accounts = (Array.isArray(overview?.accounts) ? overview.accounts : []).filter((account) => linked.includes(account?.id)).map((account) => accountView(account, app.id));
  if (accounts.length === 0) return "not_signed_in";
  // One working account is enough for the app to work; the detail shows each account's own state.
  if (accounts.some((account) => account.signIn !== "reconnect" && account.health !== "credentials_rejected" && account.health !== "forbidden" && account.health !== "upstream_unavailable")) return "connected";
  if (accounts.every((account) => account.health === "upstream_unavailable")) return "down";
  return "signed_out";
}

/** Every app's status and linked accounts from an overview, keyed by app id. */
export function overviewStatuses(overview) {
  const apps = Array.isArray(overview?.apps) ? overview.apps : [];
  const accounts = Array.isArray(overview?.accounts) ? overview.accounts : [];
  const links = overviewLinks(overview);
  return new Map(
    apps
      .filter((app) => isRecord(app) && typeof app.id === "string" && app.slug !== "executor")
      .map((app) => [
        app.id,
        {
          id: app.id,
          slug: String(app.slug ?? ""),
          status: appStatus(app, overview),
          accounts: links
            .filter((link) => link?.app === app.id)
            .flatMap((link) => accounts.filter((account) => account?.id === link.account).map((account) => accountView(account, app.id))),
        },
      ]),
  );
}
