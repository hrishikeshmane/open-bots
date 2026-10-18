import { describe, expect, it } from "vite-plus/test";

import {
  addedLines,
  checkSave,
  compareMemoryPaths,
  decodeLedger,
  entryHash,
  escapeUnsafeImports,
  memoryImports,
  neutralizeImport,
  sessionStartMemoryPaths,
  featuredEntries,
  isLearnedToday,
  learnedAt,
  memoryAccess,
  memoryFileLabel,
  memorySearchGroups,
  memoryWritesFromItems,
  mergeText,
  observeMemory,
  parseMemoryEntries,
  plainText,
  recordOwnEdit,
} from "./index.ts";

describe("memory files (one rule for list, search and save)", () => {
  it("edits MEMORY.md, USER.md and memory/ notes, shows DREAMS.md, hides persona and harness", () => {
    expect(memoryAccess("MEMORY.md")).toBe("edit");
    expect(memoryAccess("memory/rules.md")).toBe("edit");
    expect(memoryAccess("memory/projects/q4.txt")).toBe("view");
    expect(memoryAccess("./memory/facts.markdown")).toBe("view");
    expect(memoryAccess("memory/a/b/c.md")).toBe("edit");
    // The owner may fill in "About you" (QA-020); the Bot keeps it too.
    expect(memoryAccess("USER.md")).toBe("edit");
    expect(memoryAccess("DREAMS.md")).toBe("view");
    for (const path of ["CLAUDE.md", "AGENTS.md", "SOUL.md", "IDENTITY.md", "BOOTSTRAP.md", "bot.json", ".mcp.json", ".claude/settings.json", "memory/.hidden.md", "memory/photo.png", "skills/x.md", "memory/../AGENTS.md", "memory//x.md", "memory.md", "notes/MEMORY.md", "memory/AGENTS.md", "memory/sub/claude.MD", "memory/CLAUDE.local.md", "memory/a/b/c/d.md"]) {
      expect(memoryAccess(path), path).toBe("hidden");
    }
  });

  it("orders and labels files, and keeps only memory files in search results", () => {
    expect(["memory/b.md", "USER.md", "memory/a.md", "MEMORY.md", "DREAMS.md"].toSorted(compareMemoryPaths)).toEqual(["MEMORY.md", "USER.md", "DREAMS.md", "memory/a.md", "memory/b.md"]);
    expect(memoryFileLabel("USER.md")).toBe("About you");
    expect(memoryFileLabel("memory/projects/q4.md")).toBe("q4");
    const groups = memorySearchGroups([
      { path: "AGENTS.md", line: 3 },
      { path: "memory/rules.md", line: 2 },
      { path: "MEMORY.md", line: 5 },
      { path: "MEMORY.md", line: 9 },
      { path: "SOUL.md", line: 1 },
    ]);
    expect(groups.map((group) => [group.path, group.access, group.matches.length])).toEqual([
      ["MEMORY.md", "edit", 2],
      ["memory/rules.md", "edit", 1],
    ]);
  });
});

const SEEDED = `# Memory

<!-- Durable facts Chief of Staff has learned, newest first. Edit freely. -->

- Keeps replies under **five** lines
- Legal threads always wait for my review,
  even when they look routine
* [x] Board meets the [second Tuesday](https://example.com)

A plain paragraph
that wraps.

\`\`\`
- not an entry
\`\`\`
---
| a | b |
|---|---|
`;

describe("memory entries", () => {
  it("reads list items and paragraphs, skipping headings, comments, code and rules", () => {
    const entries = parseMemoryEntries("MEMORY.md", SEEDED);
    expect(entries.map((entry) => [entry.line, entry.text])).toEqual([
      [5, "Keeps replies under five lines"],
      [6, "Legal threads always wait for my review, even when they look routine"],
      [8, "Board meets the second Tuesday"],
      [10, "A plain paragraph that wraps."],
      [17, "| a | b |"],
    ]);
    expect(entries.every((entry) => entry.path === "MEMORY.md")).toBe(true);
  });

  it("skips unanswered template fields, front matter and multi-line comments", () => {
    const user = "---\ntitle: x\n---\n# About you\n\n<!-- fills this in\n as it learns -->\n\n- Name:\n- Time zone and working hours:\n- Name: Ana\n";
    expect(parseMemoryEntries("USER.md", user).map((entry) => entry.text)).toEqual(["Name: Ana"]);
  });

  it("hashes the normalized text, not the file or line", () => {
    expect(entryHash("Keeps  replies under five lines")).toBe(entryHash(" keeps replies UNDER five lines "));
    expect(entryHash("a")).not.toBe(entryHash("b"));
    expect(entryHash("x")).toMatch(/^[0-9a-f]{16}$/);
    expect(plainText("**Bold** and _it_ and `code` and snake_case_name")).toBe("Bold and it and code and snake_case_name");
  });
});

