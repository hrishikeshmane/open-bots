// The oldest Codex that Codex Bots can run on. OpenBots writes codex-bots' config.toml for the
// Codex the pinned server installs by itself (vendor/t3code/apps/server/src/provider/
// CodexInstallation.ts); an older Codex refuses it ("unknown configuration field") and every turn
// then fails with a generic error. So setup, `openbots status` and the app's Set up say "too old"
// instead of "ready". The one copy of the number: scripts/lib/codexOffline.mjs re-exports it, and
// scripts/test/codexServerVersion.test.mjs fails when the server's own pin moves without it.

/** The Codex the pinned server installs, and the oldest Codex Bots run on. */
export const CODEX_BOTS_MIN_VERSION = "0.166.0";

/** The first dotted number in a version line ("codex-cli 0.144.3" → "0.144.3"), or null. */
export const codexVersionNumber = (text) => /\d+(?:\.\d+)+/u.exec(String(text ?? ""))?.[0] ?? null;

/** Whether `version` ("0.144.3") is older than `floor`, by its first three numbers. */
export function codexOlderThan(version, floor = CODEX_BOTS_MIN_VERSION) {
  const parts = (text) => String(text).split(/[.+-]/u).slice(0, 3).map((part) => Number.parseInt(part, 10) || 0);
  const [a, b] = [parts(version), parts(floor)];
  for (let index = 0; index < 3; index += 1) if (a[index] !== b[index]) return a[index] < b[index];
  return false;
}

/** `{ version, floor }` when the Codex whose version line this is cannot run Codex Bots; null when it can or the version is unknown. */
export function codexTooOld(versionLine, floor = CODEX_BOTS_MIN_VERSION) {
  const version = codexVersionNumber(versionLine);
  return version !== null && codexOlderThan(version, floor) ? { version, floor } : null;
}

/** How to get a newer Codex, said where an old one is found. */
export const CODEX_UPDATE_HINT = "update Codex (`npm install -g @openai/codex`, or the way you installed it)";

/** "Codex 0.144.3 is too old for Bots: they need Codex 0.166.0 or newer". */
export const codexTooOldWords = ({ version, floor }) => `Codex ${version} is too old for Bots: they need Codex ${floor} or newer`;
