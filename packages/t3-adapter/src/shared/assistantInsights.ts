// T3 shared utilities used by bot-ui's copies and ports of T3 web components.
// scripts/sync-ui.mjs rewrites their `@t3tools/shared/<x>` imports to
// `@open-bots/t3-adapter/shared/<x>`, so the adapter stays the only importer.
export * from "@t3tools/shared/assistantInsights";
