import { describe, expect, it } from "vite-plus/test";

import { UNSANDBOXED_CONNECTORS_WARNING, type CatalogApp, type ConnectorsOverview } from "../control/index.ts";
import {
  actingClasses,
  addApp,
  appAttention,
  appsNeedingAttention,
  appsNeedingYou,
  appsNeedingYouLine,
  auditRow,
  botsUsingApp,
  classConsequence,
  connectorApp,
  connectorSupport,
  draftFromAllowlist,
  grantActs,
  grantCeiling,
  grantIssues,
  readOnly,
  removeApp,
  sameGrant,
  setAccount,
  setClass,
  setToolOff,
  suggestedApps,
  toAllowlist,
  toolCounts,
  toolSwitches,
} from "./index.ts";

const app = (slug: string, overrides: Partial<CatalogApp> = {}): CatalogApp => ({
  id: `app_${slug}`,
  slug,
  name: connectorApp(slug).label,
  state: "connected",
  requirements: [],
  accounts: [],
  tools: [],
  filtered: [],
  classes: { read: 3, write: 2, outbound: 1, destructive: 2, financial: 0 },
  ...overrides,
});

describe("grants → allowlist", () => {
  it("read is always on, financial never, classes in order, each app once", () => {
    const drafts = setClass(setClass(addApp([], "gmail"), "gmail", "outbound", true), "gmail", "financial", true);
    expect(toAllowlist(drafts)).toEqual({ version: 1, apps: [{ slug: "gmail", classes: ["read", "outbound"] }] });
    expect(setClass(drafts, "gmail", "read", false)).toBe(drafts);
    // A hand-made draft with financial and without read is cleaned up the same way.
    expect(toAllowlist([{ slug: "stripe", classes: ["financial"] }, { slug: "stripe", classes: ["write"] }])).toEqual({ version: 1, apps: [{ slug: "stripe", classes: ["read"] }] });
  });

  it("round-trips a stored allowlist, keeps account pins, and compares grants", () => {
    const stored = { version: 1 as const, apps: [{ slug: "gmail", account: "acc_1", classes: ["read" as const, "write" as const, "financial" as const] }] };
    const drafts = draftFromAllowlist(stored);
    expect(drafts).toEqual([{ slug: "gmail", account: "acc_1", classes: ["read", "write"] }]);
    expect(toAllowlist(setAccount(drafts, "gmail", null)).apps[0]).toEqual({ slug: "gmail", classes: ["read", "write"] });
    expect(sameGrant(drafts, draftFromAllowlist(toAllowlist(drafts)))).toBe(true);
    expect(sameGrant(drafts, removeApp(drafts, "gmail"))).toBe(false);
    expect(draftFromAllowlist(null)).toEqual([]);
  });

  it("tools turned off for a Bot travel in the grant, sorted; none left is no `off` at all", () => {
    let drafts = setToolOff(addApp([], "gmail"), "gmail", "users.messages.send", true);
    drafts = setToolOff(drafts, "gmail", "users.drafts.create", true);
    expect(toAllowlist(drafts)).toEqual({ version: 1, apps: [{ slug: "gmail", classes: ["read"], off: ["users.drafts.create", "users.messages.send"] }] });
    expect(sameGrant(drafts, addApp([], "gmail"))).toBe(false);
    expect(sameGrant(draftFromAllowlist(toAllowlist(drafts)), drafts)).toBe(true);
    const back = setToolOff(setToolOff(drafts, "gmail", "users.drafts.create", false), "gmail", "users.messages.send", false);
    expect(toAllowlist(back)).toEqual({ version: 1, apps: [{ slug: "gmail", classes: ["read"] }] });
    expect(sameGrant(back, addApp([], "gmail"))).toBe(true);
  });
});

describe("tool switches", () => {
  const tool = (appTool: string, cls: "read" | "write" | "outbound" | "destructive") => ({
    name: `gmail_${appTool.replace(/\./g, "_")}`,
    qualifiedName: `mcp__connectors__gmail_${appTool.replace(/\./g, "_")}`,
    appTool,
    title: appTool,
    class: cls,
    kind: cls === "read" ? ("query" as const) : ("mutation" as const),
  });
  const tools = [tool("users.messages.send", "outbound"), tool("users.messages.list", "read"), tool("users.drafts.create", "write"), tool("users.labels.list", "read")];
  const view = (groups: ReturnType<typeof toolSwitches>) => groups.map((group) => [group.cls, group.tools.map((row) => `${row.tool.appTool}:${row.on ? "on" : "off"}${row.lock ? `:${row.lock}` : ""}`)]);

  it("the app's page: grouped by class in order, off where turned off, nothing locked", () => {
    expect(view(toolSwitches(tools, { off: ["users.labels.list"] }))).toEqual([
      ["read", ["users.messages.list:on", "users.labels.list:off"]],
      ["write", ["users.drafts.create:on"]],
      ["outbound", ["users.messages.send:on"]],
    ]);
  });

  it("a Bot's apps: the class ceiling and the app's page lock what they leave out", () => {
    expect(view(toolSwitches(tools, { off: ["users.messages.list"], everyBot: ["users.labels.list"], classes: ["read", "write"] }))).toEqual([
      ["read", ["users.messages.list:off", "users.labels.list:off:every-bot"]],
      ["write", ["users.drafts.create:on"]],
      ["outbound", ["users.messages.send:off:class"]],
    ]);
  });
});

