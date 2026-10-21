/**
 * @open-bots/bot-kit/events: routines that run "When something happens in…" GitHub, Linear or
 * Sentry (research 25 §5 row 6). The launcher's events worker (apps/openbots/src/events/) polls a
 * connected app with the read tools named here (`reads.ts`: an allowlist checked in code), reads
 * the answer as items (`normalize.ts`), checks the owner's filter and the cursor without a model
 * (`match.ts`), and posts a match, signed, to T3's own webhook routine on loopback, whose
 * `<webhook-data-ID>` frame marks it untrusted. bot-web's routine dialog uses the words and checks
 * (`copy.ts`). Dependency-free: the launcher loads it under Node's type stripping (kit.mjs).
 */
export * from "./copy.ts";
export * from "./draft.ts";
export * from "./match.ts";
export * from "./normalize.ts";
export * from "./reads.ts";
export * from "./types.ts";
