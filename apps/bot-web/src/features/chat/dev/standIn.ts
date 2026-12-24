/**
 * What the dev pages (`/dev/worst-case`, `/dev/chat-cases`, `/dev/chat-look`) hand the real feed and
 * dock in place of useChat's controller: rows to show, and buttons that do nothing. Typed as what the
 * two read, never cast: a field one of them starts to read fails the typecheck here.
 */
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import type { ThreadChatView } from "@open-bots/t3-adapter";

import type { DockController } from "../DecisionDock";
import type { FeedController } from "../Feed";
import { NO_HELD, type HeldCards } from "../heldCards";

const nothing = async () => null;

export function standInController(chat: ThreadChatView, rows: ReadonlyArray<BotFeedRow>, held: HeldCards = NO_HELD): FeedController & DockController {
  return {
    rows,
    chat,
    held,
    respond: nothing,
    respondEdited: nothing,
    dropEdit: nothing,
    answer: nothing,
    dismiss: nothing,
    answerSecret: nothing,
    alwaysAllow: nothing,
    undoFresh: nothing,
    stop: nothing,
    toggleRun: () => {},
    loadWork: nothing,
    loadEarlier: async () => "noop",
    retryLocal: () => {},
    discardLocal: () => {},
    retryFullInput: () => {},
    sentAt: null,
    sentHere: new Set(),
    fullFetch: new Map(),
    ruleOffers: new Map(),
  };
}
