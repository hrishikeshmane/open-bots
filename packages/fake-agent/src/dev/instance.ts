/**
 * Which provider instances and bearer sessions the smoke tooling may touch.
 * Shared by scripts/smoke-fake.mjs (plain Node imports this file) and
 * smoke.ts, so the guard is one definition. Plain TypeScript, no imports.
 */

/**
 * The only instances smoke may register or remove: `fake-wt-<checkout hash>`
 * (--keep-instance) and `fake-wt-<checkout hash>-<wrapper pid>` (one
 * invocation). Never `fake`, `claude-bots` or anything else on the shared server.
 */
export const WORKTREE_INSTANCE = /^fake-wt-[0-9a-f]{8}(?:-\d+)?$/;

/** `fake-wt-<hash>-<pid>`: an invocation's instance, swept once its wrapper is gone. */
const INVOCATION_INSTANCE = /^fake-wt-[0-9a-f]{8}-(\d+)$/;

/** Bearer labels the wrapper issues: `fake-agent-<purpose>-<wrapper pid>`. */
const WRAPPER_SESSION_LABEL = /^fake-agent-(?:smoke|instance-op|instance)-(\d+)$/;

export function isWorktreeInstance(id: string): boolean {
  return WORKTREE_INSTANCE.test(id);
}

/** Throws unless `id` is a worktree instance smoke owns. */
export function assertWorktreeInstance(id: string): void {
  if (!isWorktreeInstance(id)) {
    throw new Error(
      `refusing to change provider instance "${id}": smoke only registers and removes its own ` +
        `fake-wt-<checkout hash>[-<pid>] instances, never shared ones like "fake" or "claude-bots"`,
    );
  }
}

/** The wrapper pid in an invocation's instance id, or null. */
export function invocationPid(id: string): number | null {
  const match = INVOCATION_INSTANCE.exec(id);
  return match === null ? null : Number(match[1]);
}

/** Invocation instances whose wrapper is gone. */
export function staleInstances(ids: ReadonlyArray<string>, alive: (pid: number) => boolean): ReadonlyArray<string> {
  return ids.filter((id) => {
    const pid = invocationPid(id);
    return pid !== null && !alive(pid);
  });
}

/** Bearer sessions a wrapper issued (`fake-agent-*-<pid>`) whose wrapper is gone. */
export function staleSessions(
  sessions: ReadonlyArray<{ readonly sessionId: string; readonly client?: { readonly label?: string | null } | null }>,
  alive: (pid: number) => boolean,
): ReadonlyArray<string> {
  return sessions.flatMap((session) => {
    const match = WRAPPER_SESSION_LABEL.exec(session.client?.label ?? "");
    return match !== null && !alive(Number(match[1])) ? [session.sessionId] : [];
  });
}

/** True while `pid` runs (EPERM: it runs as someone else). */
export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: string }).code === "EPERM";
  }
}
