import { describe, expect, it } from "vite-plus/test";

import { decodeBotState, encodeBotState } from "./botState.ts";

const sri = (char: string) => `sha256-${char.repeat(42)}A=`;
const at = "2026-10-14T07:30:00Z";

const authored = {
  stateVersion: 1,
  slug: "inbox-triage-2",
  environmentId: "env-1",
  projectId: "project-1",
  workspaceRoot: "/home/ana/open-bots/bots/inbox-triage-2",
  homeThreadId: "thread-1",
  placement: { section: null, pinned: false, hidden: false },
  primary: false,
  providerInstanceId: null,
  model: null,
  install: { source: { kind: "authored" }, specId: "inbox-triage", version: "1.0.0", installedAt: at },
  trust: { origin: "authored" },
  createdAt: at,
  updatedAt: at,
};

const imported = {
  ...authored,
  install: {
    source: { kind: "url", uri: "https://gist.github.com/ana/1" },
    specId: "inbox-triage",
    version: "1.2.0",
    integrity: sri("a"),
    signer: { kind: "ssh", identity: "github:ana", fingerprint: "SHA256:abc", verifiedAt: at },
    planDigest: sri("b"),
    consentedAt: at,
    installedAt: at,
    baseFiles: { "skills/triage/SKILL.md": sri("c") },
  },
  trust: { origin: "imported" },
  routines: { "morning-brief": { scheduledTaskId: "task-1" } },
  grants: [{ app: "gmail", account: "acct-1", classes: ["read"], tools: ["gmail_search"], grantedAt: at }],
  generated: { "SOUL.md": sri("d"), "CLAUDE.md": sri("e"), ".mcp.json": sri("f") },
  memory: { audiences: { "MEMORY.md": "private", "knowledge/inbox-rules.md": "public", "notes/family.md": "owner-shared" } },
  rooms: [{ room: "launch-crew", memberProjectId: "project-9", memberThreadId: null }],
};

