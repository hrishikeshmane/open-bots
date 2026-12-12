// T3 shared utilities used by bot-ui's copies of T3 web components.
// scripts/sync-ui.mjs rewrites their `@t3tools/shared/<x>` imports to
// `@open-bots/t3-adapter/shared/<x>`, so the adapter stays the only importer.
// Speech: the language a model would really transcribe (SpeechLanguageSelect).
export { effectiveSpeechLanguage } from "@t3tools/shared/speech";
