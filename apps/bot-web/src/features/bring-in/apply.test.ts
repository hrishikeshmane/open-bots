import type { BotRecord } from "@open-bots/bot-kit/bots";
import { planBringIn, readSources, type ImportRun } from "@open-bots/bot-kit/importer";
import { describe, expect, it } from "vite-plus/test";

import { applyPlan, undoRun } from "./apply";
import { keeperOf } from "./useBringIn";

const agent = (name: string) => `---\nname: ${name}\ndescription: Does ${name} work.\n---\nYou do ${name} work.\n`;
const plan = planBringIn({
  scan: readSources([
    { tool: "claude-code", place: "claude-agent", path: ".claude/agents/a.md", text: agent("alpha") },
    { tool: "claude-code", place: "claude-agent", path: ".claude/agents/b.md", text: agent("beta") },
    { tool: "claude-code", place: "claude-instructions", path: ".claude/CLAUDE.md", text: "- Be brief.\n" },
    { tool: "claude-code", place: "claude-skill", path: ".claude/skills/s/SKILL.md", text: "---\nname: s\ndescription: S\n---\n" },
  ]),
  ledger: { version: 1, runs: [] },
  keeper: { slug: "openbot", name: "OpenBot", files: [] },
  bots: ["openbot"],
  model: { instanceId: "fake", model: "default" },
  context: { root: "/r", taken: ["openbot"], now: "2026-12-11T10:00:00.000Z", createdWith: "OpenBots@0.7.0" },
});

function deps(failSlug?: string) {
  const calls: Array<string> = [];
  const runs: Array<ImportRun> = [];
  return {
    calls,
    runs,
    apply: {
      runId: "run-1",
      now: "2026-12-11T10:00:00.000Z",
      createBot: async (botPlan: { readonly slug: string }) => {
        calls.push(`create ${botPlan.slug}`);
        return botPlan.slug === failSlug ? ({ ok: false, error: "the folder is taken" } as const) : ({ ok: true, value: { slug: botPlan.slug } } as const);
      },
      writeNote: async (note: { readonly path: string }) => {
        calls.push(`note ${note.path}`);
        return { ok: true, value: { path: note.path, integrity: "sha256-written=" } } as const;
      },
      record: async (run: ImportRun) => {
        runs.push(run);
        return { ok: true, value: null } as const;
      },
      restartKeeper: async (slug: string) => {
        calls.push(`restart ${slug}`);
      },
    },
  };
}

const record = (slug: string, uri: string, changed = false): BotRecord =>
  ({ slug, spec: { name: slug }, botJsonIntegrity: changed ? "sha256-edited=" : "sha256-base=", state: { install: { source: { kind: "import", uri }, baseFiles: { "bot.json": "sha256-base=" } } } }) as unknown as BotRecord;

describe("applyPlan", () => {
  it("makes each Bot and note in order, records each as it lands, and restarts the keeper once", async () => {
    const d = deps();
    const { run, outcome } = await applyPlan(plan, d.apply);
    expect(d.calls).toEqual(["create alpha", "create beta", "note memory/imported/claude-code-instructions.md", "restart openbot"]);
    expect(d.runs.map((entry) => entry.made.map((made) => made.kind))).toEqual([["bot"], ["bot"], ["note"]]);
    expect(run.made.find((made) => made.kind === "note")).toMatchObject({ integrity: "sha256-written=", slug: "openbot" });
    expect(outcome).toMatchObject({ bots: [{ name: "Alpha" }, { name: "Beta" }], instructions: 1, skills: 1, failed: [] });
  });

  it("goes on past a failure and says what didn't come over", async () => {
    const d = deps("alpha");
    const { run, outcome } = await applyPlan(plan, d.apply);
    expect(run.made.map((made) => made.slug)).toEqual(["beta", "openbot"]);
    expect(outcome.failed).toEqual(["Alpha: the folder is taken"]);
  });
});

describe("undoRun", () => {
  it("removes what is unchanged, keeps what the owner changed, and forgets only what it removed", async () => {
    const { run } = await applyPlan(plan, deps().apply);
    const removed: Array<string> = [];
    const forgot: Array<string> = [];
    const records: Record<string, BotRecord> = { alpha: record("alpha", "claude-code:agent:.claude/agents/a.md"), beta: record("beta", "claude-code:agent:.claude/agents/b.md", true) };
    const undone = await undoRun(run, {
      record: (slug) => records[slug] ?? null,
      deleteBot: async (found) => {
        removed.push(found.slug);
        return { ok: true, value: null };
      },
      removeNote: async (note) => {
        removed.push(note.path);
        return { ok: true, value: { removed: true } };
      },
      forgetMade: async (_id, keys) => {
        forgot.push(...keys);
        return { ok: true, value: null };
      },
      forget: async (id) => {
        forgot.push(`all ${id}`);
        return { ok: true, value: null };
      },
      restartKeeper: async () => undefined,
    });
    expect(removed).toEqual(["alpha", "memory/imported/claude-code-instructions.md"]);
    expect(undone.removed).toBe(2);
    expect(undone.kept[0]).toContain("changed since");
    expect(forgot).toEqual(["claude-code:agent:.claude/agents/a.md", "claude-code:note:instructions"]);
  });
});

describe("undoRun without a copy of bot.json", () => {
  it("keeps a Bot whose bot.json it couldn't read, and says so instead of calling it changed", async () => {
    const { run } = await applyPlan(plan, deps().apply);
    const unread = { ...record("alpha", "claude-code:agent:.claude/agents/a.md"), spec: null, botJsonIntegrity: null } as unknown as BotRecord;
    const removed: Array<string> = [];
    const undone = await undoRun(run, {
      record: (slug) => (slug === "alpha" ? unread : null),
      deleteBot: async (found) => {
        removed.push(found.slug);
        return { ok: true, value: null };
      },
      removeNote: async () => ({ ok: true, value: { removed: true } }),
      forgetMade: async () => ({ ok: true, value: null }),
      forget: async () => ({ ok: true, value: null }),
      restartKeeper: async () => undefined,
    });
    expect(removed).toEqual([]);
    expect(undone.kept).toEqual(["alpha: OpenBots couldn't read its bot.json, so it stays. Try Undo again in a moment."]);
  });
});

describe("keeperOf", () => {
  it("is the starred Bot, else the oldest", () => {
    const bot = (slug: string, createdAt: string, primary = false) => ({ slug, state: { slug, primary, createdAt, updatedAt: createdAt } }) as unknown as BotRecord;
    expect(keeperOf([bot("b", "2026-02-01"), bot("a", "2026-01-01")])!.slug).toBe("a");
    expect(keeperOf([bot("b", "2026-02-01", true), bot("a", "2026-01-01")])!.slug).toBe("b");
    expect(keeperOf([])).toBeNull();
  });
});
