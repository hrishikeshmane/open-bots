import type { ChatItem } from "@open-bots/t3-adapter/types";

/**
 * The note T3 leaves in a run a shutdown or a restart cut (ProviderRuntimeRecoveryService: a
 * `system_notice` with the run's `server-recovery` signal id, "Cancelled because the server shut
 * down before the provider work completed."). It survives a reload (it is in the thread's record),
 * so the cut reply's mark does too (qa-fresh Q-05).
 */
export function isServerCutNotice(item: Pick<ChatItem, "id" | "kind">): boolean {
  return item.kind === "notice" && item.id.endsWith(":signal:server-recovery");
}
