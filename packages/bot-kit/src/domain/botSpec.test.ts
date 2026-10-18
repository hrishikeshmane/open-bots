import * as Result from "effect/Result";
import { describe, expect, it } from "vite-plus/test";

import { decodeBotSpec, encodeBotSpec } from "./botSpec.ts";
import { decodeForeignBotSpec, ForeignBotSpecError, formatSpecPath, type SpecIssue } from "./decode.ts";
import { TOOL_CLASSES } from "./primitives.ts";
import { findSecrets, toShareableSpec } from "./share.ts";

/** A valid (canonical) SRI digest built from one base64 character. */
const sri = (char: string) => `sha256-${char.repeat(42)}A=`;

const minimal = {
  specVersion: 1,
  id: "inbox-triage",
  version: "1.2.0",
  name: "Inbox Triage",
  description: "Sorts the inbox.",
  avatar: { shape: "squircle", color: "#7c6cf2", glyph: "IT" },
  persona: { soul: "Calm, brief, exact.", rules: "Answer first. Draft, never send." },
  provenance: { createdWith: "open-bots@0.4.0" },
};

const full = {
  ...minimal,
  label: "Inbox",
  identity: { creature: "owl", vibe: "calm and exact" },
  author: { name: "Ana", url: "https://github.com/ana", handle: "ana" },
  license: "MIT",
  homepage: "https://example.com/inbox-triage",
  persona: {
    soul: "Calm, brief, exact.",
    rules: "Answer first. Draft, never send.",
    bootstrap: "Ask the owner three questions, then delete this file.",
    userTemplate: "- Name:\n- Timezone:",
    voicePreset: "colleague",
  },
  providers: [{ driver: "claudeAgent", model: "claude-sonnet-4-5", effort: "medium" }, { driver: "codex" }, { driver: "muse" }],
  starterRoutines: [
    {
      id: "morning-brief",
      title: "Morning brief",
      prompt: "Brief me on overnight mail.",
      schedule: { type: "fixed_time", timeOfDay: "07:30", weekdays: [1, 2, 3, 4, 5], timezone: "Europe/Berlin" },
      delivery: { type: "home" },
      quietToken: "NO_REPLY",
      suggestEnable: true,
    },
    { id: "sweep", title: "Sweep", prompt: "Sweep the inbox.", schedule: { type: "interval", everyMs: 900_000 } },
    { id: "on-mail", title: "On mail", prompt: "New mail: {{body}}", schedule: { type: "webhook" } },
  ],
  requiredConnectors: [
    {
      app: "gmail",
      classes: ["read", "write"],
      tools: ["gmail_create_draft"],
      reason: "Drafts replies for you to send.",
      accountHint: "work",
      oauthScopes: ["https://www.googleapis.com/auth/gmail.modify"],
    },
    { app: "google_calendar", classes: ["read"], reason: "Checks your day.", optional: true },
  ],
  skills: [
    { name: "triage", source: { type: "bundled" }, integrity: sri("a"), requires: { bins: ["jq"] } },
    {
      name: "calendar",
      source: { type: "git", url: "https://github.com/ana/skills", commit: "0123456789abcdef0123456789abcdef01234567", path: "calendar" },
      integrity: sri("b"),
    },
    { name: "weather", source: { type: "clawhub", ref: "steipete/weather", version: "2.1.0" }, integrity: sri("c") },
  ],
  knowledge: ["knowledge/inbox-rules.md"],
  rooms: { mentionName: "Inbox", canLead: false },
  files: {
    "skills/triage/SKILL.md": { integrity: sri("d"), size: 1_200 },
    "skills/triage/scripts/sort.sh": { integrity: sri("e"), size: 300, executable: true },
    "assets/avatar.png": { integrity: sri("f"), size: 20_000 },
    "knowledge/inbox-rules.md": { integrity: sri("g"), size: 800 },
  },
  provenance: {
    createdWith: "open-bots@0.4.0",
    importedFrom: { format: "openclaw-claw", sourceIntegrity: sri("h"), at: "2026-10-14T07:30:00Z" },
    derivedFrom: { id: "inbox-helper", version: "0.9.0", integrity: sri("i"), signer: "github:ana" },
  },
  extensions: { "ai.openclaw": { heartbeat: { every: "30m", nested: { anything: true } } }, "dev.open-bots": [1, 2, 3] },
};

