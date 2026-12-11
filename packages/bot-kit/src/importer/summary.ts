/**
 * What a finished bring-in says, in the keeper Bot's voice ("here is what I brought in"): one
 * short Markdown list, honest about what isn't usable yet. The first-run flow posts it as a feed
 * row; the page shows the same lines.
 */
import { TOOL_NAMES, type ImportPlan } from "./plan.ts";
import type { ImportTool } from "./types.ts";

export interface BringInOutcome {
  /** The tools anything came from. */
  readonly sources: ReadonlyArray<ImportTool>;
  readonly bots: ReadonlyArray<{ readonly name: string; readonly slug: string }>;
  readonly memories: number;
  readonly instructions: number;
  readonly skills: number;
  readonly prompts: number;
  readonly tools: number;
  /** Brought in by an earlier run, still here. */
  readonly already: number;
  /** What failed to write, one plain sentence each. */
  readonly failed: ReadonlyArray<string>;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "A", "A and B", "A, B and C". */
export function listNames(names: ReadonlyArray<string>): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** The outcome a plan would have if every row wrote: the preview's own lines. */
export function plannedOutcome(plan: ImportPlan): BringInOutcome {
  const sources = new Set<ImportTool>();
  for (const row of plan.rows) if (row.kind !== "skipped") sources.add(row.kind === "note" ? row.tool : row.item.tool);
  return {
    sources: [...sources],
    bots: plan.rows.flatMap((row) => (row.kind === "bot" ? [{ name: row.plan.spec.name, slug: row.plan.slug }] : [])),
    memories: plan.counts.memories,
    instructions: plan.counts.instructions,
    skills: plan.counts.skills,
    prompts: plan.counts.prompts,
    tools: plan.counts.tools,
    already: plan.counts.already,
    failed: [],
  };
}

/**
 * The lines of a summary, without the opening and closing sentences. In the keeper's own voice
 * ("in my memory") by default; given the keeper's name, about it ("in OpenBot's memory"), as a page says it.
 */
export function summaryLines(outcome: BringInOutcome, keeperName?: string): ReadonlyArray<string> {
  const mine = keeperName === undefined ? "my" : `${keeperName}'s`;
  const lines: Array<string> = [];
  if (outcome.bots.length > 0) lines.push(`${plural(outcome.bots.length, "new Bot")}: ${listNames(outcome.bots.map((bot) => bot.name))}`);
  if (outcome.memories > 0) lines.push(`${plural(outcome.memories, "memory", "memories")} about you, in ${mine} memory`);
  if (outcome.instructions > 0) lines.push(`Your instructions (${plural(outcome.instructions, "file")}), in ${mine} notes`);
  if (outcome.skills > 0) lines.push(`${plural(outcome.skills, "skill")}, listed only: no Bot runs skills yet`);
  if (outcome.prompts > 0) lines.push(`${plural(outcome.prompts, "saved prompt")}, listed only`);
  if (outcome.tools > 0) lines.push(`${plural(outcome.tools, "tool server")}, off: nothing was connected or granted`);
  if (outcome.already > 0) lines.push(`${plural(outcome.already, "thing")} you brought in before, left as it is`);
  return lines;
}

/** The whole message: Markdown, for the keeper's chat. */
export function bringInSummary(outcome: BringInOutcome): string {
  const from = outcome.sources.length === 0 ? "your other apps" : listNames(outcome.sources.map((tool) => TOOL_NAMES[tool]));
  const lines = summaryLines(outcome);
  if (lines.length === 0 && outcome.failed.length === 0) return `I looked in ${from} and found nothing new to bring in.`;
  const failed = outcome.failed.length === 0 ? "" : `\n\nSome of it didn't come over: ${outcome.failed.join(" ")}`;
  return `Here's what came over from ${from}:\n\n${lines.map((line) => `- ${line}`).join("\n")}${failed}\n\nAsk me about any of it.`;
}
