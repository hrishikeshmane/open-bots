// The version `npm run dist` packs the launcher under. The app replaces an installed OpenBots only
// when it carries a newer version (src/firstRun.mjs setupPlan), so a second build of the same
// version would keep running the launcher the first one installed. A build that isn't a release
// therefore adds its minute to a prerelease version: newer than the last build, older than the
// next release (0.6.0-alpha.13 < 0.6.0-alpha.13.202611151345 < 0.6.0-alpha.14).

/** `YYYYMMDDHHmm` in UTC. */
const minuteStamp = (now) => now.toISOString().replace(/\D/g, "").slice(0, 12);

/**
 * `base` for a release. Otherwise `base` plus this minute when `base` is a prerelease; a final
 * version has no newer spelling that stays below the next release, so it is kept as it is.
 */
export function buildVersion(base, { release = false, now = new Date() } = {}) {
  if (release || !base.includes("-")) return base;
  return `${base}.${minuteStamp(now)}`;
}
