/**
 * A Claude Bot thread's "Allow edits this session" (RC3-08; the adapter's editGrant.ts): the grant
 * this tab holds for the thread's Claude session (the chat's "Edits allowed this session · Revoke"
 * chip), the edits it answered by itself (the feed's "Allowed (this session) · Edited X"), and the
 * answering: each new file-change card of that session is offered to the adapter's
 * `autoAllowEdit` once, after this tab claims it across tabs (approvalClaims.ts). The adapter
 * decides (the same session, linked to its call, the launcher's file check); a card it does not
 * answer stays for the user.
 */
import type { EditGrant, EnvironmentId, ThreadChatView, ThreadId } from "@open-bots/t3-adapter";
import { useCallback, useEffect, useSyncExternalStore } from "react";

import { t3 } from "~/connection/client";
import { appAtomRegistry } from "~/lib/atomRegistry";
import { runCommand } from "~/lib/commands";

import { launcherClaims } from "~/lib/savedRules";

import { claimForGrantEverywhere } from "./approvalClaims";

export interface EditGrantState {
  /** The grant while it holds (null: none, or it ended). */
  readonly grant: EditGrant | null;
  /** Request id -> files, for the edits a grant answered by itself in this tab. */
  readonly autoAllowed: Readonly<Record<string, ReadonlyArray<string>>>;
  /** Ends the grant now (the chip's Revoke): later edits ask again. */
  readonly revoke: () => void;
}

export function useEditGrant(environmentId: EnvironmentId, threadId: ThreadId, chat: ThreadChatView | null, attendedRun: (runId: string | null) => boolean = () => false): EditGrantState {
  const subscribe = t3.thread.editGrants.subscribe;
  // A render's snapshot, never a side effect: `peek` does not end a grant that no longer holds.
  const grant = useSyncExternalStore(subscribe, () => t3.thread.editGrants.peek(appAtomRegistry, environmentId, threadId));
  const autoAllowed = useSyncExternalStore(subscribe, () => t3.thread.editGrants.autoAllowed(environmentId, threadId));
  const approvals = chat?.pending.approvals;

  useEffect(() => {
    if (grant === null || !approvals) return;
    for (const approval of approvals) {
      if (approval.requestKind !== "file-change" || !approval.live || approval.providerSessionId !== grant.providerSessionId) continue;
      if (grant.answered.includes(approval.requestId)) continue;
      // A card of a handoff run (or one the ledger can't attribute) is the owner's to answer, one at a time.
      if (!attendedRun(approval.runId ?? null)) continue;
      // Claimed here and at the launcher (shared with its rules answerer): never a card the user holds.
      void claimForGrantEverywhere(environmentId, threadId, approval.requestId, launcherClaims()).then((claimed) => {
        if (claimed) void runCommand(t3.thread.autoAllowEdit, { environmentId, threadId, requestId: approval.requestId, attended: attendedRun(approval.runId ?? null) });
      });
    }
  }, [grant, approvals, environmentId, threadId, attendedRun]);

  const revoke = useCallback(() => {
    t3.thread.editGrants.revoke(environmentId, threadId);
  }, [environmentId, threadId]);

  return { grant, autoAllowed, revoke };
}
