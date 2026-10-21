import { defineFeature } from "../../app/registry/types";
import { VoiceStopper } from "./VoiceStopper";

/**
 * Voice (M1+M2): Dictate in the composer (the browser's speech recognition through T3's voice-input
 * controller; it only writes the draft, never sends), Read aloud on a reply (one speechSynthesis
 * queue, the Bot's voice from BotState), and the Voice row in Edit Bot. The composer and the
 * message rows import this folder, never the other way round (importGuard.test.ts). This overlay
 * stops all voice on a route change or a hidden tab.
 */
export default defineFeature({
  id: "voice",
  overlays: [{ id: "voice.stopper", component: VoiceStopper }],
});