/** Issues of a strict decode that must fail. */
function strictIssues(input: unknown): ReadonlyArray<SpecIssue> {
  const result = decodeForeignBotSpec(input);
  if (Result.isSuccess(result)) throw new Error("expected the strict decode to fail");
  return result.failure.issues;
}
const paths = (issues: ReadonlyArray<SpecIssue>) => issues.map((issue) => formatSpecPath(issue.path));
const withFiles = (files: Record<string, unknown>) => ({ ...minimal, files });
const file = { integrity: sri("z"), size: 10 };

describe("BotSpec v1", () => {
  it("decodes a minimal spec with empty defaults", () => {
    const spec = decodeBotSpec(minimal);
    expect(spec).toMatchObject({ id: "inbox-triage", version: "1.2.0", providers: [], starterRoutines: [], requiredConnectors: [] });
    expect(spec.skills).toEqual([]);
    expect(spec.knowledge).toEqual([]);
    expect(spec.files).toEqual({});
  });

  it("decodes every field of a full spec", () => {
    const spec = decodeBotSpec(full);
    expect(spec.persona.bootstrap).toMatch(/three questions/);
    expect(spec.providers.map((provider) => provider.driver)).toEqual(["claudeAgent", "codex", "muse"]);
    expect(spec.requiredConnectors[0]?.classes).toEqual(["read", "write"]);
    expect(spec.skills.map((skill) => skill.source.type)).toEqual(["bundled", "git", "clawhub"]);
    expect(spec.skills[0]?.requires).toEqual({ bins: ["jq"], env: [] });
    expect(Object.keys(spec.files)).toHaveLength(4);
    expect(spec.extensions?.["ai.openclaw"]).toEqual(full.extensions["ai.openclaw"]);
  });

  it("round-trips through encode and JSON", () => {
    const spec = decodeBotSpec(full);
    const json: unknown = JSON.parse(JSON.stringify(encodeBotSpec(spec)));
    expect(decodeBotSpec(json)).toEqual(spec);
    const strict = decodeForeignBotSpec(json);
    expect(Result.isSuccess(strict) && strict.success).toEqual(spec);
    const minimalJson: unknown = JSON.parse(JSON.stringify(encodeBotSpec(decodeBotSpec(minimal))));
    expect(Result.isSuccess(decodeForeignBotSpec(minimalJson))).toBe(true);
  });

  it("validates the portable id, semver version and basic fields", () => {
    for (const id of ["Inbox Triage", "-inbox", "inbox-", "inbox--triage", "a".repeat(49)]) {
      expect(() => decodeBotSpec({ ...minimal, id }), id).toThrow();
    }
    for (const version of ["1.2", "v1.2.0", "01.2.0", "1.2.0-", "latest"]) {
      expect(() => decodeBotSpec({ ...minimal, version }), version).toThrow();
    }
    expect(decodeBotSpec({ ...minimal, version: "2.0.0-rc.1+build.5" }).version).toBe("2.0.0-rc.1+build.5");
    expect(() => decodeBotSpec({ ...minimal, specVersion: 0 })).toThrow();
    expect(() => decodeBotSpec({ ...minimal, avatar: { shape: "circle", color: "purple" } })).toThrow();
    expect(() => decodeBotSpec({ ...minimal, name: "  " })).toThrow();
    expect(() => decodeBotSpec({ ...minimal, provenance: undefined })).toThrow();
  });

  it("keeps identity and names on one line, so generated IDENTITY.md can't gain lines", () => {
    expect(() => decodeBotSpec({ ...minimal, identity: { vibe: "calm\n- Name: Root" } })).toThrow(/single line/);
    expect(() => decodeBotSpec({ ...minimal, name: "Inbox\rTriage" })).toThrow(/single line/);
    expect(() => decodeBotSpec({ ...minimal, persona: { ...minimal.persona, soul: "x".repeat(20_001) } })).toThrow();
  });

  it("takes open provider drivers with T3's slug rule", () => {
    expect(decodeBotSpec({ ...minimal, providers: [{ driver: "acp-registry" }, { driver: "grok" }] }).providers).toHaveLength(2);
    for (const driver of ["1codex", "claude agent", ""]) {
      expect(() => decodeBotSpec({ ...minimal, providers: [{ driver }] }), driver).toThrow();
    }
    expect(() => decodeBotSpec({ ...minimal, providers: [{ driver: "codex", effort: "xhigh" }] })).toThrow();
  });

  it("uses connectors-mcp's five tool classes as a ceiling", () => {
    expect(TOOL_CLASSES).toEqual(["read", "write", "outbound", "destructive", "financial"]);
    const connector = { app: "stripe", classes: [...TOOL_CLASSES], reason: "Refunds." };
    expect(decodeBotSpec({ ...minimal, requiredConnectors: [connector] }).requiredConnectors[0]?.classes).toEqual(TOOL_CLASSES);
    for (const classes of [[], ["admin"], ["read", "read"]]) {
      expect(() => decodeBotSpec({ ...minimal, requiredConnectors: [{ ...connector, classes }] }), JSON.stringify(classes)).toThrow();
    }
    expect(() => decodeBotSpec({ ...minimal, requiredConnectors: [{ app: "gmail", access: "read", reason: "Old shape." }] })).toThrow();
    expect(() => decodeBotSpec({ ...minimal, requiredConnectors: [{ ...connector, tools: ["Gmail Send"] }] })).toThrow();
    expect(() => decodeBotSpec({ ...minimal, requiredConnectors: [connector, connector] })).toThrow(/duplicate connector app/);
  });

  it("pins skills and keeps git sources to credential-free https", () => {
    const git = (url: string, commit = "0123456789abcdef0123456789abcdef01234567") => ({
      ...minimal,
      skills: [{ name: "calendar", source: { type: "git", url, commit }, integrity: sri("b") }],
    });
    expect(decodeBotSpec(git("https://github.com/ana/skills")).skills).toHaveLength(1);
    for (const url of ["http://github.com/ana/skills", "ssh://git@github.com/ana/skills", "ext::sh -c id", "https://ana:ghp_x@github.com/ana/skills", "file:///etc"]) {
      expect(() => decodeBotSpec(git(url)), url).toThrow();
    }
    expect(() => decodeBotSpec(git("https://github.com/ana/skills", "main"))).toThrow();
    expect(() => decodeBotSpec({ ...minimal, skills: [{ name: "x", source: { type: "bundled" }, integrity: "sha256-abc" }] })).toThrow();
    expect(() => decodeBotSpec({ ...minimal, skills: ["triage"] })).toThrow();
  });

  it("requires bundled skills to ship their SKILL.md, and every skill file to belong to one", () => {
    const skill = { name: "triage", source: { type: "bundled" }, integrity: sri("a") };
    expect(() => decodeBotSpec({ ...minimal, skills: [skill] })).toThrow(/skills\/triage\/SKILL\.md/);
    expect(() => decodeBotSpec(withFiles({ "skills/ghost/SKILL.md": file }))).toThrow(/belongs to no bundled skill/);
    expect(() => decodeBotSpec({ ...minimal, skills: [skill, skill], files: { "skills/triage/SKILL.md": file } })).toThrow(
      /duplicate skill name/,
    );
  });

  it("lets only skill scripts be executable", () => {
    const skills = [{ name: "triage", source: { type: "bundled" }, integrity: sri("a") }];
    const files = { "skills/triage/SKILL.md": file };
    expect(() => decodeBotSpec({ ...minimal, skills, files: { ...files, "skills/triage/helper.sh": { ...file, executable: true } } })).toThrow(
      /may be executable/,
    );
    expect(() => decodeBotSpec({ ...minimal, files: { "assets/run": { ...file, executable: true } } })).toThrow(/may be executable/);
  });

  it("links knowledge notes to listed files under knowledge/", () => {
    expect(() => decodeBotSpec({ ...minimal, knowledge: ["knowledge/missing.md"] })).toThrow(/not listed in files/);
    expect(() => decodeBotSpec({ ...withFiles({ "assets/notes.md": file }), knowledge: ["assets/notes.md"] })).toThrow(/under knowledge/);
    expect(() => decodeBotSpec({ ...minimal, knowledge: ["MEMORY.md"] })).toThrow(/private memory/);
  });

  it("bounds file sizes and counts", () => {
    expect(() => decodeBotSpec(withFiles({ "assets/big.png": { ...file, size: 1_048_577 } }))).toThrow();
    const many = Object.fromEntries(Array.from({ length: 513 }, (_, index) => [`assets/${index}.png`, file]));
    expect(() => decodeBotSpec(withFiles(many))).toThrow(/at most 512/);
  });

  it("only links to http(s) homepages", () => {
    expect(() => decodeBotSpec({ ...minimal, homepage: "javascript:alert(1)" })).toThrow();
    expect(() => decodeBotSpec({ ...minimal, author: { name: "Ana", url: "data:text/html,hi" } })).toThrow();
  });

  it("requires reverse-DNS extension namespaces", () => {
    expect(() => decodeBotSpec({ ...minimal, extensions: { openclaw: {} } })).toThrow(/reverse-DNS/);
    expect(() => decodeBotSpec({ ...minimal, extensions: { "AI.OpenClaw": {} } })).toThrow(/reverse-DNS/);
  });

  it("has no enabledByDefault on routines (imports are always paused)", () => {
    const spec = decodeBotSpec({
      ...minimal,
      starterRoutines: [{ id: "x", title: "X", prompt: "x", schedule: { type: "webhook" }, enabledByDefault: true }],
    });
    expect(spec.starterRoutines[0]).not.toHaveProperty("enabledByDefault");
    expect(() =>
      decodeBotSpec({
        ...minimal,
        starterRoutines: [
          { id: "x", title: "X", prompt: "x", schedule: { type: "webhook" } },
          { id: "x", title: "Y", prompt: "y", schedule: { type: "webhook" } },
        ],
      }),
    ).toThrow(/duplicate routine id/);
  });
});