describe("learned today (content hashes; T3 has no file times)", () => {
  const morning = "2026-10-14T14:00:00.000Z";
  const noon = "2026-10-14T19:00:00.000Z";
  const options = { nowMs: Date.parse(noon), timeZone: "America/Los_Angeles" };
  const v1 = parseMemoryEntries("MEMORY.md", "- Keeps replies short\n- Board meets Tuesday\n");
  const v2 = parseMemoryEntries("MEMORY.md", "- Legal waits for review\n- Keeps replies short\n- Board meets Tuesday\n");

  it("takes the first look as the baseline, then dates new entries", () => {
    const first = observeMemory(null, v1, { nowIso: morning });
    expect(first.changed).toBe(true);
    expect(v1.some((entry) => isLearnedToday(first.ledger, entry, options))).toBe(false);
    const second = observeMemory(first.ledger, v2, { nowIso: noon });
    expect(second.changed).toBe(true);
    expect(learnedAt(second.ledger, v2[0]!)).toBe(noon);
    expect(isLearnedToday(second.ledger, v2[0]!, options)).toBe(true);
    expect(isLearnedToday(second.ledger, v2[0]!, { ...options, nowMs: Date.parse("2026-10-15T19:00:00.000Z") })).toBe(false);
    const third = observeMemory(second.ledger, v2, { nowIso: "2026-10-14T20:00:00.000Z" });
    expect(third.changed).toBe(false);
  });

  it("dates a new entry by the Bot's write in the chat when that came after the last look", () => {
    const first = observeMemory(null, v1, { nowIso: "2026-10-13T18:00:00.000Z" });
    const writes = new Map([["MEMORY.md", "2026-10-13T23:30:00.000Z"]]);
    const next = observeMemory(first.ledger, v2, { nowIso: noon, writes });
    expect(learnedAt(next.ledger, v2[0]!)).toBe("2026-10-13T23:30:00.000Z");
    // Learned yesterday evening (LA), so not "today" even though the pane only saw it now.
    expect(isLearnedToday(next.ledger, v2[0]!, options)).toBe(false);
  });

  it("never counts your own saves as learned", () => {
    const first = observeMemory(null, v1, { nowIso: morning });
    const mine = recordOwnEdit(first.ledger, v2, noon);
    expect(learnedAt(mine, v2[0]!)).toBeNull();
    expect(observeMemory(mine, v2, { nowIso: noon }).changed).toBe(false);
  });

  it("features learned-today entries first, then file order, without duplicates", () => {
    const first = observeMemory(null, v1, { nowIso: morning });
    const next = observeMemory(first.ledger, v2, { nowIso: noon }).ledger;
    const featured = featuredEntries([...v1, ...v2], next, options);
    expect(featured.map((entry) => [entry.text, entry.learnedToday])).toEqual([
      ["Legal waits for review", true],
      ["Keeps replies short", false],
      ["Board meets Tuesday", false],
    ]);
  });

  it("decodes stored ledgers defensively", () => {
    expect(decodeLedger(null)).toBeNull();
    expect(decodeLedger({ version: 2, baselineAt: morning, seen: {} })).toBeNull();
    const decoded = decodeLedger({ version: 1, baselineAt: morning, seen: { "0123456789abcdef": [noon, "a"], bad: [noon, "a"], "fedcba9876543210": ["nope", "a"] } });
    expect(decoded).toEqual({ version: 1, baselineAt: morning, observedAt: morning, seen: { "0123456789abcdef": [noon, "a"] } });
  });

  it("reads the Bot's memory writes from chat file changes", () => {
    const writes = memoryWritesFromItems(
      [
        { kind: "file_change", status: "completed", completedAt: "2026-10-14T10:00:00.000Z", paths: ["/bots/chief/MEMORY.md"] },
        { kind: "file_change", status: "completed", completedAt: "2026-10-14T12:00:00.000Z", paths: ["MEMORY.md", "memory/rules.md"] },
        { kind: "file_change", status: "failed", completedAt: "2026-10-14T13:00:00.000Z", paths: ["MEMORY.md"] },
        { kind: "command", status: "completed", completedAt: "2026-10-14T14:00:00.000Z" },
      ],
      "/bots/chief",
    );
    expect([...writes]).toEqual([
      ["MEMORY.md", "2026-10-14T12:00:00.000Z"],
      ["memory/rules.md", "2026-10-14T12:00:00.000Z"],
    ]);
  });
});

