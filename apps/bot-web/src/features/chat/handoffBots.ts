import type { HandoffBot } from "@open-bots/bot-kit/handoffs";
import type { BotIdentity } from "@open-bots/bot-ui/chat/FeedRows";
import { useMemo } from "react";

import { useBotDirectory } from "../../lib/bots";

/**
 * The directory's Bots as handoffs name them, and their faces. Its own module so the Bot panel's
 * sections can use it without the handoff cards (and the Markdown pipeline behind them).
 */
export function useHandoffBots(): { readonly bots: ReadonlyArray<HandoffBot>; readonly identityOf: (botId: string) => BotIdentity } {
  const directory = useBotDirectory();
  return useMemo(() => {
    const bots = directory.records.map((record) => ({ botId: record.slug, name: record.spec?.name ?? record.slug }));
    const faces = new Map(directory.records.map((record) => [record.slug, { name: record.spec?.name ?? record.slug, shape: record.spec?.avatar.shape ?? null, color: record.spec?.avatar.color ?? null }] as const));
    return { bots, identityOf: (botId: string) => faces.get(botId) ?? { name: botId, shape: null, color: null } };
  }, [directory.records]);
}