describe("what each class means", () => {
  it("says what the Bot could do, and whether it asks first at the Bot's permission level", () => {
    const gmail = connectorApp("gmail");
    for (const level of ["ask", "important", "everything", null] as const) expect(classConsequence("read", gmail, level)).toMatch(/without asking/);
    expect(classConsequence("outbound", gmail, "important")).toBe("Can send email as you and set up forwarding. Shows you the draft and asks first.");
    expect(classConsequence("outbound", connectorApp("slack"), "important")).toBe("Can post messages as you. Shows you the message and asks first.");
    expect(classConsequence("outbound", connectorApp("google-calendar"), "ask")).toMatch(/^Can create events and invite people as you\. Asks you first\.$/);
    expect(classConsequence("destructive", gmail, "important")).toMatch(/delete or trash.*Asks you first\.$/);
    // The default level runs app changes; Acts without asking runs sends and deletes too.
    expect(classConsequence("write", gmail, "important")).toBe("Can save drafts and change labels in Gmail. Its permission level lets it do this without asking.");
    expect(classConsequence("write", gmail, "ask")).toBe("Can save drafts and change labels in Gmail. Asks you first.");
    for (const cls of ["outbound", "destructive"] as const) expect(classConsequence(cls, connectorApp("notion"), "everything")).toMatch(/lets it do this without asking\.$/);
    // Not read yet: what it can do, and no claim about asking.
    for (const cls of ["write", "outbound", "destructive"] as const) expect(classConsequence(cls, connectorApp("notion"), null)).not.toMatch(/ask/i);
    expect(classConsequence("financial", connectorApp("stripe"), "everything")).toBe("Moving money is off for now.");
  });

  it("Executor's kebab slugs get the chat's app looks", () => {
    expect(connectorApp("google-calendar")).toMatchObject({ slug: "google_calendar", label: "Calendar", kind: "calendar" });
    expect(connectorApp("acme-crm")).toMatchObject({ label: "Acme crm", kind: "other" });
  });
});

describe("ceilings and issues", () => {
  const spec = { requiredConnectors: [{ app: "gmail", classes: ["read" as const, "write" as const], reason: "Drafts replies." }] };

  it("an imported Bot gets at most what it asked for; an authored one only suggestions", () => {
    const imported = grantCeiling(spec, { trust: { origin: "imported" } });
    const drafts = setClass(addApp(addApp([], "gmail"), "slack"), "gmail", "outbound", true);
    const issues = grantIssues(drafts, imported, [app("gmail"), app("slack")]);
    expect(issues.blocking.map((issue) => [issue.kind, issue.slug])).toEqual([
      ["above-ceiling", "gmail"],
      ["not-requested", "slack"],
    ]);
    expect(issues.blocking[0]!.message).toBe("This imported Bot asked for read, change in Gmail, not send.");
    const promoted = grantCeiling(spec, { trust: { origin: "imported", promotedAt: "2026-10-14T00:00:00Z" } });
    expect(grantIssues(drafts, promoted, null).blocking).toEqual([]);
    expect(grantIssues(drafts, grantCeiling(spec, { trust: { origin: "authored" } }), null).blocking).toEqual([]);
  });

  it("notes apps that are not connected or not in Executor", () => {
    const drafts = addApp(addApp([], "slack"), "notion");
    const notes = grantIssues(drafts, grantCeiling(null, null), [app("slack", { state: "not_connected" })]).notes;
    expect(notes.map((note) => note.kind)).toEqual(["not-connected", "not-installed"]);
  });

  it("lists the template's suggested apps within what v1 can grant", () => {
    const withMoney = { requiredConnectors: [...spec.requiredConnectors, { app: "stripe", classes: ["read" as const, "financial" as const], reason: "Receipts.", optional: true }] };
    const rows = suggestedApps(withMoney, [app("gmail")], addApp([], "gmail"));
    expect(rows.map((row) => [row.slug, row.classes, row.granted, row.app?.slug ?? null, row.optional])).toEqual([
      ["gmail", ["read", "write"], true, "gmail", false],
      ["stripe", ["read"], false, null, true],
    ]);
  });

  it("counts the tools a grant gives and hides", () => {
    expect(toolCounts(app("gmail"), ["read", "outbound"])).toEqual({ granted: 4, hidden: 4 });
    expect(toolCounts(null, ["read"])).toEqual({ granted: 0, hidden: 0 });
  });
});