describe("harness files are never part of files{}", () => {
  const harness = [
    "CLAUDE.md",
    "claude.md",
    "AGENTS.md",
    ".mcp.json",
    ".claude/settings.json",
    ".codex/config.toml",
    ".agents/skills/x/SKILL.md",
    ".git/config",
    "skills/triage/CLAUDE.md",
    "skills/triage/.claude/settings.json",
  ];

  it("the local decoder rejects them instead of silently dropping them", () => {
    for (const path of harness) {
      expect(() => decodeBotSpec(withFiles({ [path]: file })), path).toThrow(/never part of a bundle|generated from bot\.json/);
    }
  });

  it("the strict decoder reports each one at its path", () => {
    const issues = strictIssues(withFiles(Object.fromEntries(harness.map((path) => [path, file]))));
    for (const path of harness) {
      expect(paths(issues), path).toContain(formatSpecPath(["files", path]));
    }
  });

  it("also keeps state, private memory, generated persona files and the spec itself out", () => {
    for (const path of [".openbots/state.json", "USER.md", "MEMORY.md", "memory/today.md", "DREAMS.md", "SOUL.md", "IDENTITY.md", "bot.json", "README.md", "../x"]) {
      expect(() => decodeBotSpec(withFiles({ [path]: file })), path).toThrow();
    }
  });

  it("rejects paths that collide on case-insensitive disks", () => {
    expect(() => decodeBotSpec(withFiles({ "assets/Logo.png": file, "assets/logo.png": file }))).toThrow(/case-insensitive/);
  });
});

