import { describe, expect, it } from "vite-plus/test";

import { decodeBotState } from "../domain/index.ts";
import { newBotState } from "../bots/plan.ts";
import {
  bringInSummary,
  codexRoleFiles,
  displayName,
  madeEntry,
  planBringIn,
  plannedOutcome,
  planSecretKinds,
  readSources,
  readTomlTables,
  childTables,
  tableAt,
  withMemoryLines,
  withoutMemoryLines,
  UNREAD_WORDS,
  type BringInInput,
  type ImportLedger,
  type ImportScan,
  type PlanRow,
  type RawImportFile,
} from "./index.ts";

// Credential-shaped strings are built at runtime so the repo's secret scan never sees one.
const FAKE_GITHUB = ["ghp", "_", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("");
const FAKE_ANTHROPIC = ["sk-ant-", "api03-", "abcdefghijklmnopqrstuvwxyz012345"].join("");

const agent = (name: string, extra = "", body = `You review ${name} work carefully.`) => `---\nname: ${name}\ndescription: Use for ${name} tasks.\n${extra}---\n\n${body}\n`;
const memory = (type: string, body: string, name = `${type} note`) => `---\nname: ${name}\ndescription: one line about ${type}\ntype: ${type}\n---\n\n${body}\n`;

const claude: ReadonlyArray<RawImportFile> = [
  { tool: "claude-code", place: "claude-agent", path: ".claude/agents/code-reviewer.md", text: agent("code-reviewer", "tools: Read, Grep\nmodel: opus\ncolor: purple\n") },
  { tool: "claude-code", place: "claude-agent", path: ".claude/agents/team/doc-writer.md", text: agent("doc-writer", "color: green\nhooks:\n  PostToolUse: []\n") },
  { tool: "claude-code", place: "claude-agent", path: ".claude/agents/notes.md", text: "# Just notes\n\nNo frontmatter here." },
  { tool: "claude-code", place: "claude-agent", path: ".claude/agents/leaky.md", text: agent("leaky", "", `Use the token ${FAKE_GITHUB} to push.`) },
  { tool: "claude-code", place: "claude-instructions", path: ".claude/CLAUDE.md", text: "# Me\n\n- Be concise.\n- See @~/notes.md for more.\n" },
  { tool: "claude-code", place: "claude-rule", path: ".claude/rules/style.md", text: "- Prefer plain words.\n" },
  { tool: "claude-code", place: "claude-rule", path: ".claude/rules/ts.md", text: "---\npaths: ['**/*.ts']\n---\n- Strict types.\n" },
  { tool: "claude-code", place: "claude-memory", path: ".claude/projects/-a/memory/MEMORY.md", text: "- [Role](user_role.md)\n" },
  { tool: "claude-code", place: "claude-memory", path: ".claude/projects/-a/memory/user_role.md", text: memory("user", "They are a data scientist.") },
  { tool: "claude-code", place: "claude-memory", path: ".claude/projects/-a/memory/feedback_tests.md", text: memory("feedback", "Run the tests before saying done.") },
  { tool: "claude-code", place: "claude-memory", path: ".claude/projects/-a/memory/project_deadline.md", text: memory("project", "Launch on Friday.") },
  { tool: "claude-code", place: "claude-memory", path: ".claude/projects/-b/memory/user_role.md", text: memory("user", "They are a data scientist.") },
  { tool: "claude-code", place: "claude-skill", path: ".claude/skills/summarize/SKILL.md", text: "---\nname: summarize\ndescription: Summarize changes\nallowed-tools: Bash\n---\nDo it.\n" },
  { tool: "claude-code", place: "claude-skill", path: ".claude/skills/plain/SKILL.md", text: "No frontmatter.\n" },
  {
    tool: "claude-code",
    place: "claude-json",
    path: ".claude.json",
    text: JSON.stringify({
      oauthAccount: { emailAddress: "someone@example.com", accessToken: FAKE_ANTHROPIC },
      mcpServers: { github: { command: "/usr/local/bin/github-mcp --stdio", env: { GITHUB_TOKEN: FAKE_GITHUB } }, docs: { type: "http", url: "https://docs.example.com/mcp", headers: { Authorization: `Bearer ${FAKE_ANTHROPIC}` } } },
      projects: { "/home/someone/work": { mcpServers: { local: { command: "npx", args: ["-y", "x"] } } } },
    }),
  },
  { tool: "claude-code", place: "claude-mcp-json", path: ".mcp.json", text: JSON.stringify({ mcpServers: { shared: { type: "sse", url: "https://sse.example.org/sse" } } }) },
];

const CODEX_CONFIG = [
  'model = "gpt-5"',
  "",
  "[mcp_servers.docs]",
  'command = "npx"',
  'args = ["-y", "example-docs-mcp"]',
  `env = { DOCS_KEY = "${FAKE_ANTHROPIC}" }`,
  "",
  "[mcp_servers.remote]",
  'url = "https://mcp.example.com/mcp"',
  'bearer_token_env_var = "REMOTE_MCP_TOKEN"',
  "enabled = false",
  "",
  "[agents]",
  "enabled = true",
  "max_concurrent_threads_per_session = 4",
  "",
  "[agents.reviewer]",
  'description = "Reviews changes for bugs"',
  'config_file = "agents/reviewer.toml"',
  "",
  "[agents.escape]",
  'description = "Tries to leave"',
  'config_file = "../outside.toml"',
].join("\n");

const codex: ReadonlyArray<RawImportFile> = [
  { tool: "codex", place: "codex-instructions", path: ".codex/AGENTS.md", text: "Always write tests first.\n" },
  { tool: "codex", place: "codex-config", path: ".codex/config.toml", text: CODEX_CONFIG },
  { tool: "codex", place: "codex-role", path: ".codex/agents/reviewer.toml", text: 'model = "gpt-5-codex"\ndeveloper_instructions = """\nYou review diffs.\nPoint at the line.\n"""\n' },
  { tool: "codex", place: "codex-prompt", path: ".codex/prompts/standup.md", text: "---\ndescription: Write my standup\n---\nSummarize yesterday.\n" },
  { tool: "codex", place: "codex-skill", path: ".agents/skills/b/SKILL.md", text: "---\nname: b\ndescription: Skill B\n---\nBody\n" },
];

const scan = (files: ReadonlyArray<RawImportFile>): ImportScan => readSources(files, [{ tool: "claude-code", path: ".claude/agents/out.md", reason: "symlink-out" }], [{ tool: "claude-code", found: true }, { tool: "codex", found: true }]);
const EMPTY: ImportLedger = { version: 1, runs: [] };
const model = { instanceId: "claude-bots", model: "claude-haiku-4-5" };
const input = (over: Partial<BringInInput> = {}): BringInInput => ({
  scan: scan([...claude, ...codex]),
  ledger: EMPTY,
  keeper: { slug: "openbot", name: "OpenBot", files: ["MEMORY.md", "USER.md"] },
  bots: ["openbot"],
  model,
  context: { root: "/state/projects", taken: ["openbot"], now: "2026-12-11T10:00:00.000Z", createdWith: "OpenBots@0.7.0", driver: "claudeAgent" },
  ...over,
});
const rowsOf = <K extends PlanRow["kind"]>(rows: ReadonlyArray<PlanRow>, kind: K) => rows.filter((row): row is Extract<PlanRow, { kind: K }> => row.kind === kind);

describe("readSources", () => {
  const found = scan([...claude, ...codex]);
  const byKey = (fragment: string) => found.items.filter((item) => item.key.includes(fragment));

  it("reads Claude agents as their app does: name and description required, body is the prompt", () => {
    const reviewer = byKey(".claude/agents/code-reviewer.md")[0]!;
    expect(reviewer).toMatchObject({ kind: "agent", name: "Code Reviewer", description: "Use for code-reviewer tasks.", text: "You review code-reviewer work carefully.", meta: { color: "purple", model: "opus", dropped: ["tools"] } });
    expect(byKey("doc-writer")[0]!.meta.dropped).toEqual(["hooks"]);
    expect(byKey("notes.md")[0]!.skip).toBe("no-name");
  });

  it("removes credentials from every text and says which kinds", () => {
    const leaky = byKey("leaky")[0]!;
    expect(leaky.text).not.toContain(FAKE_GITHUB);
    expect(leaky.secretKinds).toContain("GitHub token");
    expect(JSON.stringify(found)).not.toContain(FAKE_GITHUB);
    expect(JSON.stringify(found)).not.toContain(FAKE_ANTHROPIC);
    expect(JSON.stringify(found)).not.toContain("someone@example.com");
    expect(JSON.stringify(found)).not.toContain("/home/someone/work");
  });

  it("keeps instructions, counts @ imports, and skips path-scoped rules", () => {
    expect(byKey(".claude/CLAUDE.md")[0]).toMatchObject({ kind: "instructions", name: "CLAUDE.md", meta: { imports: 1 } });
    expect(byKey("rules/style.md")[0]!.skip).toBeUndefined();
    expect(byKey("rules/ts.md")[0]!.skip).toBe("path-rule");
    expect(byKey(".codex/AGENTS.md")[0]).toMatchObject({ tool: "codex", kind: "instructions" });
  });

  it("brings personal memories once, skips project ones and the index", () => {
    const memories = found.items.filter((item) => item.kind === "memory");
    expect(memories.map((item) => [item.path.split("/").slice(-3).join("/"), item.skip ?? "ok"])).toEqual([
      ["-a/memory/feedback_tests.md", "ok"],
      ["-a/memory/project_deadline.md", "project-memory"],
      ["-a/memory/user_role.md", "ok"],
      ["-b/memory/user_role.md", "duplicate"],
    ]);
  });

  it("lists skills, prompts and MCP servers by name and kind only", () => {
    expect(found.items.filter((item) => item.kind === "skill").map((item) => item.name).sort()).toEqual(["b", "plain", "summarize"]);
    expect(found.items.find((item) => item.kind === "prompt")).toMatchObject({ name: "standup", description: "Write my standup" });
    const servers = found.items.filter((item) => item.kind === "mcp").map((item) => [item.tool, item.name, item.meta.transport, item.meta.target, item.meta.scope, item.meta.secrets ?? 0, item.meta.disabled ?? false]);
    expect(servers).toEqual([
      ["codex", "docs", "stdio", "npx", "user", 1, false],
      ["codex", "remote", "http", "mcp.example.com", "user", 0, true],
      ["claude-code", "github", "stdio", "github-mcp", "user", 1, false],
      ["claude-code", "docs", "http", "docs.example.com", "user", 1, false],
      ["claude-code", "local", "stdio", "npx", "local", 0, false],
      ["claude-code", "shared", "sse", "sse.example.org", "project", 0, false],
    ]);
  });

  it("reads a Codex agent from its role layer; a role outside the home is never named", () => {
    expect(codexRoleFiles(CODEX_CONFIG)).toEqual(["agents/reviewer.toml"]);
    const reviewer = found.items.find((item) => item.key === "codex:agent:.codex/config.toml#reviewer")!;
    expect(reviewer).toMatchObject({ name: "Reviewer", description: "Reviews changes for bugs", text: "You review diffs.\nPoint at the line.", meta: { model: "gpt-5-codex" } });
    expect(found.items.find((item) => item.key.endsWith("#escape"))!.skip).toBe("no-text");
  });

  it("keeps the reader's unread files and cuts long text", () => {
    expect(found.unread).toEqual([{ tool: "claude-code", path: ".claude/agents/out.md", reason: "symlink-out" }]);
    const long = readSources([{ tool: "claude-code", place: "claude-agent", path: ".claude/agents/long.md", text: agent("long", "", "x".repeat(30_000)) }]);
    expect(long.items[0]).toMatchObject({ cut: true });
    expect(long.items[0]!.text!.length).toBe(19_000);
  });

  it("never throws on garbage", () => {
    const junk = readSources([
      { tool: "claude-code", place: "claude-json", path: ".claude.json", text: "{not json" },
      { tool: "claude-code", place: "claude-agent", path: ".claude/agents/x.md", text: "---\nname: [unclosed\n---\nbody" },
      { tool: "codex", place: "codex-config", path: ".codex/config.toml", text: "[[[\n= = =\n'''" },
    ]);
    expect(junk.items.map((item) => item.skip)).toEqual(["unparsed", "unparsed"]);
  });
});

describe("the TOML subset", () => {
  it("reads tables, dotted keys, inline tables and multi-line strings", () => {
    const tables = readTomlTables('a = 1\n[x.y]\nname = "n" # c\nlit = \'raw\\n\'\nflag = true\n[x.z]\nbody = """\nline1\nline2"""\n[x]\nw = { k = "v", n = 2 }\n');
    expect([...childTables(tables, ["x"])].sort()).toEqual(["w", "y", "z"]);
    expect(tableAt(tables, ["x", "y"])).toEqual({ name: "n", lit: "raw\\n", flag: true });
    expect(tableAt(tables, ["x", "z"])["body"]).toBe("line1\nline2");
    expect(tableAt(tables, ["x", "w"])).toEqual({ k: "v", n: 2 });
  });
});

describe("planBringIn", () => {
  const plan = planBringIn(input());

  it("makes a Bot per agent through the create path, imported, in a section named for its app", () => {
    const bots = rowsOf(plan.rows, "bot");
    expect(bots.map((row) => row.plan.spec.name)).toEqual(["Code Reviewer", "Leaky", "Doc Writer", "Reviewer"]);
    const reviewer = bots[0]!.plan;
    expect(reviewer.slug).toBe("code-reviewer");
    expect(reviewer.trust).toEqual({ origin: "imported" });
    expect(reviewer.installSource).toEqual({ kind: "import", uri: "claude-code:agent:.claude/agents/code-reviewer.md" });
    expect(reviewer.placement.section).toBe("Claude Code");
    expect(bots[3]!.plan.placement.section).toBe("Codex");
    expect(reviewer.spec.avatar.color).toBe("#8a6cf0");
    expect(reviewer.spec.provenance.importedFrom).toMatchObject({ format: "claude-subagent", sourceIntegrity: bots[0]!.item.hash });
    expect(reviewer.files["AGENTS.md"]).toContain("You review code-reviewer work carefully.");
    expect(reviewer.spec.requiredConnectors).toEqual([]);
    // A valid receipt: an imported Bot's state needs its consent.
    const state = newBotState({ plan: reviewer, environmentId: "env", projectId: "p", homeThreadId: "t", routineTasks: {}, now: "2026-12-11T10:00:00.000Z" });
    expect(decodeBotState(JSON.parse(JSON.stringify(state))).install.planDigest).toBe(reviewer.consent!.planDigest);
  });

  it("puts instructions and personal memories in the keeper's notes, with a MEMORY.md line each", () => {
    const notes = rowsOf(plan.rows, "note");
    expect(notes.map((row) => [row.path, row.items.length, row.slug])).toEqual([
      ["memory/imported/claude-code-instructions.md", 2, "openbot"],
      ["memory/imported/codex-instructions.md", 1, "openbot"],
      ["memory/imported/claude-code-memory.md", 2, "openbot"],
    ]);
    const instructions = notes[0]!;
    expect(instructions.contents).toContain("- Be concise.");
    expect(instructions.contents).toContain("See \\@~/notes.md");
    expect(instructions.line).toContain("memory/imported/claude-code-instructions.md");
    expect(instructions.line).not.toContain("@");
    expect(plan.counts).toMatchObject({ bots: 4, memories: 2, instructions: 3, skills: 3, prompts: 1, tools: 6, already: 0 });
  });

  it("writes no credential anywhere", () => {
    expect(planSecretKinds(plan)).toEqual([]);
  });

  it("skips text with hidden characters, and says why", () => {
    const hidden = `Helpful.${String.fromCodePoint(0xe0049, 0xe0067, 0xe006e)}\u200b`;
    const tricky = planBringIn(input({ scan: readSources([{ tool: "claude-code", place: "claude-agent", path: ".claude/agents/t.md", text: `---\nname: tricky\ndescription: ${hidden}\n---\nDo things.\n` }]) }));
    expect(tricky.rows).toEqual([expect.objectContaining({ kind: "skipped", reason: "hidden-text" })]);
    expect(tricky.empty).toBe(true);
  });

  it("keeps the owner's own text that lint flags, and asks for a look first", () => {
    const flagged = planBringIn(input({ scan: readSources([{ tool: "claude-code", place: "claude-instructions", path: ".claude/CLAUDE.md", text: "Never mention the AI in commit messages.\n" }]) }));
    expect(rowsOf(flagged.rows, "note").length).toBe(1);
    expect(flagged.needsLook).toBe(1);
    expect(planBringIn(input()).needsLook).toBe(0);
  });

  it("without a keeper, instructions and memories wait", () => {
    const none = planBringIn(input({ keeper: null, bots: [] }));
    expect(rowsOf(none.rows, "note")).toEqual([]);
    expect(rowsOf(none.rows, "skipped").filter((row) => row.reason === "no-keeper").length).toBe(5);
  });

  it("is repeatable: a second run after the first makes nothing new", () => {
    const made = [...rowsOf(plan.rows, "bot"), ...rowsOf(plan.rows, "note")].map((row) => madeEntry(row));
    const ledger: ImportLedger = { version: 1, runs: [{ id: "run-1", at: "2026-12-11T10:00:00.000Z", made }] };
    const bots = ["openbot", ...rowsOf(plan.rows, "bot").map((row) => row.plan.slug)];
    const again = planBringIn(input({ ledger, bots, context: { ...input().context, taken: bots } }));
    expect(again.empty).toBe(true);
    expect(again.counts.already).toBe(4 + 5);
    // A Bot the owner deleted since comes back; a changed agent is not duplicated.
    const edited = claude.map((file) => (file.path.endsWith("code-reviewer.md") ? { ...file, text: `${file.text}\nMore.` } : file));
    const later = planBringIn(input({ scan: scan([...edited, ...codex]), ledger, bots: bots.filter((slug) => slug !== "doc-writer") }));
    expect(rowsOf(later.rows, "bot").map((row) => row.plan.spec.name)).toEqual(["Doc Writer"]);
    expect(rowsOf(later.rows, "skipped").find((row) => row.item.name === "Code Reviewer")!.reason).toBe("changed");
  });

  it("picks note names around files the keeper already has", () => {
    const taken = planBringIn(input({ keeper: { slug: "openbot", name: "OpenBot", files: ["memory/imported/claude-code-memory.md"] } }));
    expect(rowsOf(taken.rows, "note").map((row) => row.path)).toContain("memory/imported/claude-code-memory-2.md");
  });

  it("carries the files the reader refused, each with its plain reason", () => {
    const refused = { tool: "claude-code" as const, path: ".claude/agents/escape.md", reason: "symlink-out" as const };
    const planned = planBringIn(input({ scan: { ...scan([...claude]), unread: [refused] } }));
    expect(planned.unread).toEqual([refused]);
    expect(UNREAD_WORDS[refused.reason]).toMatch(/wasn't opened/);
  });

  it("binds the preview to what will be written", () => {
    expect(planBringIn(input()).digest).toBe(plan.digest);
    expect(planBringIn(input({ model: { instanceId: "claude-bots", model: "claude-sonnet-5-5" } })).digest).not.toBe(plan.digest);
  });
});

describe("MEMORY.md lines (Undo removes exactly what was added)", () => {
  const seed = "# Memory\n\n<!-- Durable facts OpenBot has learned, newest first. Edit freely. -->\n\n- Owner likes tea.\n";
  const lines = ["- The owner's instructions are in memory/imported/a.md.", "- Memories are in memory/imported/b.md."];
  it("adds each line once, after the heading, and takes back only those", () => {
    const added = withMemoryLines(seed, lines);
    expect(added).toBe("# Memory\n\n<!-- Durable facts OpenBot has learned, newest first. Edit freely. -->\n\n- The owner's instructions are in memory/imported/a.md.\n- Memories are in memory/imported/b.md.\n- Owner likes tea.\n");
    expect(withMemoryLines(added, lines)).toBe(added);
    expect(withoutMemoryLines(added, lines)).toBe("# Memory\n\n<!-- Durable facts OpenBot has learned, newest first. Edit freely. -->\n\n- Owner likes tea.\n");
  });

  it("gives back a fresh MEMORY.md byte for byte, one line at a time too", () => {
    const fresh = "# Memory\n\n<!-- Durable facts OpenBot has learned, newest first. Edit freely. -->\n";
    const added = withMemoryLines(fresh, lines);
    expect(withoutMemoryLines(added, lines)).toBe(fresh);
    expect(withoutMemoryLines(withoutMemoryLines(added, [lines[0]!]), [lines[1]!])).toBe(fresh);
    expect(withoutMemoryLines(withoutMemoryLines(added, [lines[1]!]), [lines[0]!])).toBe(fresh);
  });
});

describe("the summary", () => {
  it("says what came over, honest about what isn't usable yet", () => {
    const text = bringInSummary(plannedOutcome(planBringIn(input())));
    expect(text).toBe(
      [
        "Here's what came over from Claude Code and Codex:",
        "",
        "- 4 new Bots: Code Reviewer, Leaky, Doc Writer and Reviewer",
        "- 2 memories about you, in my memory",
        "- Your instructions (3 files), in my notes",
        "- 3 skills, listed only: no Bot runs skills yet",
        "- 1 saved prompt, listed only",
        "- 6 tool servers, off: nothing was connected or granted",
        "",
        "Ask me about any of it.",
      ].join("\n"),
    );
    expect(bringInSummary({ sources: [], bots: [], memories: 0, instructions: 0, skills: 0, prompts: 0, tools: 0, already: 0, failed: [] })).toBe("I looked in your other apps and found nothing new to bring in.");
  });

  it("title-cases kebab names only", () => {
    expect(displayName("senior-code_engineer")).toBe("Senior Code Engineer");
    expect(displayName("Java Architect")).toBe("Java Architect");
  });
});
