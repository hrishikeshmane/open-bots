/**
 * The codex-bots approval gate as the card sees it (docs/hld/codex-bots.md §6.2): for each pending
 * approval of a thread on `codex-bots`, what OpenBots allows. A command is allowable only when the
 * launcher reads the model's own call from the rollout and it runs in the sandbox; a file change
 * only when its files stay out of the persona. The adapter's gate makes the same call
 * (`codexDecisionRefusal`) when a button is pressed; this only keeps the card honest beforehand.
 */
import { CODEX_BOTS_INSTANCE_ID, codexDecisionRefusal, type CodexApprovalCheckResult, type ThreadChatView } from "@open-bots/t3-adapter";
import { useEffect, useMemo, useState } from "react";

import { launcherControlClient } from "~/connection/control";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The launcher's verdict, asked again for a moment while the call is not in the rollout yet. */
async function lookup(callId: string, kind: "command" | "file-change", folder: string): Promise<CodexApprovalCheckResult | null> {
  const control = launcherControlClient();
  if (control === null) return null;
  let last: CodexApprovalCheckResult = { verdict: "unknown", reason: "your computer didn't answer" };
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const result = await control.codexApprovalCheck({ callId, kind, folder });
    last = result.ok ? result.value : { verdict: "unknown", reason: result.error };
    if (last.verdict !== "unknown" || !/no such call/.test(last.reason)) return last;
    await sleep(200);
  }
  return last;
}

export function useCodexApprovalGate(
  chat: ThreadChatView | null,
  /** The thread's Bot folder: the launcher answers only for a call its own session made. */
  folder: string | null,
): { readonly verdicts: ReadonlyMap<string, string | null>; readonly sessionRefused: ReadonlySet<string> } | null {
  const codex = chat?.model.instanceId === CODEX_BOTS_INSTANCE_ID;
  const [verdicts, setVerdicts] = useState<ReadonlyMap<string, string | null>>(() => new Map());
  // Requests whose "Allow this session" the gate refuses (a command while the installed Codex is
  // not the one the offline suite passed on): Allow once only.
  const [sessionRefused, setSessionRefused] = useState<ReadonlySet<string>>(() => new Set());
  const approvals = codex ? chat.pending.approvals : [];
  const requests = codex ? chat.requests : [];
  const key = approvals.map((approval) => approval.requestId).join(",");

  useEffect(() => {
    if (!codex) return;
    let cancelled = false;
    const settle = (requestId: string, refusal: string | null, sessionRefusal: string | null = refusal) => {
      if (cancelled) return;
      if (sessionRefusal !== null) setSessionRefused((previous) => new Set(previous).add(requestId));
      setVerdicts((previous) => new Map(previous).set(requestId, refusal));
    };
    for (const approval of approvals) {
      if (verdicts.has(approval.requestId)) continue;
      const kind = approval.requestKind;
      const repeated = approval.nativeId !== null && requests.some((request) => request.nativeId === approval.nativeId && request.id !== approval.requestId);
      if ((kind === "command" || kind === "file-change") && !repeated && approval.nativeId !== null && folder !== null) {
        const nativeId = approval.nativeId;
        void lookup(nativeId, kind, folder).then((verdict) =>
          settle(approval.requestId, codexDecisionRefusal({ decision: "accept", requestKind: kind, verdict }), codexDecisionRefusal({ decision: "acceptForSession", requestKind: kind, verdict })),
        );
      } else {
        const verdict =
          approval.nativeId === null
            ? { verdict: "unknown", reason: "the request names no call" }
            : folder === null && (kind === "command" || kind === "file-change")
              ? { verdict: "unknown", reason: "the chat's Bot folder is not known here" }
              : null;
        settle(approval.requestId, codexDecisionRefusal({ decision: "accept", requestKind: kind, verdict, repeated }));
      }
    }
    return () => {
      cancelled = true;
    };
    // Re-run when the set of pending requests changes; a settled request is not asked again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [codex, key, folder]);

  return useMemo(() => (codex ? { verdicts, sessionRefused } : null), [codex, verdicts, sessionRefused]);
}
