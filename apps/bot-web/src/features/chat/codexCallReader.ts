/**
 * Reads a Codex chat's calls from the launcher (`POST /v1/codex-bots/call-result`) gently (review
 * R2): each lookup there is a synchronous scan of Codex's session logs, and approval-check waits
 * behind it. So one request at a time, up to `batch` call ids each (one scan budget for them all);
 * a call is asked once, and asked again only while it may still change: a pending patch the log may
 * not hold yet, a command whose result is not written yet (`retry`), up to `retries` more times.
 * A settled call (a patch in the history, an answer of "no such call") is never asked again.
 */
import type { CodexCallResult } from "@open-bots/bot-kit/control";

export interface CodexCallWant {
  readonly id: string;
  /** It may still change (a pending patch, an unreported command): asked again while unresolved. */
  readonly retry: boolean;
}

export interface CodexCallReaderOptions {
  /** One request for `ids`; null for an id the launcher has no answer for. Throws when it can't be asked. */
  readonly ask: (ids: ReadonlyArray<string>) => Promise<Readonly<Record<string, CodexCallResult | null>>>;
  readonly onResult: (id: string, result: CodexCallResult) => void;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly batch?: number;
  readonly retries?: number;
  readonly retryMs?: number;
}

const resolved = (result: CodexCallResult | null) => result !== null && (result.kind === "file-change" || result.exitCode !== null);

export function createCodexCallReader(options: CodexCallReaderOptions) {
  const { ask, onResult, batch = 20, retries = 2, retryMs = 400 } = options;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  /** Every call queued once: asked, being asked, or waiting (only the reader itself queues it again). */
  const known = new Set<string>();
  const tries = new Map<string, number>();
  const queue = new Map<string, boolean>();
  let running = false;
  let closed = false;

  const pump = async () => {
    if (running) return;
    running = true;
    try {
      while (queue.size > 0 && !closed) {
        const round = [...queue].slice(0, batch);
        for (const [id] of round) queue.delete(id);
        let answers: Readonly<Record<string, CodexCallResult | null>> = {};
        let failed = false;
        try {
          answers = await ask(round.map(([id]) => id));
        } catch {
          failed = true;
        }
        const again: Array<string> = [];
        for (const [id, retry] of round) {
          const result = answers[id] ?? null;
          if (result !== null) onResult(id, result);
          const count = (tries.get(id) ?? 0) + 1;
          tries.set(id, count);
          // A launcher that can't be asked is not asked again for these (no hammering).
          if (!failed && !resolved(result) && retry && count <= retries) again.push(id);
        }
        if (again.length > 0) {
          await sleep(retryMs);
          for (const id of again) if (!queue.has(id)) queue.set(id, true);
        }
      }
    } finally {
      running = false;
    }
  };

  return {
    /** The calls the chat shows now: a new one is queued; one seen before is never queued from here again. */
    want(wants: ReadonlyArray<CodexCallWant>) {
      for (const want of wants) {
        if (known.has(want.id)) continue;
        known.add(want.id);
        queue.set(want.id, want.retry);
      }
      void pump();
    },
    close() {
      closed = true;
    },
  };
}
