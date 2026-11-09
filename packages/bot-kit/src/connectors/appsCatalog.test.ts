import { describe, expect, it } from "vite-plus/test";

import type { AvailableAppEntry, CatalogApp, ExecutorStatus } from "../control/index.ts";
import { appGroup, appsListedHere, buildAppCards, cardLine, connectedCards, connectedCount, entrySignIn, filterCards, iconFor, installedState, pastedUrl, recommendedCards, signInMethods } from "./appsCatalog.ts";
import { MCP_PRESETS } from "./appsSetup.ts";

const entry = (id: string, name: string, rank: number, extra: Partial<AvailableAppEntry> = {}): AvailableAppEntry => ({
  id,
  package: `@executor.sh/${id}`,
  name,
  description: `${name} things`,
  category: null,
  rank,
  auth: [{ method: "oauth", kind: "oauth2", label: null }],
  icons: [],
  added: false,
  ...extra,
});

const app = (id: string, slug: string, name: string, extra: Partial<CatalogApp> = {}): CatalogApp => ({
  id,
  slug,
  name,
  state: "connected",
  status: "connected",
  requirements: [{ name: slug, scope: "user", provider: `prv_${slug}`, providerName: name, methods: [{ method: "oauth", type: "oauth2", label: `Sign in with ${name}` }] }],
  accounts: [{ requirement: slug, id: "acc_1", label: "pat@example.com", method: "oauth" }],
  tools: [],
  filtered: [],
  classes: { read: 0, write: 0, outbound: 0, destructive: 0, financial: 0 },
  copiedFrom: `@executor.sh/${slug}`,
  ...extra,
});

// The feed's head as the owner's runtime lists it (2026-10-20).
const ENTRIES: ReadonlyArray<AvailableAppEntry> = [
  entry("gmail", "Gmail", 0, { category: "email" }),
  entry("google-calendar", "Google Calendar", 1, { category: "scheduling & booking" }),
  entry("google-drive", "Google Drive", 2, { category: "file management & storage" }),
  entry("outlook", "Outlook", 3, { category: "email" }),
  entry("notion", "Notion", 7, { category: "notes", auth: [{ method: "token", kind: "secrets", label: "Internal integration secret" }] }),
  entry("slack", "Slack", 8, { category: "team chat" }),
  entry("airtable", "Airtable", 9, { category: "databases" }),
  entry("linear", "Linear", 18, { category: "project management" }),
  entry("github", "GitHub", 19, { category: "developer tools" }),
  entry("resend", "Resend", 400, { category: "email", auth: [{ method: "apiKey", kind: "secrets", label: "API key" }] }),
  entry("weather", "Weather", 900, { category: null, auth: [] }),
];