describe("@ imports in memory (CLAUDE.md imports MEMORY.md; Claude follows imports recursively)", () => {
  it("classifies import targets by spelling: only memory files the panel lists, as Markdown, are safe", () => {
    const verdicts = memoryImports(
      "@memory/projects.md @memory/a/b/c.md @USER.md @MEMORY.md @knowledge/faq.md @notes.md @skills/x.md @memory/a/b/c/d.md @memory/notes.txt @~/.claude/CLAUDE.md @/etc/passwd @../other/MEMORY.md @.claude/settings.json @AGENTS.md @bot.json @memory/AGENTS.md @.openbots/state.json @ana, mail ana@example.com",
    ).map((found) => [found.target, found.verdict, found.safe]);
    expect(verdicts).toEqual([
      ["memory/projects.md", "memory", true],
      ["memory/a/b/c.md", "memory", true],
      ["USER.md", "memory", true],
      ["MEMORY.md", "memory", true],
      ["knowledge/faq.md", "unlisted", false],
      ["notes.md", "unlisted", false],
      ["skills/x.md", "unlisted", false],
      ["memory/a/b/c/d.md", "unlisted", false],
      ["memory/notes.txt", "unlisted", false],
      ["~/.claude/CLAUDE.md", "outside", false],
      ["/etc/passwd", "outside", false],
      ["../other/MEMORY.md", "outside", false],
      [".claude/settings.json", "dot-path", false],
      ["AGENTS.md", "persona", false],
      ["bot.json", "persona", false],
      ["memory/AGENTS.md", "persona", false],
      [".openbots/state.json", "dot-path", false],
      ["ana,", "not-a-path", false],
    ]);
  });

  it("on save: escapes exactly what the panel calls unsafe, wherever it came from; memory chains stay", () => {
    const text = "- Notes: @memory/projects.md\n- FAQ @knowledge/faq.md\n- Planted @~/.claude/CLAUDE.md\n- Mail ana@example.com\n- Ask @ana before Friday\n- See @memory/q4.md\n";
    const saved = escapeUnsafeImports(text);
    expect(saved).toEqual({
      text: "- Notes: @memory/projects.md\n- FAQ \\@knowledge/faq.md\n- Planted \\@~/.claude/CLAUDE.md\n- Mail ana@example.com\n- Ask \\@ana before Friday\n- See @memory/q4.md\n",
      escaped: 3,
    });
    expect(memoryImports(text).filter((found) => !found.safe)).toHaveLength(saved.escaped);
    expect(memoryImports(saved.text).every((found) => found.safe)).toBe(true);
    expect(escapeUnsafeImports("- already \\@escaped and x@y.z\n")).toEqual({ text: "- already \\@escaped and x@y.z\n", escaped: 0 });
  });

  it("neutralizes one import at a time (the panel's action)", () => {
    const text = "- @memory/a.md and @AGENTS.md\n";
    const persona = memoryImports(text).find((found) => found.verdict === "persona")!;
    expect(neutralizeImport(text, persona.site)).toBe("- @memory/a.md and \\@AGENTS.md\n");
    expect(neutralizeImport(text, 0)).toBe(text);
    expect(memoryImports(neutralizeImport(text, persona.site)).map((found) => found.target)).toEqual(["memory/a.md"]);
  });
});

