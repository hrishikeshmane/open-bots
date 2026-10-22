/**
 * A Codex Bot's calls as the launcher reads them from the session's rollout (`POST
 * /v1/codex-bots/call-result`), for the rows T3 leaves short: a patch's files (T3 keeps only the
 * first, and has no item at all while the patch asks: CP-03, CP-06) and how an approved command
 * its sandbox refused ended (Codex never says, RC3-03). Through `createCodexCallReader`: one batched
 * request at a time, each call asked once (review R2). Null elsewhere.
 */
import { codexCallsToRead } from "@open-bots/bot-kit/chat";
import type { CodexCallResult } from "@open-bots/bot-kit/control";
import { CODEX_BOTS_INSTANCE_ID, type ThreadChatView } from "@open-bots/t3-adapter";
import { useEffect, useMemo, useState } from "react";

import { launcherControlClient } from "~/connection/control";
import { createCodexCallReader } from "./codexCallReader";

export function useCodexCalls(chat: ThreadChatView | null, folder: string | null): ReadonlyMap<string, CodexCallResult> | null {
  const codex = chat?.model.instanceId === CODEX_BOTS_INSTANCE_ID;
  const [calls, setCalls] = useState<ReadonlyMap<string, CodexCallResult>>(() => new Map());
  // One reader per chat folder (a new folder starts over).
  const reader = useMemo(() => {
    if (!codex || folder === null) return null;
    return createCodexCallReader({
      ask: async (ids) => {
        const control = launcherControlClient();
        if (control === null) throw new Error("no launcher");
        const result = await control.codexCallResults({ callIds: ids, folder });
        if (!result.ok) throw new Error(result.error);
        return result.value;
      },
      onResult: (id, result) => setCalls((previous) => new Map(previous).set(id, result)),
    });
  }, [codex, folder]);
  useEffect(() => () => reader?.close(), [reader]);

  const wants = codex && folder !== null ? codexCallsToRead(chat.items, chat.pending.approvals.filter((approval) => approval.requestKind === "file-change" && approval.nativeId !== null).map((approval) => approval.nativeId!)) : [];
  const key = wants.map((want) => want.id).join(",");
  useEffect(() => {
    reader?.want(wants);
    // Re-run when the set of calls changes; the reader never asks one twice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reader, key]);

  return useMemo(() => (codex && calls.size > 0 ? calls : null), [codex, calls]);
}
