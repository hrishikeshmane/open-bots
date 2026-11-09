/** The Connect apps catalog's sections: Recommended, one per category, no app under two headings. */
import { buildAppCards, MCP_PRESETS } from "@open-bots/bot-kit/connectors";
import type { AvailableAppEntry, CatalogApp } from "@open-bots/bot-kit/control";
import { describe, expect, it } from "vite-plus/test";

import { catalogSections, installedApps, installedLine, ownerSkills, searchSkills } from "./catalog";

const entry = (id: string, name: string, category: string | null, rank: number): AvailableAppEntry => ({
  id,
  package: `@executor.sh/${id}`,
  name,
  description: `${name} things`,
  category,
  rank,
  auth: [{ method: "oauth", kind: "oauth2", label: null }],
  icons: [],
  added: false,
});

const FEED: ReadonlyArray<AvailableAppEntry> = [
  ["gmail", "Gmail", "email"],
  ["google-calendar", "Google Calendar", "scheduling & booking"],
  ["google-drive", "Google Drive", "file management & storage"],
  ["outlook", "Outlook", "email"],
  ["slack", "Slack", "team chat"],
  ["zoom", "Zoom", "video conferencing"],
  ["resend", "Resend", "email"],
  ["mailchimp", "Mailchimp", "email newsletters"],
  ["calendly", "Calendly", "scheduling & booking"],
  ["dropbox", "Dropbox", "file management & storage"],
  ["github", "GitHub", "developer tools"],
  ["sentry", "Sentry", "server monitoring"],
  ["supabase", "Supabase", "databases"],
  ["stripe", "Stripe", "payment processing"],
  ["figma", "Figma", "images & design"],
  ["weather", "Weather", null],
].map(([id, name, category], rank) => entry(id as string, name as string, category ?? null, rank));

const gmail = {
  id: "app_gmail",
  slug: "gmail",
  name: "Gmail",
  state: "connected",
  status: "connected",
  copiedFrom: "@executor.sh/gmail",
  requirements: [{ name: "gmail", scope: "user", provider: "prv_g", providerName: "Gmail", methods: [] }],
  accounts: [{ requirement: "gmail", id: "acc_1", label: "pat@example.com", method: "oauth" }],
  tools: Array.from({ length: 12 }, (_, index) => ({ name: `t${index}` })),
  filtered: [],
  classes: { read: 0, write: 0, outbound: 0, destructive: 0, financial: 0 },
} as unknown as CatalogApp;

const cards = buildAppCards({ entries: FEED, apps: [gmail], presets: MCP_PRESETS });
const names = (list: ReadonlyArray<{ readonly name: string }>) => list.map((card) => card.name);

