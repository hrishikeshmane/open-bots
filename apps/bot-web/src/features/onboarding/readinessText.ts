/** The readiness report in words: the verdict sentence and the "N of M ready" line. */
import type { ReadinessCheck, ReadinessReport } from "@open-bots/bot-kit/readiness";

const titles = (items: ReadonlyArray<ReadinessCheck>) => items.map((item) => item.title).join(", ");

/** One sentence: can Bots run, and if not, what stands in the way (or what cannot be verified). */
export function readinessVerdict(report: Pick<ReadinessReport, "blocked" | "unverified" | "attention">): string {
  if (report.blocked.length > 0) return `Bots can't run yet: ${titles(report.blocked)} ${report.blocked.length === 1 ? "needs" : "need"} attention.`;
  if (report.unverified.length > 0) return `Not confirmed yet: ${titles(report.unverified)} ${report.unverified.length === 1 ? "is" : "are"} unverified.`;
  return report.attention > 0 ? "Bots can run on this server; a few things are worth a look." : "Bots can run on this server.";
}

/** "4 of 8 ready · 3 need you". */
export function readinessSummary(report: Pick<ReadinessReport, "done" | "total" | "attention">): string {
  const needing = report.attention;
  return `${report.done} of ${report.total} ready${needing > 0 ? ` · ${needing} need${needing === 1 ? "s" : ""} you` : ""}`;
}

/** "2026-10-14 09:46 UTC · -long-project-dir/eaa9….jsonl" → the time and the last path segment (the full text is the title). */
export function itemTail(item: string): string {
  const split = item.lastIndexOf(" · ");
  const head = split === -1 ? "" : item.slice(0, split + 3);
  const rest = split === -1 ? item : item.slice(split + 3);
  if (!rest.includes("/") || / in \//.test(rest)) return item;
  const last = rest.split("/").filter(Boolean).at(-1) ?? rest;
  return `${head}…/${last}`;
}