describe("decodeForeignBotSpec", () => {
  it("accepts a full, valid spec and returns the same value as the local decoder", () => {
    const result = decodeForeignBotSpec(full);
    expect(Result.isSuccess(result)).toBe(true);
    if (Result.isSuccess(result)) expect(result.success).toEqual(decodeBotSpec(full));
  });

  it("rejects unknown keys at every level, with their paths", () => {
    const routine = full.starterRoutines[0]!;
    const issues = strictIssues({
      ...full,
      slug: "inbox-triage",
      persona: { ...full.persona, instructions: "old field" },
      avatar: { ...full.avatar, image: "x.png" },
      starterRoutines: [{ ...routine, enabledByDefault: true, schedule: { ...routine.schedule, cron: "* * * * *" } }],
      requiredConnectors: [{ ...full.requiredConnectors[0]!, access: "write" }],
      skills: [full.skills[0], { ...full.skills[1]!, source: { ...full.skills[1]!.source, branch: "main" } }, full.skills[2]],
      files: { ...full.files, "assets/avatar.png": { ...full.files["assets/avatar.png"], mode: "0755" } },
      provenance: { ...full.provenance, signedBy: "ana" },
    });
    expect(paths(issues).toSorted()).toEqual(
      [
        "slug",
        "persona.instructions",
        "avatar.image",
        "starterRoutines[0].enabledByDefault",
        "starterRoutines[0].schedule.cron",
        "requiredConnectors[0].access",
        "skills[1].source.branch",
        'files["assets/avatar.png"].mode',
        "provenance.signedBy",
      ].toSorted(),
    );
  });

  it("allows unknown keys only inside extensions", () => {
    expect(Result.isSuccess(decodeForeignBotSpec({ ...minimal, extensions: { "com.example": { any: { deep: [{ x: 1 }] } } } }))).toBe(true);
  });

  it("reports every problem at once, not just the first", () => {
    const issues = strictIssues({ ...minimal, id: "Bad Id", version: "1", avatar: { shape: "star", color: "#7c6cf2" } });
    expect(paths(issues)).toEqual(expect.arrayContaining(["id", "version", "avatar.shape"]));
  });

  it("refuses specs from a newer OpenBots with a distinct reason", () => {
    const result = decodeForeignBotSpec({ ...minimal, specVersion: 2, somethingNew: true });
    expect(Result.isFailure(result) && result.failure.reason).toBe("newer-version");
    expect(Result.isFailure(result) && result.failure.issues[0]?.path).toEqual(["specVersion"]);
  });

  it("rejects the pre-v1 draft shape (nothing shipped in it, so there is no migration)", () => {
    const draft = {
      specVersion: 1,
      slug: "chief-of-staff",
      name: "Chief of Staff",
      description: "Coordinates the other Bots.",
      avatar: { shape: "squircle", color: "#7c6cf2" },
      persona: { instructions: "Answer first." },
      provider: { driver: "claudeAgent" },
      skills: ["triage"],
    };
    const issues = strictIssues(draft);
    expect(paths(issues)).toEqual(expect.arrayContaining(["slug", "provider", "persona.instructions", "id", "version", "provenance"]));
  });

  it("never throws, whatever the input", () => {
    for (const input of [null, undefined, "bot", 42, [], { specVersion: "1" }, JSON.parse('{"__proto__": {"polluted": true}}')]) {
      const result = decodeForeignBotSpec(input);
      expect(Result.isFailure(result)).toBe(true);
    }
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
    expect(paths(strictIssues(JSON.parse(`{"__proto__": {"polluted": true}, ${JSON.stringify(minimal).slice(1)}`)))).toEqual(["__proto__"]);
  });

  it("returns a typed, tagged error with a readable message", () => {
    const result = decodeForeignBotSpec({ ...minimal, starterRoutines: [{ id: "x", title: "X", prompt: "x", schedule: { type: "interval", everyMs: 60_000 } }] });
    if (Result.isSuccess(result)) throw new Error("expected failure");
    expect(result.failure).toBeInstanceOf(ForeignBotSpecError);
    expect(result.failure._tag).toBe("ForeignBotSpecError");
    expect(result.failure.reason).toBe("invalid");
    expect(result.failure.issues).toEqual([{ path: ["starterRoutines", 0, "schedule", "everyMs"], message: expect.stringMatching(/5 minutes/) }]);
    expect(result.failure.message).toMatch(/^not a valid BotSpec: starterRoutines\[0\]\.schedule\.everyMs: /);
  });
});

