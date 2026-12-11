// T3 client-runtime modules used by bot-ui's verbatim copies of T3 web components (pure: no
// runtime wiring). scripts/sync-ui.mjs rewrites their `@t3tools/client-runtime/<x>` imports to
// `@open-bots/t3-adapter/client-runtime/<x>`, so the adapter stays the only importer.
export * from "@t3tools/client-runtime/errors";
