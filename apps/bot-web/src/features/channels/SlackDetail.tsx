/**
 * Settings › Notifications › Channels › Slack: the shared channel detail (ChannelDetail.tsx) for Slack's view.
 * Its pieces stay importable from here (the connect sheets use them).
 */
import type { ChannelDisconnected, SlackView } from "@open-bots/bot-kit/control";

import { ChannelDetail } from "./ChannelDetail";

export { Choice, DetailSection, LimitsControl, pairedDay, PRIVACY_LINES } from "./ChannelDetail";

export function SlackDetail(props: { readonly view: SlackView; readonly phone: boolean; readonly compact?: boolean; readonly onPairAgain: () => void; readonly onDisconnected: (result: ChannelDisconnected) => void }) {
  return <ChannelDetail {...props} />;
}
