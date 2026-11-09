/**
 * Voice (Dictate and Read aloud): the pure parts bot-web's `features/voice` builds on. What the
 * composer shows while dictating, a reply as words to speak, a Bot's reading voice on this device,
 * where audio goes with the consent to send it, and which route a dictation takes (route.ts: the
 * server first, the browser's speech as the fallback). The dictation controller itself is T3's
 * (`@open-bots/t3-adapter/voice`).
 */
export * from "./presentation.ts";
export * from "./speakable.ts";
export * from "./voices.ts";
export * from "./consent.ts";
export * from "./route.ts";
