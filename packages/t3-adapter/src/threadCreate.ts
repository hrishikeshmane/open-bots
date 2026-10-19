/**
 * `thread.create` that a retry may repeat. From T3 .3348 the server refuses an existing thread id
 * (OrchestratorThreadAlreadyExistsError, Orchestrator.ts: tombstones reserve their ids too). A Bot's
 * create, or a chat whose id BotState recorded first, can send the same command twice (a lost
 * answer, a reconnect): the second is success when the thread that exists is the one we asked
 * for (same project, same title), and still an error when it is anything else.
 */

/** The dispatch error for `thread.create` of `threadId` saying it already exists (its message or its cause's tag). */
export function isThreadAlreadyExists(error: unknown, threadId: string): boolean {
  const seen = new Set<unknown>();
  const visit = (value: unknown): boolean => {
    if (value === null || typeof value !== "object" || seen.has(value)) return false;
    seen.add(value);
    const record = value as Record<string, unknown>;
    if (record._tag === "OrchestratorThreadAlreadyExistsError" && (record.threadId === undefined || record.threadId === threadId)) return true;
    for (const key of ["message", "detail"]) {
      const text = record[key];
      // thread-copy-ok: the server's own error text, matched, never shown
      if (typeof text === "string" && text.includes(`Thread ${threadId} already exists`)) return true;
    }
    return visit(record.cause) || visit(record.error);
  };
  return visit(error);
}

type CreatedThread = {
  readonly projectId: string;
  readonly title: string;
  readonly runtimeMode: string;
  readonly modelSelection: { readonly instanceId: string };
};

/**
 * The existing thread is the one this create asked for: same project, title, runtime mode and
 * model instance (and not deleted). Anything else (another Bot's thread, one in another mode or on
 * another provider) is not adopted: the create stays an error.
 */
export function isSameCreatedThread(existing: (CreatedThread & { readonly deletedAt?: unknown }) | null | undefined, wanted: CreatedThread): boolean {
  return (
    existing != null &&
    existing.deletedAt == null &&
    existing.projectId === wanted.projectId &&
    existing.title === wanted.title &&
    existing.runtimeMode === wanted.runtimeMode &&
    existing.modelSelection?.instanceId === wanted.modelSelection.instanceId
  );
}
