/**
 * Settings › Notifications › Channels › Telegram: the shared channel detail (ChannelDetail.tsx) for Telegram's
 * view (its files switch, BotFather's /revoke after Disconnect, the token's fingerprint and @name).
 */
import type { ChannelDisconnected, TelegramView } from "@open-bots/bot-kit/control";

import { ChannelDetail } from "./ChannelDetail";

export function TelegramDetail(props: { readonly view: TelegramView; readonly phone: boolean; readonly compact?: boolean; readonly onPairAgain: () => void; readonly onDisconnected: (result: ChannelDisconnected) => void }) {
  return <ChannelDetail {...props} />;
}