describe("the apps grid (apps-v2 §1)", () => {
  it("maps the feed's free-text categories to the chips; unknown ones are Other", () => {
    expect([appGroup("email"), appGroup("team chat"), appGroup("scheduling & booking"), appGroup("notes"), appGroup("crm"), appGroup("developer tools"), appGroup("ai web scraping"), appGroup("payment processing"), appGroup("knitting"), appGroup(null)]).toEqual([
      "email",
      "email",
      "calendar",
      "docs",
      "work",
      "code",
      "ai",
      "commerce",
      "other",
      "other",
    ]);
  });

  it("one card per catalog entry, the preset standing in for its namesake, each added app on its entry's card, custom apps last", () => {
    const cards = buildAppCards({
      entries: ENTRIES,
      apps: [app("app_gmail", "gmail", "Gmail"), app("app_wiki", "team-wiki", "Team wiki", { copiedFrom: null, requirements: [], accounts: [], status: "no_sign_in" }), app("app_exec", "executor", "Executor", { state: "blocked" })],
      presets: MCP_PRESETS,
    });
    const byKey = new Map(cards.map((card) => [card.key, card]));
    expect(byKey.get("entry:gmail")?.state).toBe("connected");
    expect(byKey.get("entry:gmail")?.app?.id).toBe("app_gmail");
    expect(byKey.has("entry:notion")).toBe(false);
    expect(byKey.get("preset:notion")?.state).toBe("connect");
    expect(byKey.get("preset:notion")?.group).toBe("docs");
    expect(byKey.get("entry:resend")?.state).toBe("connect");
    expect(byKey.get("entry:weather")?.state).toBe("add");
    expect(byKey.get("app:app_wiki")?.state).toBe("no_sign_in");
    expect(cards.some((card) => card.app?.slug === "executor")).toBe(false);
    expect(connectedCount(cards)).toBe(2);
    expect(cardLine(byKey.get("entry:gmail")!)).toBe("pat@example.com");
  });

  it("a one-tap app shows its logo and category before apps are set up, and the catalog's once it lists the app", () => {
    const off = new Map(buildAppCards({ entries: [], apps: [], presets: MCP_PRESETS }).map((card) => [card.key, card]));
    for (const id of ["notion", "linear", "atlassian"]) {
      const icon = iconFor(off.get(`preset:${id}`)?.icons ?? [], "dark");
      expect(icon?.url).toMatch(/^\/v1\/executor\/icons\/[0-9a-f]{16}\.svg$/);
    }
    expect(off.get("preset:atlassian")?.name).toBe("Atlassian");
    // The feed lists Jira and Confluence, never Atlassian: its card is under Work either way.
    expect([off.get("preset:atlassian")?.group, off.get("preset:notion")?.group]).toEqual(["work", "docs"]);
    expect(cardLine(off.get("preset:atlassian")!)).toBe("Jira and Confluence");
    const listed = [{ url: "/v1/executor/icons/0123456789abcdef.svg", theme: null }] as const;
    const on = buildAppCards({ entries: [entry("notion", "Notion", 7, { icons: listed })], apps: [], presets: MCP_PRESETS });
    expect(on.find((card) => card.key === "preset:notion")?.icons).toEqual(listed);
  });

  it("an app added under a one-tap app's old name is still that app's card, not a second one", () => {
    const added = app("app_atl", "atlassian-jira-confluence", "Atlassian (Jira, Confluence)", { copiedFrom: null });
    const cards = buildAppCards({ entries: [], apps: [added], presets: MCP_PRESETS });
    expect(cards.filter((card) => card.app?.id === "app_atl").map((card) => card.key)).toEqual(["preset:atlassian"]);
    expect(cards.find((card) => card.key === "preset:atlassian")?.state).toBe("connected");
  });

  it("Recommended: ≤ 6 not connected, ours first, then the feed's hand-picked head", () => {
    const cards = buildAppCards({ entries: ENTRIES, apps: [app("app_gmail", "gmail", "Gmail")], presets: MCP_PRESETS });
    expect(recommendedCards(cards).map((card) => card.name)).toEqual(["Google Calendar", "Notion", "Linear", "Slack", "Google Drive", "Airtable"]);
    expect(recommendedCards(cards, { limit: 3 })).toHaveLength(3);
  });

  it("searches name, line and category (a name match first); a chip narrows it; a pasted address is a URL", () => {
    const cards = buildAppCards({ entries: ENTRIES, apps: [], presets: MCP_PRESETS });
    expect(filterCards(cards, { query: "gm" }).map((card) => card.name)).toEqual(["Gmail"]);
    expect(filterCards(cards, { query: "calendar things" }).map((card) => card.name)).toEqual(["Google Calendar"]);
    expect(filterCards(cards, { group: "email" }).map((card) => card.name)).toEqual(["Gmail", "Outlook", "Resend", "Slack"]);
    expect(filterCards(cards, { query: "zzz" })).toEqual([]);
    expect(pastedUrl(" https://mcp.example.com/mcp ")).toBe("https://mcp.example.com/mcp");
    expect(pastedUrl("gmail")).toBeNull();
  });

  it("states from the launcher's status: signed out, down, not signed in; Your apps lists signed-out first", () => {
    expect(installedState(app("a", "gmail", "Gmail", { status: "signed_out" }))).toBe("signed_out");
    expect(installedState(app("a", "gmail", "Gmail", { status: "down" }))).toBe("down");
    expect(installedState(app("a", "gmail", "Gmail", { status: "not_signed_in", accounts: [] }))).toBe("not_signed_in");
    // An older launcher: connectors-mcp's state.
    const { status: _status, ...old } = app("a", "gmail", "Gmail", { state: "not_connected" });
    expect(installedState(old as CatalogApp)).toBe("not_signed_in");
    const cards = buildAppCards({ entries: ENTRIES, apps: [app("1", "gmail", "Gmail"), app("2", "slack", "Slack", { status: "signed_out" })] });
    expect(connectedCards(cards).map((card) => card.name)).toEqual(["Slack", "Gmail"]);
    expect(cardLine(cards.find((card) => card.name === "Slack")!)).toBe("Signed out");
  });

  it("a browser sign-in first, then keys; an entry's kinds before it is added; the icon for the theme", () => {
    const methods = signInMethods({ name: "x", scope: "user", provider: "p", providerName: "X", methods: [{ method: "token", type: "secrets", label: "Token" }, { method: "oauth", type: "oauth2", label: "Sign in" }] });
    expect(methods.map((method) => method.method)).toEqual(["oauth", "token"]);
    expect(entrySignIn(ENTRIES[4]!)).toEqual({ browser: false, key: true });
    expect(iconFor([{ url: "/l", theme: "light" }, { url: "/d", theme: "dark" }], "dark")?.url).toBe("/d");
    expect(iconFor([{ url: "/any", theme: null }], "dark")?.url).toBe("/any");
    expect(iconFor([], "light")).toBeNull();
  });
});

describe("appsListedHere (what a new Bot's intro may name)", () => {
  const status = (extra: Partial<ExecutorStatus>) => ({ configured: true, mode: "managed", reachable: true, findings: [], problems: [], ...extra }) as unknown as ExecutorStatus;

  it("is unknown without a status, and nothing can run on a host that can't run apps", () => {
    expect(appsListedHere({ status: null, entries: null, apps: null })).toBeNull();
    expect(appsListedHere({ status: status({ configured: false, reachable: false, mode: null, hostProblem: "glibc 2.26" }), entries: null, apps: null })).toEqual({ canRun: false, listed: [] });
  });

  it("lists Connect apps' cards once apps are on, and doesn't know while they're off or a read failed", () => {
    expect(appsListedHere({ status: status({ configured: false, reachable: false }), entries: null, apps: null })).toEqual({ canRun: true, listed: null });
    expect(appsListedHere({ status: status({}), entries: null, apps: [] })).toEqual({ canRun: true, listed: null });
    const here = appsListedHere({ status: status({}), entries: [entry("gmail", "Gmail", 0)], apps: [] });
    expect(here?.canRun).toBe(true);
    expect(here?.listed?.map((card) => card.id)).toEqual([...MCP_PRESETS.map((preset) => preset.id), "gmail"]);
  });
});
