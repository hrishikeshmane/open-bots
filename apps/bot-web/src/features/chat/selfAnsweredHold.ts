/**
 * The self-answer hold (moved out of ChatView.tsx as it was, so it can be tested on its own).
 */
import { heldArrivals, levelMayAnswer, type BotFeedRow } from "@open-bots/bot-kit/chat";
import type { PermissionLevel } from "@open-bots/bot-kit/permissions";
import { FAKE_PROVIDER_INSTANCE_ID } from "@open-bots/t3-adapter";
import { useLayoutEffect, useMemo, useRef } from "react";

import { useWakeAt } from "../../lib/wakeAt";
import type { ChatController } from "./useChat";

type PendingFeedRow = Extract<BotFeedRow, { kind: "pending" }>;
type SelfAnswerCard = Extract<BotFeedRow, { kind: "approval" | "draft" }>;
const NO_HELD: { readonly held: ReadonlySet<string>; readonly pending: PendingFeedRow | null } = { held: new Set(), pending: null };

/**
 * Cards that arrive while the chat is open and that the Bot's permission level may answer by
 * itself, held out of sight up to SELF_ANSWER_GRACE_MS (bot-kit selfAnswer.ts), with the run's
 * working line to keep meanwhile. A card already open when the chat opens shows at once. A fake
 * agent's card is read by the words that started its run, as the launcher reads it.
 */
export function useSelfAnsweredHold(rows: ReadonlyArray<BotFeedRow>, chat: ChatController["chat"], level: PermissionLevel | null): typeof NO_HELD {
  const arrivedAt = useRef(new Map<string, number>());
  const known = useRef<ReadonlySet<string> | null>(null);
  const lastPending = useRef<PendingFeedRow | null>(null);
  const live = chat !== null && chat.sync.status === "live";
  const cards = rows.filter((row): row is SelfAnswerCard => (row.kind === "approval" || row.kind === "draft") && row.ended === null && row.approval.live);
  if (!live) known.current = null;
  else if (known.current === null) known.current = new Set(cards.map((card) => card.key));
  else for (const card of cards) if (!known.current.has(card.key) && !arrivedAt.current.has(card.key)) arrivedAt.current.set(card.key, performance.now());
  const fake = chat?.model.instanceId === FAKE_PROVIDER_INSTANCE_ID;
  const wordsOf = (card: SelfAnswerCard) => (fake ? (chat?.items.findLast((item): item is Extract<typeof item, { kind: "user" }> => item.kind === "user" && item.runId === card.approval.runId)?.text ?? "") : null);
  const may = cards.filter((card) => levelMayAnswer(card, level, wordsOf(card))).map((card) => card.key);
  const { held, nextAt } = heldArrivals(may, arrivedAt.current, performance.now());
  const pendingNow = rows.findLast((row): row is PendingFeedRow => row.kind === "pending") ?? null;
  useLayoutEffect(() => {
    if (pendingNow !== null) lastPending.current = pendingNow;
  });
  // Shows each held card once its grace is over, though a timer fires a moment early (lib/wakeAt).
  useWakeAt(nextAt);
  const heldKey = [...held].join("\n");
  const runOf = cards.find((card) => held.has(card.key))?.approval.runId ?? null;
  const pending = lastPending.current !== null && lastPending.current.runId === runOf ? lastPending.current : null;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (held.size === 0 ? NO_HELD : { held, pending }), [heldKey, pending]);
}
