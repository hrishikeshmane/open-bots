// bwrap failing to set up a sandbox's mounts ("Can't bind mount / on /", in bursts while other
// sandboxed suites run: docs/build/FOUNDATION.md §5a) is a host failure, never a check's subject. The
// Claude offline suites (verify:bots-offline, verify:rooms-offline, the Claude part of
// verify:computer-offline) try such a session again, the same way, from here:
//
//   - only that error starts a retry, after 1 s, then 3 s; each retry is printed with the call that
//     hit it;
//   - a session bwrap still could not set up after its retries fails every check made on it (each
//     check until the next session starts), whatever the check saw (`verdict`);
//   - the tries set aside are kept (`setAside` on the last one): a check that something never
//     happened reads every try, so a retry never turns a check that failed into a pass.
//
// The Codex suites have their own (scripts/lib/codexOffline.mjs retryBwrapMount: a request whose
// stub model saw nothing).

/** bwrap's own words when it could not mount (JSON-escaped text stops at a quote or a backslash). */
export const BWRAP_MOUNT = /bwrap: (?:Can't bind mount|Can't mount|Unable to mount)[^\n"\\]*/;

/** The waits before each retry (ms). */
export const BWRAP_RETRY_WAITS = [1_000, 3_000];

/**
 * The calls bwrap could not set up a sandbox for, `{ id, what, error }` each, from a session's
 * content blocks (`tool_use` names the call, a `tool_result` carrying BWRAP_MOUNT is the hit), less
 * the ids in `skip`; when no result carries it but `output` does (a subagent's calls show only
 * there), one entry for the whole session.
 */
export function bwrapMountCalls(blocks, { output = "", skip = new Set() } = {}) {
  const named = new Map();
  const hit = new Map();
  let inCalls = false;
  for (const block of blocks) {
    if (block?.type === "tool_use") named.set(block.id, `${block.name} ${String(block.input?.command ?? block.input?.file_path ?? "").slice(0, 60)}`.trim());
    const error = block?.type === "tool_result" ? BWRAP_MOUNT.exec(JSON.stringify(block.content ?? ""))?.[0] : undefined;
    if (error === undefined) continue;
    inCalls = true;
    if (!skip.has(block.tool_use_id)) hit.set(block.tool_use_id, error);
  }
  const calls = [...hit].map(([id, error]) => ({ id, what: named.get(id) ?? "a call", error }));
  const loose = inCalls ? undefined : BWRAP_MOUNT.exec(String(output))?.[0];
  return loose === undefined ? calls : [{ id: "?", what: "the session", error: loose }];
}

/** The content blocks of JSON lines (a transcript, a stream-json output): each line's `message.content`. */
export function blocksOfLines(lines) {
  return lines.flatMap((line) => {
    if (!line.includes('"tool_use"') && !line.includes('"tool_result"')) return [];
    try {
      const content = JSON.parse(line).message?.content;
      return Array.isArray(content) ? content : [];
    } catch {
      return [];
    }
  });
}

/**
 * One suite's retries. `run(label, attempt, { mountCalls, onRetry, retry })`: `attempt(n)` runs the
 * session (n: 0, then 1, 2 for the retries) and resolves to its result; `mountCalls(result)` lists
 * the calls bwrap could not set up (bwrapMountCalls); `onRetry(result)` runs before each retry;
 * `retry: false` runs it once (a caller that retries single calls itself). The last try comes back,
 * with the earlier ones in `setAside`. `verdict(ok, detail)`: what a check says, false with the
 * reason while a session since the last check could not be set up after its retries. `retried`:
 * the labels tried again, one per retry.
 */
export function bwrapRetrier({ say, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), waits = BWRAP_RETRY_WAITS }) {
  const unmounted = { labels: [], checked: false };
  const retried = [];
  return {
    retried,
    async run(label, attempt, { mountCalls, onRetry = null, retry = true }) {
      // A session after a check starts a new group.
      if (unmounted.checked) Object.assign(unmounted, { labels: [], checked: false });
      const setAside = [];
      let result = await attempt(0);
      for (const [index, waitMs] of (retry ? waits : []).entries()) {
        const calls = mountCalls(result);
        if (calls.length === 0) break;
        for (const call of calls) say(`NOTE  ${label}: ${call.what} (${call.id}) could not start its sandbox, a transient bwrap failure and not this check's subject: ${call.error.slice(0, 160)}; the session is tried again in ${waitMs / 1000} s`);
        retried.push(label);
        setAside.push(result);
        await sleep(waitMs);
        if (onRetry) await onRetry(result);
        result = await attempt(index + 1);
      }
      const left = mountCalls(result);
      if (left.length > 0) {
        say(`NOTE  ${label}: bwrap still could not mount after its retries (${left.map((call) => call.what).join("; ")}): the checks on it fail`);
        unmounted.labels.push(label);
      }
      if (result !== null && typeof result === "object") result.setAside = setAside;
      return result;
    },
    verdict(ok, detail = "") {
      unmounted.checked = true;
      if (unmounted.labels.length === 0) return { ok, detail };
      return { ok: false, detail: `${detail ? `${detail}; ` : ""}bwrap could not mount in ${unmounted.labels.join(", ")} after its retries, so this says nothing` };
    },
  };
}
