/**
 * A turn the Bots' gate stopped (the launcher's control/botsGate.mjs: the Bots' safety settings are
 * missing or don't hold). Claude Code ends such a turn before the model is asked, and T3 records it as a
 * completed run with a notice. Read like that, a routine, a handoff, a group chat or a channel would take
 * it for done. The chat view reads it as what it is: a failed run with an error item that says why, so
 * each of them says so, and the chat offers Try again with the message still there.
 */
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";

type Projection = OrchestrationV2ThreadProjection;
type Run = Projection["runs"][number];
type TurnItem = Projection["turnItems"][number];
type Row = Projection["visibleTurnItems"][number];

/** The error item's code. */
export const GATE_STOP_CODE = "bots_settings_missing";
/** What the gate's words start with (botsGateHook.cjs MARK; a test compares them). */
export const GATE_STOP_MARK = "Your Bots' safety settings";
const BLOCKED = /^UserPromptSubmit operation blocked by hook/;

/** The server's words when the gate's file itself is gone: it then starts no session. */
const NO_GATE_FILE = /^Claude could not read the --settings launch argument at \S*bots-gate\/gate\.json\b/;
const NO_GATE_WORDS = `${GATE_STOP_MARK} couldn't be checked, so this didn't start. OpenBots puts them right by itself, usually within a minute. Then try again.`;

/** The gate's own words in Claude Code's notice, or null for any other notice. */
export function gateStopWords(notice: string | null | undefined): string | null {
  if (typeof notice !== "string" || !BLOCKED.test(notice)) return null;
  const said = notice.split(/\n+Original prompt:/, 1)[0]!;
  // The last: before it Claude Code may quote the hook's command, which holds the words too.
  const at = said.lastIndexOf(GATE_STOP_MARK);
  return at === -1 ? null : said.slice(at).trim();
}

/** The thread's latest run (by ordinal), when the gate stopped it: what the shell row can't say (it reads `completed`). */
export function latestRunGateStop(projection: Pick<Projection, "runs" | "turnItems">): { readonly runId: string; readonly message: string; readonly code: string } | null {
  const latest = projection.runs.filter((run) => run.status !== "queued").reduce<Run | null>((best, run) => (best === null || run.ordinal > best.ordinal ? run : best), null);
  if (latest === null || latest.status !== "completed") return null;
  for (const item of projection.turnItems) {
    const message = item.type === "system_notice" && item.runId === latest.id ? gateStopWords(item.message) : null;
    if (message !== null) return { runId: latest.id, message, code: GATE_STOP_CODE };
  }
  return null;
}

function once<K extends object>(cache: WeakMap<K, K>, key: K, make: () => K): K {
  let value = cache.get(key);
  if (value === undefined) {
    value = make();
    cache.set(key, value);
  }
  return value;
}

/** The projection with each such run failed; the same object back when there is none, and the same rewritten rows while T3's are unchanged. */
export function createGateStopOverlay(): (projection: Projection) => Projection {
  const runs = new WeakMap<Run, Run>();
  const items = new WeakMap<TurnItem, TurnItem>();
  const rows = new WeakMap<Row, Row>();
  const errorOf = (item: TurnItem): TurnItem => {
    if (item.type === "error") {
      if (item.failure.code === GATE_STOP_CODE || !NO_GATE_FILE.test(item.failure.message)) return item;
      return once(items, item, () => ({ ...item, failure: { ...item.failure, message: NO_GATE_WORDS, code: GATE_STOP_CODE, retryable: true } }) as TurnItem);
    }
    const words = item.type === "system_notice" ? gateStopWords(item.message) : null;
    if (words === null) return item;
    return once(items, item, () => {
      const { message: _message, ...base } = item as Extract<TurnItem, { type: "system_notice" }>;
      return { ...base, type: "error", status: "failed", title: "Provider error", failure: { class: "provider_error", message: words, code: GATE_STOP_CODE, retryable: true } } as TurnItem;
    });
  };
  return (projection) => {
    const stopped = new Set<string>();
    for (const row of projection.visibleTurnItems) if (row.item.runId !== null && errorOf(row.item) !== row.item) stopped.add(row.item.runId);
    for (const item of projection.turnItems) if (item.runId !== null && errorOf(item) !== item) stopped.add(item.runId);
    if (stopped.size === 0) return projection;
    return {
      ...projection,
      runs: projection.runs.map((run) => (stopped.has(run.id) && run.status === "completed" ? once(runs, run, () => ({ ...run, status: "failed" }) as Run) : run)),
      turnItems: projection.turnItems.map(errorOf),
      visibleTurnItems: projection.visibleTurnItems.map((row) => (errorOf(row.item) === row.item ? row : once(rows, row, () => ({ ...row, item: errorOf(row.item) })))),
    };
  };
}
