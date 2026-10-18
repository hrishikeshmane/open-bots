import { learnedAt, observeMemory, parseMemoryEntries, type MemoryLedger } from "@open-bots/bot-kit/memory";
import { describe, expect, it } from "vite-plus/test";

import { canWriteMemory, guardT3Write, saveMemory, WRITABLE_ROOT_FILES, type ListedEntry, type SaveDeps } from "./memorySave";

const BASE = "# Memory\n\n- Keeps replies under five lines\n";
const rev = (text: string) => `rev:${text.length}:${text}`;

/** A store like the launcher's memory API: revisions, If-Match, and an optional change between read and write. */
function fakeDeps(initial: Record<string, string>, ledger: MemoryLedger | null, options: { readonly racer?: (files: Map<string, string>) => void } = {}) {
  const files = new Map(Object.entries(initial));
  let current = ledger;
  let tick = 0;
  let raced = false;
  const writes: Array<[string, string]> = [];
  const deps: SaveDeps = {
    read: async (path) => (files.has(path) ? { ok: true, contents: files.get(path)!, truncated: false, revision: rev(files.get(path)!) } : { ok: false, missing: true, error: "not found" }),
    write: async (path, contents, revision) => {
      if (options.racer && !raced) {
        raced = true;
        options.racer(files);
      }
      const now = files.get(path);
      if (now !== undefined ? revision !== rev(now) : revision !== null) return { ok: false, changed: true, error: "the file changed since it was read" };
      files.set(path, contents);
      writes.push([path, contents]);
      return { ok: true };
    },
    getLedger: () => current,
    setLedger: (next) => {
      current = next;
    },
    nowIso: () => `2026-10-14T15:00:${String((tick += 1)).padStart(2, "0")}.000Z`,
  };
  return { deps, files, writes, ledger: () => current };
}

const entry = (text: string) => parseMemoryEntries("MEMORY.md", `- ${text}\n`)[0]!;
const baseline = () => observeMemory(null, parseMemoryEntries("MEMORY.md", BASE), { nowIso: "2026-10-14T09:00:00.000Z" }).ledger;

describe("conflict-safe memory saves", () => {
  it("writes over the revision it read, and your new entries are yours, not learned", async () => {
    const fake = fakeDeps({ "MEMORY.md": BASE }, baseline());
    const mine = `${BASE}- Wants the recap by 4 PM\n`;
    expect(await saveMemory(fake.deps, "MEMORY.md", BASE, mine)).toEqual({ kind: "saved", contents: mine, escapedImports: 0 });
    expect(fake.files.get("MEMORY.md")).toBe(mine);
    expect(learnedAt(fake.ledger(), entry("Wants the recap by 4 PM"))).toBeNull();
  });

  it("merges with a Bot write, keeps the Bot's entry learned through the second save (QA regression)", async () => {
    const theirs = BASE.replace("- Keeps", "- Board prefers decks by Monday\n- Keeps");
    const fake = fakeDeps({ "MEMORY.md": theirs }, baseline());
    const mine = `${BASE}- Wants the recap by 4 PM\n`;
    const first = await saveMemory(fake.deps, "MEMORY.md", BASE, mine);
    expect(first).toEqual({ kind: "merged", contents: "# Memory\n\n- Board prefers decks by Monday\n- Keeps replies under five lines\n- Wants the recap by 4 PM\n", theirs });
    expect(fake.writes).toEqual([]);
    if (first.kind !== "merged") throw new Error("expected a merge");
    expect(await saveMemory(fake.deps, "MEMORY.md", first.theirs, first.contents)).toMatchObject({ kind: "saved" });
    expect(learnedAt(fake.ledger(), entry("Board prefers decks by Monday"))).not.toBeNull();
    expect(learnedAt(fake.ledger(), entry("Wants the recap by 4 PM"))).toBeNull();
  });

  it("a change between the re-read and the write is caught (If-Match) and becomes a merge", async () => {
    const fake = fakeDeps({ "MEMORY.md": BASE }, baseline(), { racer: (files) => files.set("MEMORY.md", BASE.replace("- Keeps", "- Raced in\n- Keeps")) });
    const outcome = await saveMemory(fake.deps, "MEMORY.md", BASE, `${BASE}- Mine\n`);
    expect(outcome).toMatchObject({ kind: "merged", contents: "# Memory\n\n- Raced in\n- Keeps replies under five lines\n- Mine\n" });
    expect(fake.writes).toEqual([]);
  });

  it("stops on overlapping changes and on a removed file, unless forced (which still writes over the newest revision)", async () => {
    const fake = fakeDeps({ "MEMORY.md": "- one\n- theirs\n" }, null);
    expect(await saveMemory(fake.deps, "MEMORY.md", "- one\n- two\n", "- one\n- mine\n")).toMatchObject({ kind: "conflict", theirs: "- one\n- theirs\n", conflicts: 1 });
    expect(await saveMemory(fake.deps, "MEMORY.md", "- one\n- two\n", "- one\n- mine\n", { force: true })).toMatchObject({ kind: "saved" });
    expect(fake.files.get("MEMORY.md")).toBe("- one\n- mine\n");
    const gone = fakeDeps({}, null);
    expect(await saveMemory(gone.deps, "memory/notes.md", "x", "y")).toEqual({ kind: "gone" });
    expect(await saveMemory(gone.deps, "memory/notes.md", "x", "y", { force: true })).toMatchObject({ kind: "saved" });
  });

  it("writes MEMORY.md, USER.md (the adapter's allowlist minus persona files) and memory/ Markdown notes only", () => {
    expect(WRITABLE_ROOT_FILES).toEqual(["USER.md", "MEMORY.md"]);
    expect(canWriteMemory("MEMORY.md")).toBe(true);
    // The owner may fill in "About you" (QA-020).
    expect(canWriteMemory("USER.md")).toBe(true);
    expect(canWriteMemory("memory/rules.md")).toBe(true);
    for (const path of ["user.md", "DREAMS.md", "CLAUDE.md", "AGENTS.md", "SOUL.md", "IDENTITY.md", "BOOTSTRAP.md", "bot.json", "memory/notes.txt", "memory/AGENTS.md"]) expect(canWriteMemory(path), path).toBe(false);
  });

  it("escapes unsafe @ imports on save, keeping in-folder memory chains", async () => {
    const loaded = "- See @memory/projects.md\n- Planted @~/.claude/CLAUDE.md\n";
    const fake = fakeDeps({ "MEMORY.md": loaded }, null);
    const outcome = await saveMemory(fake.deps, "MEMORY.md", loaded, `${loaded}- Ask @ana first\n`);
    expect(outcome).toEqual({ kind: "saved", contents: "- See @memory/projects.md\n- Planted \\@~/.claude/CLAUDE.md\n- Ask \\@ana first\n", escapedImports: 2 });
  });

  it("escapes unsafe @ imports in USER.md too (CLAUDE.md imports it)", async () => {
    const loaded = "# About you\n\n- Name:\n";
    const fake = fakeDeps({ "USER.md": loaded }, null);
    const outcome = await saveMemory(fake.deps, "USER.md", loaded, "# About you\n\n- Name: Ana\n- Notes: @MEMORY.md and @/etc/passwd\n");
    expect(outcome).toEqual({ kind: "saved", contents: "# About you\n\n- Name: Ana\n- Notes: @MEMORY.md and \\@/etc/passwd\n", escapedImports: 1 });
    expect(fake.files.get("USER.md")).toBe("# About you\n\n- Name: Ana\n- Notes: @MEMORY.md and \\@/etc/passwd\n");
  });

  it("never writes persona, harness or view-only files", async () => {
    const fake = fakeDeps({ "AGENTS.md": "x", "DREAMS.md": "y" }, null);
    for (const path of ["AGENTS.md", "CLAUDE.md", "SOUL.md", "bot.json", "DREAMS.md", ".mcp.json", "memory/../AGENTS.md"]) {
      expect(await saveMemory(fake.deps, path, "x", "z", { force: true }), path).toMatchObject({ kind: "error" });
    }
    expect(fake.writes).toEqual([]);
  });
});

