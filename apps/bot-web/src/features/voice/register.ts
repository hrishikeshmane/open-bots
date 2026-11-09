import { defineFeature } from "../../app/registry/types";
import { dictateNow, dictationReady } from "./useDictationShortcut";
import { VoiceStopper } from "./VoiceStopper";

/**
 * Voice (M1+M2): Dictate in the composer (the browser's speech recognition through T3's voice-input
 * controller; it only writes the draft, never sends), Read aloud on a reply (one speechSynthesis
 * queue, the Bot's voice from BotState), and the Voice row in Edit Bot. The composer and the
 * message rows import this folder, never the other way round (importGuard.test.ts). This overlay
 * stops all voice on a route change or a hidden tab. ⌘D itself is the composer's own key handler
 * (useDictationShortcut: tap or hold); the command lists it in the shortcut sheet.
 */
export default defineFeature({
  id: "voice",
  commands: [
    {
      id: "voice.dictate",
      title: "Dictate",
      group: "Actions",
      keywords: ["voice", "speech", "microphone", "talk", "hold to talk"],
      shortcut: "mod+d",
      palette: false,
      when: () => dictationReady(),
      run: () => dictateNow(),
    },
  ],
  overlays: [{ id: "voice.stopper", component: VoiceStopper }],
});
