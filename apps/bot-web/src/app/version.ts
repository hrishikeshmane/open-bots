/**
 * The product's display name, in every string a person reads. Identifiers keep their own
 * spellings: the CLI `openbots`, `~/.openbots`, the `@open-bots/*` packages, `OPEN_BOTS_*`.
 */
export const APP_NAME = "OpenBots";
/** bot-web's own version (package.json), injected by vite.config.ts. */
export const APP_VERSION: string = import.meta.env.APP_VERSION ?? "0.0.0-dev";
/** A BotSpec's `provenance.createdWith` for specs this build writes, e.g. "OpenBots@0.0.3". */
export const CREATED_WITH = `${APP_NAME}@${APP_VERSION}`;
/**
 * The T3 Code release this build compiles against (t3-pin.json), e.g.
 * "0.0.46-nightly.20261012.3021". Used for the server version-skew warning.
 */
export const EXPECTED_T3_VERSION: string = import.meta.env.EXPECTED_T3_VERSION ?? "";