describe("conflict-safe save", () => {
  it("checks the file against what the editor loaded", () => {
    expect(checkSave("a", "a")).toEqual({ kind: "unchanged" });
    expect(checkSave("a", "b")).toEqual({ kind: "changed", theirs: "b" });
    expect(checkSave("a", null)).toEqual({ kind: "gone" });
  });

  it("merges your edit with the Bot's when they touch different lines", () => {
    const base = "# Memory\n\n- one\n- two\n- three\n";
    const mine = "# Memory\n\n- one\n- TWO (fixed)\n- three\n";
    const theirs = "# Memory\n\n- new fact\n- one\n- two\n- three\n";
    expect(mergeText(base, mine, theirs)).toEqual({ clean: true, text: "# Memory\n\n- new fact\n- one\n- TWO (fixed)\n- three\n" });
    expect(mergeText(base, base, theirs)).toEqual({ clean: true, text: theirs });
    expect(mergeText(base, mine, base)).toEqual({ clean: true, text: mine });
    expect(mergeText(base, mine, mine)).toEqual({ clean: true, text: mine });
  });

  it("says which lines the Bot added (for the merge banner)", () => {
    expect(addedLines("# Memory\n\n- one\n", "# Memory\n\n- new fact\n- one\n- one more\n\n")).toEqual(["- new fact", "- one more"]);
    expect(addedLines("- a\n", "- a\n")).toEqual([]);
  });

  it("stops when both changed the same lines", () => {
    const base = "- one\n- two\n";
    expect(mergeText(base, "- one\n- mine\n", "- one\n- theirs\n")).toEqual({ clean: false, conflicts: 1 });
    // Both appended different lines at the end.
    expect(mergeText(base, `${base}- a\n`, `${base}- b\n`)).toMatchObject({ clean: false });
  });
});

describe("sessionStartMemoryPaths (an edit of any of them restarts the Bot's sessions)", () => {
  it("is MEMORY.md, USER.md and the notes they import safely, followed like Claude follows imports", () => {
    const files: Record<string, string> = {
      "MEMORY.md": "# Memory\n- See @memory/trips.md and @./memory/people/ana.md\n- Not this: @../secret.md",
      "USER.md": "# About you\n@memory/prefs.md",
      "memory/trips.md": "Trips. @memory/trips/lisbon.md",
      "memory/trips/lisbon.md": "Lisbon",
      "memory/prefs.md": "Prefers short replies",
      "memory/other.md": "Nobody imports this",
    };
    const loaded = sessionStartMemoryPaths((path) => files[path] ?? null);
    for (const path of ["MEMORY.md", "USER.md", "memory/people/ana.md", "memory/prefs.md", "memory/trips.md", "memory/trips/lisbon.md"]) expect(loaded.has(path), path).toBe(true);
    expect(loaded.has("memory/other.md")).toBe(false);
    expect([...loaded].some((path) => path.includes(".."))).toBe(false);
  });

  it("follows a note's import from the note's own folder too (how Claude resolves a relative import)", () => {
    const files: Record<string, string> = { "MEMORY.md": "@memory/trips.md", "memory/trips.md": "See @lisbon.md", "memory/lisbon.md": "Lisbon", "USER.md": "" };
    const loaded = sessionStartMemoryPaths((path) => files[path] ?? null);
    expect(loaded.has("memory/lisbon.md")).toBe(true);
  });

  it("stops five hops from CLAUDE.md, and at a cycle", () => {
    const files: Record<string, string> = { "MEMORY.md": "@memory/a.md", "memory/a.md": "@memory/b.md", "memory/b.md": "@memory/c.md", "memory/c.md": "@memory/d.md", "memory/d.md": "@memory/e.md @memory/a.md", "memory/e.md": "end", "USER.md": "" };
    const loaded = sessionStartMemoryPaths((path) => files[path] ?? null);
    expect(loaded.has("memory/d.md")).toBe(true);
    expect(loaded.has("memory/e.md")).toBe(false);
  });
});