describe("who may have connectors", () => {
  it("Claude Bots only in v1 (the fake agent in dev)", () => {
    expect(connectorSupport({ driver: "claudeAgent", instanceId: "claude-bots" })).toEqual({ ok: true });
    expect(connectorSupport({ driver: "codex", instanceId: "codex" })).toEqual({ ok: false, reason: "Apps work with Claude Bots. Codex Bots can't use apps yet." });
    expect(connectorSupport({ driver: "opencode", instanceId: "other" })).toEqual({ ok: false, reason: "Apps work with Claude Bots only." });
    expect(connectorSupport({ driver: "acpRegistry", instanceId: "fake" })).toMatchObject({ ok: false });
    expect(connectorSupport({ driver: "acpRegistry", instanceId: "fake", dev: true })).toEqual({ ok: true });
  });

  it("finds the Bots an app is installed for", () => {
    const overview: ConnectorsOverview = {
      bots: [
        { botId: "chief", allowlist: { version: 1, apps: [{ slug: "gmail", classes: ["read"] }] }, installed: true, snapshot: "s", installedAt: null, problem: null },
        { botId: "old", allowlist: { version: 1, apps: [{ slug: "gmail", classes: ["read"] }] }, installed: false, snapshot: null, installedAt: null, problem: null },
      ],
    };
    expect(botsUsingApp(overview, "gmail")).toEqual(["chief"]);
    expect(botsUsingApp(null, "gmail")).toEqual([]);
  });
});

describe("the audit in words", () => {
  it("names the app and action, and says how each call went", () => {
    const base = { ts: "2026-10-14T12:00:00.000Z", inputHash: "sha256:x" };
    expect(auditRow({ ...base, tool: "gmail_users_messages_list", app: "gmail", class: "read", decision: "auto", result: "ok" })).toMatchObject({ app: "Gmail", action: "list messages", outcome: "ran", label: "Ran", tone: "neutral" });
    expect(auditRow({ ...base, tool: "gmail_users_messages_send", app: "gmail", class: "outbound", decision: "approved", result: "ok" })).toMatchObject({ action: "send message", outcome: "approved", tone: "good" });
    expect(auditRow({ ...base, tool: "gmail_users_messages_send", decision: "refused", result: "refused", errorCode: "rules_changed" })).toMatchObject({ outcome: "refused", label: "Refused: rules changed", tone: "bad" });
    expect(auditRow({ ...base, tool: "slack_chat_post_message", app: "slack", decision: "approved", result: "denied" })).toMatchObject({ outcome: "declined" });
    expect(auditRow({ ...base, tool: "connectors_status", class: "read", decision: "auto", result: "ok" })).toMatchObject({ app: "Connectors", action: "check status" });
    expect(auditRow({ ...base, tool: "google_calendar_events_insert", app: "google-calendar", decision: "approved", result: "error", errorCode: "UpstreamError" })).toMatchObject({ app: "Calendar", outcome: "failed" });
  });
});

describe("the sandbox rule (review F5 round 1)", () => {
  const policy = (nonReadAllowed: boolean) => ({ nonReadAllowed, warning: UNSANDBOXED_CONNECTORS_WARNING });
  const drafts = setClass(addApp(addApp([], "gmail"), "google-calendar"), "gmail", "outbound", true);

  it("knows which classes act, and makes any grant read-only", () => {
    expect(actingClasses(["read", "write", "outbound", "destructive", "financial"])).toEqual(["write", "outbound", "destructive"]);
    expect(grantActs(drafts)).toBe(true);
    expect(grantActs(readOnly(drafts))).toBe(false);
    expect(toAllowlist(readOnly(drafts)).apps.map((entry) => entry.classes)).toEqual([["read"], ["read"]]);
  });

  it("blocks an acting grant while acting grants are not allowed, with the warning as the message", () => {
    const ceiling = grantCeiling(null, null);
    expect(grantIssues(drafts, ceiling, null, policy(false)).blocking).toEqual([{ kind: "needs-sandbox", slug: "gmail", classes: ["outbound"], message: UNSANDBOXED_CONNECTORS_WARNING }]);
    expect(grantIssues(readOnly(drafts), ceiling, null, policy(false)).blocking).toEqual([]);
    expect(grantIssues(drafts, ceiling, null, policy(true)).blocking).toEqual([]);
    // No policy known (an older launcher): the launcher decides on save.
    expect(grantIssues(drafts, ceiling, null).blocking).toEqual([]);
  });

  it("says an approved call ran", () => {
    expect(auditRow({ ts: "2026-10-14T08:00:00Z", tool: "gmail_users_messages_send", app: "gmail", class: "outbound", decision: "approved", result: "ok" }).label).toBe("Approved · ran");
  });
});