describe("the T3 fallback's check before every write (no launcher token)", () => {
  // A Bot folder as T3 lists it: listEntries never lists symlinks.
  const folder = (entries: Record<string, ReadonlyArray<ListedEntry>>, present: ReadonlyArray<string> = []) => ({
    list: async (directory: string) => entries[directory] ?? null,
    exists: async (path: string) => present.includes(path) || Object.values(entries).some((list) => list.some((entry) => entry.path === path)),
  });

  it("allows a listed regular file, and a new note (and folder) where nothing is", async () => {
    const io = folder({ "": [{ path: "MEMORY.md", kind: "file" }, { path: "memory", kind: "directory" }], memory: [{ path: "memory/rules.md", kind: "file" }] });
    expect(await guardT3Write("MEMORY.md", io.list, io.exists)).toBeNull();
    expect(await guardT3Write("memory/rules.md", io.list, io.exists)).toBeNull();
    expect(await guardT3Write("memory/new.md", io.list, io.exists)).toBeNull();
    expect(await guardT3Write("memory/projects/q4.md", io.list, io.exists)).toBeNull();
  });

  it("refuses MEMORY.md swapped for a link (unlisted but there), a linked memory/ folder, or a folder where a file should be", async () => {
    const swapped = folder({ "": [{ path: "AGENTS.md", kind: "file" }, { path: "memory", kind: "directory" }] }, ["MEMORY.md"]);
    expect(await guardT3Write("MEMORY.md", swapped.list, swapped.exists)).toBe("MEMORY.md is not a plain file; refusing to save.");
    const linkedFolder = folder({ "": [{ path: "MEMORY.md", kind: "file" }] }, ["memory"]);
    expect(await guardT3Write("memory/rules.md", linkedFolder.list, linkedFolder.exists)).toBe("memory is not a plain folder; refusing to save.");
    const dirNamed = folder({ "": [{ path: "MEMORY.md", kind: "directory" }] });
    expect(await guardT3Write("MEMORY.md", dirNamed.list, dirNamed.exists)).toBe("MEMORY.md is no longer a plain file; refusing to save.");
    const unlistable = folder({});
    expect(await guardT3Write("MEMORY.md", unlistable.list, unlistable.exists)).toBe("Couldn't check the Bot folder before saving.");
  });
});
