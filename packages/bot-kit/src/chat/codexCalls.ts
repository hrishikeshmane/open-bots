/**
 * A Codex Bot's rows filled in from what the launcher reads in the session's rollout
 * (`POST /v1/codex-bots/call-result`, control `CodexCallResult`), where T3's item says too little:
 * T3 keeps only a patch's first file (CP-03, CP-06), and never learns how an approved command its
 * read-only sandbox refused ended, since Codex sends no item/completed for it (RC3-03).
 */
import { UNREPORTED_STATUS, type ChatItem } from "@open-bots/t3-adapter/types";

import type { CodexCallResult } from "../control/codexBots.ts";

/**
 * Which of a Codex chat's calls the launcher can say more about, and whether each may still change
 * (`retry`): a pending patch (its call may not be in the log yet) and a command that ended
 * unreported (its result may not be written yet) do; a patch in the history does not.
 */
export function codexCallsToRead(items: ReadonlyArray<ChatItem>, pendingFileChanges: ReadonlyArray<string> = []): ReadonlyArray<{ readonly id: string; readonly retry: boolean }> {
  const wants = new Map<string, boolean>(pendingFileChanges.map((id) => [id, true]));
  for (const item of items) {
    if (item.nativeId === null || wants.has(item.nativeId)) continue;
    if (item.kind === "file_change") wants.set(item.nativeId, false);
    else if (item.kind === "command" && item.status === UNREPORTED_STATUS) wants.set(item.nativeId, true);
  }
  return [...wants].map(([id, retry]) => ({ id, retry }));
}

/**
 * The item with what the rollout says: every file of the patch, or how an unreported command ended
 * (completed for exit 0, failed otherwise). Anything else, the item as T3 has it.
 */
export function withCodexCall(item: ChatItem, call: CodexCallResult | undefined): ChatItem {
  if (call === undefined) return item;
  if (item.kind === "file_change" && call.kind === "file-change" && call.paths.length > item.paths.length) return { ...item, paths: call.paths };
  if (item.kind === "command" && call.kind === "command" && item.status === UNREPORTED_STATUS && call.exitCode !== null) {
    return { ...item, status: call.exitCode === 0 ? "completed" : "failed", exitCode: call.exitCode, failed: call.exitCode !== 0 };
  }
  return item;
}

/** A command's result line for its step's detail: "Exit code 1" and the end of its output. */
export function codexCommandResult(call: CodexCallResult | undefined): string | null {
  if (call?.kind !== "command" || call.exitCode === null) return null;
  return call.output === null ? `Exit code ${call.exitCode}` : `Exit code ${call.exitCode}\n${call.output}`;
}