describe("catalogSections", () => {
  it("opens with Recommended, then one section per category in pill order", () => {
    const sections = catalogSections(cards);
    expect(sections[0]?.id).toBe("recommended");
    expect(sections[0]?.title).toBe("Recommended for you");
    expect(sections.slice(1).map((section) => section.id)).toEqual(["email", "calendar", "docs", "code", "commerce", "media", "other"]);
  });

  it("lists every app exactly once across the headings", () => {
    const sections = catalogSections(cards);
    const shown = sections.flatMap((section) => section.cards.map((card) => card.key));
    expect(new Set(shown).size).toBe(shown.length);
    for (const section of sections.slice(1)) for (const card of section.cards) expect(sections[0]?.cards.map((c) => c.key)).not.toContain(card.key);
  });

  it("keeps the Recommended it opened with, so an app connected there stays in place", () => {
    const opened = catalogSections(cards)[0]?.cards.map((card) => card.key) ?? [];
    const drive = { ...gmail, id: "app_drive", slug: "google-drive", name: "Google Drive", copiedFrom: "@executor.sh/google-drive" } as CatalogApp;
    const after = buildAppCards({ entries: FEED, apps: [gmail, drive], presets: MCP_PRESETS });
    expect(catalogSections(after)[0]?.cards.map((card) => card.key)).not.toContain("entry:google-drive");
    const pinned = catalogSections(after, { pinned: opened });
    expect(pinned[0]?.cards.map((card) => card.key)).toEqual(opened);
    expect(pinned[0]?.cards.find((card) => card.key === "entry:google-drive")?.state).toBe("connected");
    expect(pinned.slice(1).flatMap((section) => section.cards.map((card) => card.key))).not.toContain("entry:google-drive");
  });

  it("caps a category at four apps and offers View all only when it has more", () => {
    const email = catalogSections(cards).find((section) => section.id === "email");
    // Gmail is connected (not Recommended), Slack is Recommended: Email & chat keeps the rest.
    expect(email?.cards).toHaveLength(4);
    expect(email?.viewAll).toBe("email");
    const media = catalogSections(cards).find((section) => section.id === "media");
    expect(names(media?.cards ?? [])).toEqual(["Figma"]);
    expect(media?.viewAll).toBeNull();
  });

  it("shows a category's every app under its pill, Recommended ones too", () => {
    const sections = catalogSections(cards, { group: "email" });
    expect(sections).toHaveLength(1);
    expect(sections[0]?.title).toBe("Email & chat");
    expect(names(sections[0]?.cards ?? [])).toEqual(["Gmail", "Mailchimp", "Outlook", "Resend", "Slack", "Zoom"]);
  });

  it("is one All apps list for a small catalog, so nothing repeats", () => {
    const small = buildAppCards({ entries: [], apps: [], presets: MCP_PRESETS });
    const sections = catalogSections(small);
    expect(sections.map((section) => section.id)).toEqual(["all"]);
    expect(names(sections[0]?.cards ?? [])).toEqual(["Atlassian", "Linear", "Notion"]);
  });

  it("searches by name and line, best match first, in the chosen category", () => {
    expect(names(catalogSections(cards, { query: "goo" })[0]?.cards ?? [])).toEqual(["Google Calendar", "Google Drive"]);
    expect(catalogSections(cards, { query: "dropbox things" })[0]?.title).toBe("1 app");
    expect(names(catalogSections(cards, { query: "git", group: "code" })[0]?.cards ?? [])).toEqual(["GitHub"]);
    expect(catalogSections(cards, { query: "zzz" })[0]?.cards).toEqual([]);
  });

  it("has nothing to show before the catalog has any app", () => {
    expect(catalogSections([])).toEqual([]);
  });
});

describe("Manage", () => {
  it("lists the installed apps with who is signed in and how many actions", () => {
    const installed = installedApps(cards);
    expect(names(installed)).toEqual(["Gmail"]);
    expect(installedLine(installed[0]!)).toBe("pat@example.com · 12 actions");
  });

  it("says when an installed app is signed out instead", () => {
    const out = buildAppCards({ entries: FEED, apps: [{ ...gmail, status: "signed_out" } as CatalogApp] }).find((card) => card.name === "Gmail")!;
    expect(installedLine(out)).toBe("Signed out");
  });
});

describe("skills", () => {
  const skills = ownerSkills([
    [
      { name: "weekly-report", description: "Writes the Friday report" },
      { name: "openbots-approve", description: "OpenBots' own" },
    ],
    [{ name: "weekly-report", description: "the same skill from another provider" }, { name: "budget", description: null }],
  ]);

  it("are the owner's own, once each, A–Z", () => {
    expect(skills.map((skill) => skill.name)).toEqual(["budget", "weekly-report"]);
  });

  it("are found by name or description, and only for a search", () => {
    expect(searchSkills(skills, "friday").map((skill) => skill.name)).toEqual(["weekly-report"]);
    expect(searchSkills(skills, "BUD").map((skill) => skill.name)).toEqual(["budget"]);
    expect(searchSkills(skills, " ")).toEqual([]);
  });
});
