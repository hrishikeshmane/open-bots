/**
 * A chat's own Start fresh and Tidy up, as its `/` menu and context ring offer them, from what the
 * chat knows: whether the server starts fresh contexts, whether this Bot's model can tidy up (T3's
 * `/compact`, or a dev stack's stand-in), and whether either can run this moment. `offers` says
 * whether the chat has each at all, so the menu hides the provider's own `/clear` and `/compact`
 * even while ours can't run (an empty chat), never showing theirs in its place.
 */
import type { ProviderView, ThreadChatView } from "@open-bots/t3-adapter";

import { canTidyUp, tidyUpUnavailable } from "../../lib/bots/tidyUp";

export interface ChatActions {
  /** Start fresh, when it can run now. */
  readonly onStartFresh: (() => void) | null;
  /** Tidy up, when it can run now (the menu); the ring shows it while the reason says why not. */
  readonly onTidyUp: (() => void) | null;
  /** Tidy up for the ring: the model can, and the chat isn't archived. */
  readonly ringTidyUp: (() => void) | null;
  readonly tidyUpReason: string | null;
  readonly offers: { readonly startFresh: boolean; readonly tidyUp: boolean };
}

export function chatActions(input: {
  readonly freshContext: boolean;
  readonly archived: boolean;
  readonly offline: boolean;
  readonly chat: (Pick<ThreadChatView, "activity" | "pending" | "items">) | null;
  readonly provider: Pick<ProviderView, "instanceId" | "supportsCompact"> | null;
  readonly devCompactInstances?: ReadonlyArray<string> | undefined;
  readonly startFresh: () => void;
  readonly tidyUp: () => void;
}): ChatActions {
  const tidyUp = canTidyUp(input.provider, input.devCompactInstances);
  const canStartFresh = input.freshContext && !input.archived && (input.chat?.items.some((item) => item.kind === "user") ?? false);
  const tidyUpReason = input.offline ? "Offline" : tidyUpUnavailable(input.chat, tidyUp);
  return {
    onStartFresh: canStartFresh ? input.startFresh : null,
    onTidyUp: tidyUp && !input.archived && tidyUpReason === null ? input.tidyUp : null,
    ringTidyUp: tidyUp && !input.archived ? input.tidyUp : null,
    tidyUpReason,
    offers: { startFresh: input.freshContext, tidyUp },
  };
}
