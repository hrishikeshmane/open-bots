// bot-kit `channels` (the envelope, the frame, the reply's render, pairing, the session clock, the
// manifests) and the adapter's delivery helpers, through kit.mjs (the checkout's sources, or the
// package's bundles).
import { importKit } from "../kit.mjs";

export const loadChannelsKit = () => importKit("bot-kit/channels");
export const loadDeliveryKit = () => importKit("t3-adapter/delivery");
// The needs-you words a card ping shares with every other push (notify `needsYouDetail`).
export const loadNotifyKit = () => importKit("bot-kit/notify");
