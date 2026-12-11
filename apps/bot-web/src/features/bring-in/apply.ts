/**
 * Writing a previewed bring-in, and taking one back. Bots go through `createBot` (the one create
 * path), notes through the launcher (`importer.writeNote`), and every success is recorded in the
 * launcher's ledger as it lands, so a run cut off half way is still repeatable and undoable.
 * Dependencies come in as functions so the order and the bookkeeping are tested without a server.
 */
import type { BotRecord, NewBotPlan } from "@open-bots/bot-kit/bots";
import { madeEntry, type BringInOutcome, type ImportPlan, type ImportRun, type ImportTool, type MadeEntry, type PlanRow } from "@open-bots/bot-kit/importer";

type Result<A> = { readonly ok: true; readonly value: A } | { readonly ok: false; readonly error: string };

export interface ApplyDeps {
  readonly runId: string;
  readonly now: string;
  readonly createBot: (plan: NewBotPlan) => Promise<Result<{ readonly slug: string }>>;
  readonly writeNote: (note: { readonly slug: string; readonly path: string; readonly contents: string; readonly line: string }) => Promise<Result<{ readonly path: string; readonly integrity: string }>>;
  readonly record: (run: ImportRun) => Promise<Result<unknown>>;
  /** MEMORY.md changed: the keeper's next turn should read it. */
  readonly restartKeeper: (slug: string) => Promise<void>;
}

export interface Applied {
  readonly run: ImportRun;
  readonly outcome: BringInOutcome;
}

const sourceOf = (row: PlanRow): ImportTool => (row.kind === "note" ? row.tool : row.item.tool);

export async function applyPlan(plan: ImportPlan, deps: ApplyDeps): Promise<Applied> {
  const made: Array<MadeEntry> = [];
  const failed: Array<string> = [];
  const bots: Array<{ readonly name: string; readonly slug: string }> = [];
  let memories = 0;
  let instructions = 0;
  const keepers = new Set<string>();
  const remember = async (entry: MadeEntry) => {
    made.push(entry);
    const saved = await deps.record({ id: deps.runId, at: deps.now, made: [entry] });
    if (!saved.ok) failed.push(`OpenBots couldn't note what it made (${saved.error}), so Undo may miss it.`);
  };
  for (const row of plan.rows) {
    if (row.kind === "bot") {
      const created = await deps.createBot(row.plan);
      if (!created.ok) {
        failed.push(`${row.plan.spec.name}: ${created.error}`);
        continue;
      }
      bots.push({ name: row.plan.spec.name, slug: created.value.slug });
      await remember(madeEntry(row, created.value.slug));
    } else if (row.kind === "note") {
      const written = await deps.writeNote({ slug: row.slug, path: row.path, contents: row.contents, line: row.line });
      if (!written.ok) {
        failed.push(`${row.topic === "memory" ? "Memories" : "Instructions"} from ${row.tool === "codex" ? "Codex" : "Claude Code"}: ${written.error}`);
        continue;
      }
      if (row.topic === "memory") memories += row.items.length;
      else instructions += row.items.length;
      keepers.add(row.slug);
      const entry = madeEntry(row);
      await remember(entry.kind === "note" ? { ...entry, integrity: written.value.integrity } : entry);
    }
  }
  for (const slug of keepers) await deps.restartKeeper(slug);
  const sources = [...new Set(plan.rows.filter((row) => row.kind !== "skipped").map(sourceOf))];
  return {
    run: { id: deps.runId, at: deps.now, made },
    outcome: { sources, bots, memories, instructions, skills: plan.counts.skills, prompts: plan.counts.prompts, tools: plan.counts.tools, already: plan.counts.already, failed },
  };
}

export interface UndoDeps {
  readonly record: (slug: string) => BotRecord | null;
  readonly deleteBot: (record: BotRecord) => Promise<Result<unknown>>;
  readonly removeNote: (note: { readonly slug: string; readonly path: string; readonly integrity: string; readonly line: string }) => Promise<Result<{ readonly removed: boolean; readonly reason?: "changed" | "missing" }>>;
  readonly forgetMade: (runId: string, keys: ReadonlyArray<string>) => Promise<Result<unknown>>;
  readonly forget: (runId: string) => Promise<Result<unknown>>;
  readonly restartKeeper: (slug: string) => Promise<void>;
}

export interface Undone {
  readonly removed: number;
  /** What stayed, one plain sentence each. */
  readonly kept: ReadonlyArray<string>;
}

/** The Bot is as the import made it: its bot.json is the one it was installed with. */
export const unchangedSinceImport = (record: BotRecord): boolean =>
  record.botJsonIntegrity !== null && record.botJsonIntegrity === record.state?.install.baseFiles["bot.json"];

/** Takes back exactly what one run made: its Bots while unchanged, its notes while unedited (and their MEMORY.md lines). */
export async function undoRun(run: ImportRun, deps: UndoDeps): Promise<Undone> {
  const gone: Array<string> = [];
  const kept: Array<string> = [];
  const keepers = new Set<string>();
  for (const entry of run.made) {
    if (entry.kind === "bot") {
      const record = deps.record(entry.slug);
      if (record === null) {
        gone.push(entry.key);
        continue;
      }
      if (record.state?.install.source.uri !== entry.key) {
        kept.push(`${record.spec?.name ?? entry.slug} isn't the Bot this import made, so it stays.`);
        continue;
      }
      if (record.botJsonIntegrity === null) {
        kept.push(`${record.spec?.name ?? record.project?.title ?? entry.slug}: OpenBots couldn't read its bot.json, so it stays. Try Undo again in a moment.`);
        continue;
      }
      if (!unchangedSinceImport(record)) {
        kept.push(`${record.spec?.name ?? record.project?.title ?? entry.slug} changed since, so it stays. Delete it from its settings if you want it gone.`);
        continue;
      }
      const deleted = await deps.deleteBot(record);
      if (deleted.ok) gone.push(entry.key);
      else kept.push(`${record.spec?.name ?? entry.slug}: ${deleted.error}`);
    } else {
      const removed = await deps.removeNote({ slug: entry.slug, path: entry.path, integrity: entry.integrity, line: entry.line });
      if (!removed.ok) {
        kept.push(`${entry.path}: ${removed.error}`);
        continue;
      }
      keepers.add(entry.slug);
      gone.push(entry.key);
      if (!removed.value.removed && removed.value.reason === "changed") kept.push(`${entry.path} was edited since, so it stays (its line in memory is gone).`);
    }
  }
  if (gone.length === run.made.length) await deps.forget(run.id);
  else if (gone.length > 0) await deps.forgetMade(run.id, gone);
  for (const slug of keepers) await deps.restartKeeper(slug);
  return { removed: gone.length, kept };
}
