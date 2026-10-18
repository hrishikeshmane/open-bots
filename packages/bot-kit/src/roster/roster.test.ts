import { describe, expect, it } from "vite-plus/test";

import { decodeBotSpec, decodeBotState, type BotSpec } from "../domain/index.ts";
import { deriveAttention, type AttentionShell } from "./attention.ts";
import { botKey, buildRosterSections, parseRosterKey, type RosterEntry } from "./roster.ts";

const shell = (overrides: Partial<AttentionShell>): AttentionShell => ({
  status: "idle",
  pendingRuntimeRequest: null,
  lastError: null,
  latestRunCompletedAt: null,
  lastVisitedAt: null,
  activityRunStatus: null,
  ...overrides,
});

describe("deriveAttention", () => {
  it("is idle without a thread", () => {
    expect(deriveAttention(null).state).toBe("idle");
  });

  it("puts pending requests above everything", () => {
    const attention = deriveAttention(
      shell({ status: "running", pendingRuntimeRequest: { id: "r1", kind: "user_input", createdAt: "2026-10-14T00:00:00Z" } as never }),
    );
    expect(attention).toMatchObject({ state: "waiting", label: "Has a question", unread: true });
  });

  it("maps run statuses", () => {
    expect(deriveAttention(shell({ status: "running" })).state).toBe("working");
    expect(deriveAttention(shell({ status: "starting" })).state).toBe("thinking");
    expect(deriveAttention(shell({ status: "failed", lastError: "boom" })).state).toBe("failed");
  });

  it("is done when a run finished after the last visit", () => {
    const done = deriveAttention(
      shell({ latestRunCompletedAt: "2026-10-14T10:00:00Z" as never, lastVisitedAt: "2026-10-14T09:00:00Z" as never }),
    );
    expect(done).toMatchObject({ state: "done", unread: true });
    const seen = deriveAttention(
      shell({ latestRunCompletedAt: "2026-10-14T10:00:00Z" as never, lastVisitedAt: "2026-10-14T11:00:00Z" as never }),
    );
    expect(seen.state).toBe("idle");
  });
});

const spec = (slug: string, name: string): BotSpec =>
  decodeBotSpec({
    specVersion: 1,
    id: slug,
    version: "1.0.0",
    name,
    description: "",
    avatar: { shape: "circle", color: "#7c6cf2" },
    persona: { soul: "", rules: "Be terse." },
    provenance: { createdWith: "open-bots@test" },
  });

const entry = (slug: string, name: string, overrides: { pinned?: boolean; hidden?: boolean; section?: string | null; state?: "idle" | "waiting" } = {}): RosterEntry => ({
  kind: "bot",
  key: botKey(slug),
  slug,
  spec: spec(slug, name),
  state: decodeBotState({
    stateVersion: 1,
    slug,
    environmentId: "env",
    projectId: "p",
    workspaceRoot: `/bots/${slug}`,
    homeThreadId: null,
    placement: { section: overrides.section ?? null, pinned: overrides.pinned ?? false, hidden: overrides.hidden ?? false },
    primary: false,
    providerInstanceId: null,
    model: null,
    install: { source: { kind: "authored" }, specId: slug, version: "1.0.0", installedAt: "2026-10-14T00:00:00Z" },
    trust: { origin: "authored" },
    createdAt: "2026-10-14T00:00:00Z",
    updatedAt: "2026-10-14T00:00:00Z",
  }),
  attention: { state: overrides.state ?? "idle", unread: false, label: "" },
  lastActivityAt: null,
});

describe("buildRosterSections", () => {
  it("groups pinned, named sections, bots and hidden", () => {
    const { sections, hidden } = buildRosterSections([
      entry("zed", "Zed"),
      entry("chief", "Chief of Staff", { pinned: true }),
      entry("inbox", "Inbox Triage", { section: "Work" }),
      entry("old", "Old Bot", { hidden: true }),
      entry("ana", "Ana", { state: "waiting" }),
    ]);
    expect(sections.map((s) => [s.title, s.entries.map((e) => e.state?.slug)])).toEqual([
      ["Pinned", ["chief"]],
      ["Work", ["inbox"]],
      ["Bots", ["ana", "zed"]],
    ]);
    expect(hidden.map((e) => e.state?.slug)).toEqual(["old"]);
  });

  it("keeps the slug of an entry without state (it still has a folder and a URL)", () => {
    const stateless: RosterEntry = { ...entry("legacy", "Legacy"), state: null };
    const twin: RosterEntry = { ...entry("legacy-2", "Legacy"), state: null };
    const { sections, hidden } = buildRosterSections([twin, stateless]);
    expect(hidden).toEqual([]);
    expect(sections).toEqual([{ id: "bots", title: "Bots", entries: [stateless, twin] }]);
    expect(sections[0]?.entries.map((e) => [e.slug, e.key])).toEqual([
      ["legacy", "bot:legacy"],
      ["legacy-2", "bot:legacy-2"],
    ]);
  });

  it("round-trips roster keys", () => {
    expect(parseRosterKey(botKey("chief"))).toEqual({ kind: "bot", slug: "chief" });
    expect(parseRosterKey("nope")).toBeNull();
  });
});