describe("appsNeedingAttention (C-007)", () => {
  it("flags only apps a Bot is granted that don't work now", () => {
    const apps = [app("gmail", { state: "connected" }), app("notion", { name: "Notion", state: "unhealthy", reason: "AuthExpired" }), app("slack", { name: "Slack", state: "not_connected" }), app("linear", { name: "Linear", state: "unhealthy" })];
    const overview: ConnectorsOverview = {
      bots: [
        { botId: "chief", allowlist: { version: 1, apps: [{ slug: "gmail", classes: ["read"] }, { slug: "notion", classes: ["read"] }, { slug: "slack", classes: ["read"] }] }, installed: true, snapshot: "s", installedAt: null, problem: null },
        { botId: "old", allowlist: { version: 1, apps: [{ slug: "linear", classes: ["read"] }] }, installed: false, snapshot: null, installedAt: null, problem: null },
      ],
    };
    expect(appsNeedingAttention(apps, overview)).toEqual(["Notion", "Slack"]);
    expect(appsNeedingAttention(apps, null)).toEqual([]);
  });
});

describe("appsNeedingYou (the owner row's amber line)", () => {
  const overview: ConnectorsOverview = {
    bots: [{ botId: "chief", allowlist: { version: 1, apps: [{ slug: "gmail", classes: ["read"] }, { slug: "notion", classes: ["read"] }, { slug: "slack", classes: ["read"] }] }, installed: true, snapshot: "s", installedAt: null, problem: null }],
  };
  it("flags the granted apps that don't work or are signed out, never one no Bot uses", () => {
    const apps = [app("gmail", { name: "Gmail", state: "connected", status: "signed_out" }), app("notion", { name: "Notion", state: "connected" }), app("slack", { name: "Slack", state: "not_connected" }), app("linear", { name: "Linear", state: "unhealthy" })];
    expect(appsNeedingYou(apps, overview).map((entry) => entry.name)).toEqual(["Gmail", "Slack"]);
    expect(appsNeedingYou(apps, null)).toEqual([]);
  });
  it("says it in one line", () => {
    expect(appsNeedingYouLine([])).toBeNull();
    expect(appsNeedingYouLine([{ name: "Gmail", status: "signed_out" }])).toBe("Gmail is signed out");
    expect(appsNeedingYouLine([{ name: "Gmail" }])).toBe("Gmail needs you");
    expect(appsNeedingYouLine([{ name: "Gmail" }, { name: "Notion" }])).toBe("Gmail and Notion need you");
    expect(appsNeedingYouLine([{ name: "Gmail" }, { name: "Notion" }, { name: "Slack" }])).toBe("3 apps need you");
  });
});

describe("appAttention (C-003)", () => {
  const of = (state: CatalogApp["state"], reason?: string) => appAttention({ state, name: "Notion", ...(reason === undefined ? {} : { reason }) });

  it("says what is wrong without Executor's tags, and offers only the action that fixes it", () => {
    expect(of("unhealthy", "AppNotDeployed")).toEqual({ line: "Not set up yet: add it in Connect apps", action: "add-in-executor" });
    expect(of("not_installed", "not_found").action).toBe("add-in-executor");
    expect(of("unhealthy", "AuthExpired")).toEqual({ line: "Sign-in expired: connect it again", action: "reconnect" });
    expect(of("unhealthy", "OAuthRefreshFailed").action).toBe("reconnect");
    expect(of("unhealthy", "account_mismatch").action).toBe("reconnect");
    expect(of("unhealthy", "router_errors: timeout").action).toBe(null);
    expect(of("unhealthy", "backend_error")).toEqual({ line: "Unavailable right now: try again later", action: null });
    expect(of("blocked", "management_app").action).toBe(null);
    for (const reason of ["AppNotDeployed", "AuthExpired", "router_errors: x", "backend_error", "ambiguous_slug"]) {
      expect(of("unhealthy", reason).line).not.toMatch(/AppNotDeployed|AuthExpired|router_errors|backend_error|ambiguous_slug/);
    }
  });
});