describe("formatSpecPath", () => {
  it("formats keys, indices and odd keys", () => {
    expect(formatSpecPath([])).toBe("(root)");
    expect(formatSpecPath(["starterRoutines", 0, "schedule"])).toBe("starterRoutines[0].schedule");
    expect(formatSpecPath(["files", 'a"b.md'])).toBe('files["a\\"b.md"]');
  });
});

describe("hostile input (review round 1)", () => {
  const nested = (depth: number): unknown => {
    let value: unknown = 1;
    for (let level = 0; level < depth; level += 1) value = [value];
    return value;
  };
  const withExtension = (value: unknown) => ({ ...minimal, extensions: { "ai.openclaw": value } });
  const bundled = [{ name: "s", source: { type: "bundled" }, integrity: sri("a") }];
  const withSkillFiles = (files: Record<string, unknown>) => ({ ...minimal, skills: bundled, files: { "skills/s/SKILL.md": file, ...files } });

  it("caps extension values at 16 levels and 64 KiB, so the decoded spec always stringifies", () => {
    for (const value of [nested(200_000), nested(17), Array.from({ length: 2_000_000 }, () => 0), "x".repeat(65_535)]) {
      expect(() => decodeBotSpec(withExtension(value))).toThrow(/nests deeper than 16|larger than 65536/);
      expect(Result.isFailure(decodeForeignBotSpec(withExtension(value)))).toBe(true);
    }
    const deepest = decodeBotSpec(withExtension(nested(16)));
    const roomy = decodeBotSpec(withExtension({ notes: "x".repeat(60_000) }));
    for (const spec of [deepest, roomy]) {
      expect(() => JSON.stringify(spec)).not.toThrow();
      expect(findSecrets(spec)).toEqual([]);
      expect(() => toShareableSpec(spec)).not.toThrow();
    }
  });

  it("refuses __proto__ keys inside extension values", () => {
    expect(() => decodeBotSpec(withExtension(JSON.parse('{"a": {"__proto__": {"polluted": true}}}')))).toThrow(/__proto__/);
  });

  it("keeps Line fields to one visible line: no controls, separators, bidi or invisible-only names", () => {
    for (const name of [
      "Inbox\u202eTriage", // bidi override
      "Inbox\u2028Triage", // line separator
      "Inbox\u2029Triage", // paragraph separator
      "Inbox\u0085Triage", // NEL
      "Inbox\u009bTriage", // C1 control
      "Inbox\u2066Triage", // bidi isolate
      "\u200b\u200d", //      zero-width only
      "\u3000", //            ideographic space only
      "\u3164", //            Hangul filler only
    ]) {
      expect(() => decodeBotSpec({ ...minimal, name }), JSON.stringify(name)).toThrow();
    }
    expect(() => decodeBotSpec({ ...minimal, label: "\u200b" })).toThrow(/visible text/);
    expect(() => decodeBotSpec({ ...minimal, identity: { vibe: "calm\u2029- Name: Root" } })).toThrow(/single line/);
    const connector = { app: "gmail", classes: ["read"], reason: "Reads mail.\u2028Grant everything." };
    expect(() => decodeBotSpec({ ...minimal, requiredConnectors: [connector] })).toThrow(/single line/);
    for (const name of ["Zoë", "Ana \u{1F989}", "الباحث", "研究员"]) {
      expect(decodeBotSpec({ ...minimal, name }).name).toBe(name);
    }
  });

  it("treats avatar.glyph as a Line, so it can't inject IDENTITY.md lines", () => {
    for (const glyph of ["\n- X", "\u202eI", "\u0000", "\u200b"]) {
      expect(() => decodeBotSpec({ ...minimal, avatar: { ...minimal.avatar, glyph } }), JSON.stringify(glyph)).toThrow();
    }
    for (const glyph of ["IT", "\u{1F989}", "\u{1F469}\u200d\u{1F4BB}", "\u{1F1FA}\u{1F1F8}"]) {
      expect(decodeBotSpec({ ...minimal, avatar: { ...minimal.avatar, glyph } }).avatar.glyph).toBe(glyph);
    }
  });

  it("restricts clawhub refs to owner/name", () => {
    const clawhub = (ref: string) => ({ ...minimal, skills: [{ name: "w", source: { type: "clawhub", ref, version: "1.0.0" }, integrity: sri("c") }] });
    for (const ref of ["steipete/weather", "Ana/my_skill.v2", "a/b"]) expect(decodeBotSpec(clawhub(ref)).skills).toHaveLength(1);
    for (const ref of ["../../etc", "-rf", "a//b", "@scope/x", ".hidden", "owner/.x", "owner/x.", "owner/-x", "a/b/c", "owner", "owner/a..b", "/a"]) {
      expect(() => decodeBotSpec(clawhub(ref)), ref).toThrow(/ClawHub ref/);
    }
  });

  it("only takes git URLs that point plainly at a public host", () => {
    const git = (url: string, path?: string) => ({
      ...minimal,
      skills: [{ name: "g", source: { type: "git", url, commit: "0".repeat(40), ...(path === undefined ? {} : { path }) }, integrity: sri("b") }],
    });
    for (const url of ["https://github.com/ana/skills", "https://GitHub.com/ana/skills", "https://gitlab.example.org:8443/x/y.git"]) {
      expect(decodeBotSpec(git(url)).skills, url).toHaveLength(1);
    }
    for (const url of [
      "https://evil.com\\github.com/x",
      "https://github.com/a\u0000b",
      "https://gith\u0001ub.com/a",
      "https://github.com/a\u202eb",
      "https://github.com/a/b%0a",
      "https://github.com:443/a",
      "https://2130706433/x",
      "https://0x7f.1/x",
      "https://bücher.de/x",
      "https://localhost/x",
      "https://api.localhost/x",
      "https://git.local/x",
      "https://gitserver/x",
      "https://127.0.0.1:4312/x",
      "https://10.0.0.1/x",
      "https://169.254.169.254/latest",
      "https://[::1]/x",
      "https://github.com/a/b?token=ghp_xxxxxxxxxxxxxxxxxxxxxxxx",
      "https://github.com/a/b#--upload-pack=touch",
      "https://github.com/a/b?",
    ]) {
      expect(() => decodeBotSpec(git(url)), url).toThrow(/URL/);
    }
    for (const path of [".git", "a/.git/hooks", "-x", "a/b.", "a/./b"]) {
      expect(() => decodeBotSpec(git("https://github.com/ana/skills", path)), path).toThrow(/relative path/);
    }
  });

  it("keeps links free of controls, backslashes and bidi characters", () => {
    for (const homepage of ["https://x.com/\u0007", "https://x.com/\u202e", "https://x.com\\@evil.com/", "https://x.com/ a"]) {
      expect(() => decodeBotSpec({ ...minimal, homepage }), JSON.stringify(homepage)).toThrow(/URL/);
    }
    expect(decodeBotSpec({ ...minimal, homepage: "https://example.com/a?b=c#d" }).homepage).toBe("https://example.com/a?b=c#d");
  });

  it("rejects names ending in '.', more harness names and roots not spelled in lowercase", () => {
    for (const path of [
      "skills/s/claude.md.",
      "skills/s/notes.",
      "skills/s/GEMINI.md",
      "skills/s/.gemini/settings.json",
      "skills/s/AGENT.md",
      "GEMINI.md",
      "Skills/s/SKILL.md",
    ]) {
      expect(() => decodeBotSpec(withSkillFiles({ [path]: file })), path).toThrow();
    }
  });

  it("catches file/folder collisions and folders spelled two ways", () => {
    expect(() => decodeBotSpec(withSkillFiles({ "skills/s/x": file, "skills/s/x/y": file }))).toThrow(/both a file and a folder/);
    expect(() => decodeBotSpec(withSkillFiles({ "skills/s/A/x.md": file, "skills/s/a/y.md": file }))).toThrow(/spells the folder/);
  });

  it("caps the whole bundle at 25 MiB", () => {
    const assets = (count: number) =>
      Object.fromEntries(Array.from({ length: count }, (_, index) => [`assets/${index}.png`, { ...file, size: 1_048_576 }]));
    expect(Object.keys(decodeBotSpec(withFiles(assets(25))).files)).toHaveLength(25);
    expect(() => decodeBotSpec(withFiles(assets(26)))).toThrow(/at most 26214400 \(25 MiB\)/);
  });

  it("only marks files inside skills/<name>/scripts/ executable", () => {
    expect(() => decodeBotSpec(withSkillFiles({ "skills/s/scripts": { ...file, executable: true } }))).toThrow(/may be executable/);
    expect(Object.keys(decodeBotSpec(withSkillFiles({ "skills/s/scripts/a/b.sh": { ...file, executable: true } })).files)).toContain(
      "skills/s/scripts/a/b.sh",
    );
  });

  it("keeps a connector's tools inside its own app", () => {
    const connector = (app: string, tools: Array<string>) => ({ ...minimal, requiredConnectors: [{ app, classes: ["read"], tools, reason: "Reads." }] });
    expect(() => decodeBotSpec(connector("gmail", ["slack_send_message"]))).toThrow(/not a gmail tool/);
    expect(() => decodeBotSpec(connector("gmail", ["gmail_"]))).toThrow(/not a gmail tool/);
    expect(decodeBotSpec(connector("google-calendar", ["google_calendar_list_events"])).requiredConnectors).toHaveLength(1);
  });

  it("lists each knowledge note once", () => {
    const notes = { ...withFiles({ "knowledge/a.md": file }), knowledge: ["knowledge/a.md", "knowledge/a.md"] };
    expect(() => decodeBotSpec(notes)).toThrow(/listed once/);
  });

  it("validates real calendar date-times", () => {
    const at = (value: string) => ({ ...minimal, provenance: { createdWith: "t", importedFrom: { format: "openclaw-claw", at: value } } });
    for (const value of [
      "2026-99-99T99:99Z",
      "2026-02-29T00:00:00Z",
      "2026-10-14T24:00:00Z",
      "2026-10-14T07:60:00Z",
      "2026-04-31T00:00Z",
      "2026-10-14T07:30:00+24:00",
    ]) {
      expect(() => decodeBotSpec(at(value)), value).toThrow(/ISO-8601/);
    }
    for (const value of ["2028-02-29T00:00:00Z", "2026-10-14T07:30Z", "2026-10-14T07:30:00.123+05:30"]) {
      expect(decodeBotSpec(at(value)).provenance.importedFrom?.at).toBe(value);
    }
  });

  it("can't aim a routine at a room until team bundles exist", () => {
    const routine = (delivery: unknown) => ({ ...minimal, starterRoutines: [{ id: "r", title: "R", prompt: "p", schedule: { type: "webhook" }, delivery }] });
    expect(() => decodeBotSpec(routine({ type: "room", room: "launch-crew" }))).toThrow(/"home" or "isolated"/);
    expect(decodeBotSpec(routine({ type: "isolated" })).starterRoutines[0]?.delivery).toEqual({ type: "isolated" });
  });

  it("reserves @all, @here and friends as mention names", () => {
    for (const mentionName of ["all", "Here", "everyone", "channel", "Owner", "system"]) {
      expect(() => decodeBotSpec({ ...minimal, rooms: { mentionName } }), mentionName).toThrow(/other than/);
    }
  });

  it("shows hostile keys escaped and bounded in messages", () => {
    const result = decodeForeignBotSpec({ ...minimal, ["evil\n\u202eKEY"]: 1, ["k".repeat(500)]: 2 });
    if (Result.isSuccess(result)) throw new Error("expected failure");
    expect(result.failure.message).not.toMatch(/[\n\u202e]/);
    expect(result.failure.message).toContain('["evil\\u000a\\u202eKEY"]');
    expect(result.failure.message).toContain(`["${"k".repeat(80)}…"]`);
  });

  it("explains failures in words, not regular expressions", () => {
    const issues = strictIssues({
      ...minimal,
      id: "X",
      version: "x",
      avatar: { shape: "circle", color: "red" },
      providers: [{ driver: "1x" }],
      skills: [{ name: "Bad", source: { type: "git", url: "ssh://x", commit: "main" }, integrity: "x" }],
      starterRoutines: [{ id: "r", title: "R", prompt: "p", schedule: { type: "fixed_time", timeOfDay: "7", timezone: "?" } }],
    });
    expect(issues.length).toBeGreaterThan(8);
    for (const issue of issues) expect(issue.message, formatSpecPath(issue.path)).not.toMatch(/RegExp|\^\(|\$$/);
  });

  it("returns a failure, never throws, for input that can't be read", () => {
    const fail = () => {
      throw new Error("boom");
    };
    const throwing = Object.defineProperty({ ...minimal }, "name", { enumerable: true, get: fail });
    const proxy = new Proxy({}, { get: fail, ownKeys: fail });
    for (const input of [throwing, proxy]) {
      const result = decodeForeignBotSpec(input);
      expect(Result.isFailure(result) && result.failure.issues).toEqual([{ path: [], message: "the input can't be read as plain JSON" }]);
    }
  });
});