describe("BotState v1", () => {
  it("decodes an authored Bot with empty defaults", () => {
    const state = decodeBotState(authored);
    expect(state.slug).toBe("inbox-triage-2");
    expect(state.install.specId).toBe("inbox-triage");
    expect(state.routines).toEqual({});
    expect(state.grants).toEqual([]);
    expect(state.generated).toEqual({});
    expect(state.memory).toEqual({ audiences: {} });
    expect(state.rooms).toEqual([]);
    expect(state.install.baseFiles).toEqual({});
  });

  it("decodes an imported Bot with receipt, grants, routines, digests, audiences and rooms, and round-trips", () => {
    const state = decodeBotState(imported);
    expect(state.trust.origin).toBe("imported");
    expect(state.routines["morning-brief"]?.scheduledTaskId).toBe("task-1");
    expect(state.grants[0]?.classes).toEqual(["read"]);
    expect(state.rooms[0]?.memberThreadId).toBeNull();
    expect(decodeBotState(JSON.parse(JSON.stringify(encodeBotState(state))))).toEqual(state);
  });

  it("keeps the fallback models the owner picked, and never adds the key to a state without them", () => {
    expect(encodeBotState(decodeBotState(authored))).not.toHaveProperty("fallback");
    const fallback = { kind: "list", models: [{ instanceId: "codex-bots", model: "gpt-5.5", options: [{ id: "reasoningEffort", value: "medium" }] }, { instanceId: "claude-bots", model: "claude-opus-5-5" }] };
    const picked = decodeBotState({ ...authored, fallback });
    expect(encodeBotState(picked).fallback).toEqual(fallback);
    expect(() => decodeBotState({ ...authored, fallback: { kind: "list", models: [] } })).toThrow();
    expect(() => decodeBotState({ ...authored, fallback: { kind: "list", models: [fallback.models[1], fallback.models[1]] } })).toThrow();
    expect(() => decodeBotState({ ...authored, fallback: { kind: "automatic" } })).toThrow();
    expect(() => decodeBotState({ ...authored, fallback: { kind: "list", models: Array.from({ length: 6 }, (_, index) => ({ instanceId: "claude-bots", model: `m${index}` })) } })).toThrow();
  });

  it("keeps known destinations as hashes, and never adds the key to a state without them", () => {
    // An older launcher refuses unknown keys: a state without the field must encode without it.
    expect(encodeBotState(decodeBotState(authored))).not.toHaveProperty("knownDestinations");
    const known = decodeBotState({ ...authored, knownDestinations: ["0123456789abcdef"] });
    expect(known.knownDestinations).toEqual(["0123456789abcdef"]);
    expect(encodeBotState(known).knownDestinations).toEqual(["0123456789abcdef"]);
    expect(() => decodeBotState({ ...authored, knownDestinations: ["mail:lilet@northwind.example"] })).toThrow(/16 lowercase hex digits/);
    expect(() => decodeBotState({ ...authored, knownDestinations: ["0123456789abcdef", "0123456789abcdef"] })).toThrow();
    // Beside the creation intro, both round-trip.
    const both = decodeBotState({ ...authored, knownDestinations: ["0123456789abcdef"], intro: { status: "pending" } });
    expect(encodeBotState(both)).toMatchObject({ knownDestinations: ["0123456789abcdef"], intro: { status: "pending" } });
  });

  it("keeps a reading voice when set, and never adds the key to a state without one", () => {
    expect(encodeBotState(decodeBotState(authored))).not.toHaveProperty("voice");
    const voiced = decodeBotState({ ...authored, voice: { name: "Samantha", lang: "en-US" } });
    expect(voiced.voice).toEqual({ name: "Samantha", lang: "en-US" });
    expect(encodeBotState(voiced).voice).toEqual({ name: "Samantha", lang: "en-US" });
    expect(decodeBotState(JSON.parse(JSON.stringify(encodeBotState(voiced))))).toEqual(voiced);
    expect(() => decodeBotState({ ...authored, voice: { name: "Sam\nantha", lang: "en-US" } })).toThrow();
    expect(() => decodeBotState({ ...authored, voice: { name: "x".repeat(201), lang: "en-US" } })).toThrow();
    expect(() => decodeBotState({ ...authored, voice: { name: "Samantha", lang: "x".repeat(36) } })).toThrow();
    expect(() => decodeBotState({ ...authored, voice: { name: "Samantha" } })).toThrow();
  });

  it("no longer carries memoryFiles (the folder is the list)", () => {
    expect(decodeBotState({ ...authored, memoryFiles: ["memory/x.md"] })).not.toHaveProperty("memoryFiles");
  });

  it("requires an import to record what was consented to", () => {
    for (const key of ["integrity", "planDigest", "consentedAt"] as const) {
      const { [key]: _omitted, ...install } = imported.install;
      expect(() => decodeBotState({ ...imported, install }), key).toThrow(new RegExp(key));
    }
  });

  it("keeps imported Bots marked imported until promoted", () => {
    expect(() => decodeBotState({ ...imported, trust: { origin: "authored" } })).toThrow(/imported/);
    expect(decodeBotState({ ...imported, trust: { origin: "imported", promotedAt: at } }).trust.promotedAt).toBe(at);
  });

  it("validates grants and audiences", () => {
    const grant = imported.grants[0]!;
    expect(() => decodeBotState({ ...imported, grants: [{ ...grant, classes: ["admin"] }] })).toThrow();
    expect(() => decodeBotState({ ...imported, grants: [{ ...grant, classes: [] }] })).toThrow();
    expect(() => decodeBotState({ ...imported, grants: [grant, grant] })).toThrow(/duplicate/);
    expect(decodeBotState({ ...imported, grants: [grant, { ...grant, account: "acct-2" }] }).grants).toHaveLength(2);
    expect(() => decodeBotState({ ...imported, memory: { audiences: { "MEMORY.md": "everyone" } } })).toThrow();
  });

  it("rejects bad timestamps and slugs", () => {
    expect(() => decodeBotState({ ...authored, createdAt: "2026-10-14" })).toThrow();
    expect(() => decodeBotState({ ...authored, slug: "Inbox" })).toThrow();
  });

  it("keeps USER.md, MEMORY.md, DREAMS.md and memory/** private: sharing is per snippet", () => {
    for (const path of ["USER.md", "MEMORY.md", "DREAMS.md", "memory/2026-10-14.md", "user.md"]) {
      for (const audience of ["owner-shared", "room", "public"]) {
        expect(() => decodeBotState({ ...authored, memory: { audiences: { [path]: audience } } }), `${path}=${audience}`).toThrow(
          /always private/,
        );
      }
      expect(decodeBotState({ ...authored, memory: { audiences: { [path]: "private" } } }).memory.audiences[path]).toBe("private");
    }
  });

  it("only takes plain relative paths as memory keys", () => {
    for (const path of ["../other-bot/MEMORY.md", "/etc/passwd", "notes/../MEMORY.md", ".claude/x.md", "notes//x.md", "notes/x.md."]) {
      expect(() => decodeBotState({ ...authored, memory: { audiences: { [path]: "public" } } }), path).toThrow();
    }
  });

  it("pins git installs to a commit", () => {
    const git = { ...imported, install: { ...imported.install, source: { kind: "git", uri: "https://github.com/ana/bots" } } };
    expect(() => decodeBotState(git)).toThrow(/commit/);
    const pinned = { ...git, install: { ...git.install, source: { ...git.install.source, commit: "0123456789abcdef0123456789abcdef01234567" } } };
    expect(decodeBotState(pinned).install.source.commit).toHaveLength(40);
  });

  it("only grants tools of the granted app", () => {
    const grant = imported.grants[0]!;
    expect(() => decodeBotState({ ...imported, grants: [{ ...grant, tools: ["slack_send_message"] }] })).toThrow(/not a gmail tool/);
  });

  it("records the creation intro turn, and has none on older states", () => {
    expect(decodeBotState(authored).intro).toBeUndefined();
    expect(decodeBotState({ ...authored, intro: { status: "pending" } }).intro).toEqual({ status: "pending" });
    const sent = decodeBotState({ ...authored, intro: { status: "sent", at, messageId: "openbots-intro:thread-1" } });
    expect(decodeBotState(JSON.parse(JSON.stringify(encodeBotState(sent))))).toEqual(sent);
    expect(() => decodeBotState({ ...authored, intro: { status: "done" } })).toThrow();
    expect(() => decodeBotState({ ...authored, intro: { status: "sent", at: "yesterday" } })).toThrow();
    // The highest attempt whose ids were used (a refused one included): a whole number 1–9999.
    expect(decodeBotState({ ...authored, intro: { status: "pending", attempt: 2 } }).intro).toEqual({ status: "pending", attempt: 2 });
    for (const attempt of [0, 1.5, 10_000, "2"]) expect(() => decodeBotState({ ...authored, intro: { status: "sent", attempt } }), String(attempt)).toThrow();
  });

  it("records OpenBot's first run", () => {
    expect(decodeBotState(authored).firstRun).toBeUndefined();
    const done = decodeBotState({ ...authored, firstRun: { script: "openbot", step: "done", ownerName: "Ada", botName: "OpenBot", at } });
    expect(decodeBotState(JSON.parse(JSON.stringify(encodeBotState(done))))).toEqual(done);
    expect(() => decodeBotState({ ...authored, firstRun: { script: "openbot", step: "intro" } })).toThrow();
    expect(() => decodeBotState({ ...authored, firstRun: { script: "openbot", step: "name", ownerName: "A\nB" } })).toThrow();
  });

  it("keeps the Computer switch through a round trip, and has none on older states (off)", () => {
    expect(decodeBotState(authored).computer).toBeUndefined();
    expect("computer" in encodeBotState(decodeBotState(authored))).toBe(false);
    const on = decodeBotState({ ...authored, computer: { enabled: true } });
    expect(decodeBotState(JSON.parse(JSON.stringify(encodeBotState(on)))).computer).toEqual({ enabled: true });
    expect(() => decodeBotState({ ...authored, computer: { enabled: "yes" } })).toThrow();
  });
});
